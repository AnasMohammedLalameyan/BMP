"""BSE / NSE HTTP clients and the AI reader for public exchange documents.

Ported from the previous implementation's `api_requests.py`. What changed in the port:

* **No pandas.** The company directories were pandas DataFrames cached to CSV files beside the desktop executable. Here a
  directory is a plain list of `DirectoryEntry`; the platform stores it in `exchange.listed_company` (see
  `app/exchange/store.py`). Search over a loaded list is kept so the clients still satisfy `ExchangeClient`.
* **No desktop paths.** `writable_path` is gone: nothing here writes files.
* **AI is configurable and off by default** (`EXCHANGE_AI_*` in `.env`). It reads only public exchange filings, so it does
  not go through the client-data masking in `app/ai/`; it is a separate switch from `AI_ENABLED` on purpose.

Everything about requests (sessions, headers, the NSE cookie warm-up, every call through `EgressScheduler`) is unchanged.
"""
from __future__ import annotations

import base64
import csv
import io
import json
import logging
import os
import threading
import time
from dataclasses import dataclass
from typing import Protocol, runtime_checkable

import fitz
import requests

from app.exchange.egress import EgressScheduler
from app.exchange.exchanges import REGISTRY as EXCHANGE_REGISTRY

log = logging.getLogger("bmp.exchange")

#: Statuses that mean the exchange refused us rather than that something broke.
BLOCKED_STATUS_CODES = frozenset({401, 403, 429})


class SourceUnavailable(Exception):
    """A data feed did not come back usable, so we do not know what the company filed.

    Deliberately distinct from a feed that answered with no records: "no filings" is a compliance finding, "could not
    check" is not.
    """

    def __init__(self, name: str, response, detail: str = ""):
        self.name = name
        self.status_code = getattr(response, "status_code", None)
        self.detail = detail
        super().__init__(_describe_failure(name, response, detail))

    @property
    def blocked(self) -> bool:
        return self.status_code in BLOCKED_STATUS_CODES


def _describe_failure(name: str, response, detail: str = "") -> str:
    status = "no response (request failed)" if response is None else f"HTTP {response.status_code}"
    return f"Error in {name}: {status}" + (f" - {detail}" if detail else "")


def _log_failure(name: str, response, detail: str = "") -> None:
    """Log a failed *best-effort* call (document fetches, directory downloads). Data feeds raise SourceUnavailable."""
    log.warning(_describe_failure(name, response, detail))


def _payload(name: str, response, key: str | None = None):
    """Validate a data-feed response and pull the records out of it.

    Raises SourceUnavailable when we could not read the feed; returns an empty list when the feed answered but has no
    records. A 200 whose body lacks `key` is "no records": BSE returns a bare `{}` for companies with nothing to report.
    """
    if response is None:
        raise SourceUnavailable(name, None, "request failed")
    if response.status_code != 200:
        raise SourceUnavailable(name, response, "unexpected status")
    try:
        data = response.json()
    except ValueError as exc:
        raise SourceUnavailable(name, response, f"non-JSON payload: {exc}") from None
    if not data:
        return []
    if key is None:
        return data
    if not isinstance(data, dict):
        raise SourceUnavailable(name, response, f"expected an object containing '{key}', got {type(data).__name__}")
    return data.get(key) or []


@dataclass(frozen=True)
class DirectoryEntry:
    """One company, as one exchange's own listing file knows it. The exchanges agree on nothing but the ISIN.
    `identifier` is BSE's scrip code or NSE's trading symbol; `index` is NSE's segment (None on BSE)."""

    isin: str
    identifier: str
    name: str
    symbol: str
    index: str | None = None


@runtime_checkable
class ExchangeClient(Protocol):
    """What the collection pipeline requires of a source of filings."""

    exchange: str
    base_url: str
    api_url: str

    def fetch(self, url, params=None): ...

    def xbrlFile(self, url) -> str | None: ...

    def pdfFile(self, file) -> "fitz.Document | None": ...

    def find(self, query: str) -> list[DirectoryEntry]: ...

    def lookup(self, isin: str) -> DirectoryEntry | None: ...

    def resolve_isin(self, identifier: str) -> str | None: ...


def _render_html_to_pdf(html: str) -> fitz.Document:
    """Lay an exchange's HTML filing out as a PDF. Kept as in the previous implementation (including its known quirk of
    returning the empty document it opened); nothing in the collection pipeline calls it."""
    document = fitz.open()
    media_box = fitz.paper_rect("a4")
    where = media_box + (36, 36, -36, -36)
    story = fitz.Story(html)
    writer = fitz.DocumentWriter(io.BytesIO())
    more_content = 1
    while more_content:
        device = writer.begin_page(media_box)
        more_content, _ = story.place(where)
        story.draw(device)
        writer.end_page()
    writer.close()
    return document


class _DocumentAPI:
    """Fetching the raw XBRL/PDF documents that filings link to. Nothing here caches: `exchange.document_extraction`
    records that a document was read, so its fetch never comes round a second time."""

    document_prefix = ""

    def _document_request(self, url):
        raise NotImplementedError

    def _document_bytes(self, name: str, url: str) -> bytes | None:
        response = self._document_request(url)
        if response is not None and response.status_code == 200:
            return response.content
        _log_failure(name, response)
        return None

    def xbrlFile(self, url) -> str | None:
        content = self._document_bytes("xbrlFile", url)
        return content.decode("utf-8") if content else None

    def xbrlFilePDF(self, url) -> fitz.Document | None:
        content = self._document_bytes("xbrlFilePDF", url)
        return _render_html_to_pdf(content.decode("utf-8")) if content else None

    def pdfFile(self, file) -> fitz.Document | None:
        content = self._document_bytes("pdfFile", f"{self.document_prefix}{file}")
        return fitz.open(stream=content) if content else None


#: How long a directory whose listing file we could not read waits before another download is tried.
DIRECTORY_RETRY_AFTER = 300.0


def _clean(value) -> str | None:
    value = (str(value).strip() if value is not None else "")
    return value or None


class _CompanyDirectory:
    """An exchange's listed companies as `DirectoryEntry` values.

    `download()` fetches the exchange's listing (subclasses implement it); `load()` installs a list obtained elsewhere
    (the platform loads it from `exchange.listed_company`). Search never touches the network.
    """

    exchange: str = ""

    def _init_directory(self) -> None:
        self._entries: list[DirectoryEntry] = []
        self._lock = threading.Lock()
        self._refreshing = False
        self._retry_at = 0.0

    def download(self) -> list[DirectoryEntry]:
        raise NotImplementedError

    @property
    def entries(self) -> list[DirectoryEntry]:
        return self._entries

    def load(self, entries: list[DirectoryEntry]) -> None:
        self._entries = list(entries)

    def refresh(self) -> list[DirectoryEntry] | None:
        """Download a fresh listing and install it. Returns it, or None if nothing usable came back (what we had is
        kept). One refresh at a time; a failed download waits DIRECTORY_RETRY_AFTER before the next try."""
        with self._lock:
            if self._refreshing or time.monotonic() < self._retry_at:
                return None
            self._refreshing = True
        try:
            try:
                entries = self.download()
            except Exception as exc:                                            # noqa: BLE001
                log.warning("could not download the %s company list: %s", self.exchange, type(exc).__name__)
                entries = []
            if not entries:
                with self._lock:
                    self._retry_at = time.monotonic() + DIRECTORY_RETRY_AFTER
                return None
            self._entries = entries
            return entries
        finally:
            with self._lock:
                self._refreshing = False

    def _matches(self, entry: DirectoryEntry, query: str) -> bool:
        return any(query in (v or "").lower() for v in (entry.identifier, entry.name, entry.isin, entry.symbol))

    def find(self, query: str) -> list[DirectoryEntry]:
        q = str(query or "").strip().lower()
        if not q:
            return []
        return [e for e in self._entries if self._matches(e, q)]

    def lookup(self, isin: str) -> DirectoryEntry | None:
        """Exact ISIN match only: a substring match would let one company's ISIN resolve to another's listing."""
        isin = (isin or "").strip().upper()
        return next((e for e in self._entries if (e.isin or "").upper() == isin), None)

    def resolve_isin(self, identifier: str) -> str | None:
        found = self.lookup(identifier) or next(iter(self.find(identifier)), None)
        return found.isin if found else None


# ---------------------------------------------------------------------------------------------------------------- BSE

class _BSEBaseAPI:
    """Shared HTTP plumbing for every BSE sub-client: one requests.Session, one EgressScheduler."""

    def __init__(self, session: requests.Session, base_url: str, api_url: str, egress: EgressScheduler | None = None):
        self.session = session
        self.base_url = base_url
        self.api_url = api_url
        self.egress = egress or EgressScheduler()

    def bsefetch(self, url, params=None, stream=False):
        return self.egress.request(self.session, url, params=params, stream=stream)


BSE_SEGMENTS = ("Equity", "EQT0", "Debentures and Bonds")


class BSECompanyDirectory(_BSEBaseAPI, _CompanyDirectory):
    exchange = "BSE"

    def __init__(self, session, base_url, api_url, egress=None):
        super().__init__(session, base_url, api_url, egress)
        self._init_directory()

    def download(self) -> list[DirectoryEntry]:
        records: list[dict] = []
        for segment in BSE_SEGMENTS:
            params = {"Group": "", "Scripcode": "", "industry": "", "segment": segment, "status": ""}
            resp = self.bsefetch(f"{self.api_url}/ListofScripData_new/w", params)
            if not resp or resp.status_code != 200:
                _log_failure(f"BSE ListofScripData {segment}", resp)
                continue
            try:
                data = resp.json()
            except ValueError:
                _log_failure(f"BSE ListofScripData {segment}", resp, "non-JSON payload")
                continue
            rows = data.get("Table") if isinstance(data, dict) else data
            if isinstance(rows, list):
                records.extend(r for r in rows if isinstance(r, dict))
        if not records:
            return []
        cols = list(records[0])

        def pick(preferred, test):
            return preferred if preferred in cols else next((c for c in cols if test(c.upper())), None)

        id_col = pick("SCRIP_CD", lambda c: c in ("SC_CODE", "SCRIPCODE", "BSE_ID"))
        name_col = pick("Scrip_Name", lambda c: "NAME" in c)
        isin_col = pick("ISIN_NUMBER", lambda c: "ISIN" in c)
        symbol_col = pick("scrip_id", lambda c: "SYMBOL" in c or c == "SECID")
        if not all((id_col, name_col, isin_col, symbol_col)):
            log.warning("unexpected columns from BSE ListofScripData: %s", cols)
            return []
        out = []
        for r in records:
            isin, ident = _clean(r.get(isin_col)), _clean(r.get(id_col))
            if isin and ident:
                out.append(DirectoryEntry(isin=isin, identifier=ident, name=_clean(r.get(name_col)) or "",
                                          symbol=_clean(r.get(symbol_col)) or ident, index=None))
        return out


class BSEDocumentAPI(_BSEBaseAPI, _DocumentAPI):
    """BSE filings carry site-relative attachment paths, so `pdfFile` resolves them against the site root."""

    @property
    def document_prefix(self) -> str:
        return self.base_url

    def _document_request(self, url):
        return self.bsefetch(url)


class BSEClient:
    """Facade over the BSE sub-clients, sharing one HTTP session. Feed paths, params and envelopes are declared in
    sources.json and driven by sources/endpoints.py through `fetch`."""

    exchange = "BSE"

    def __init__(self, egress: EgressScheduler | None = None):
        self.base_url = "https://www.bseindia.com/"
        self.api_url = "https://api.bseindia.com/BseIndiaAPI/api"
        self.egress = egress or EgressScheduler()
        self.session = requests.Session()
        self.ua = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                   "Chrome/136.0.0.0 Safari/537.36")
        self.session.headers.update({
            "User-Agent": self.ua,
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "en-US,en;q=0.5",
            "Origin": self.base_url,
            "Referer": self.base_url,
        })
        self.transport = _BSEBaseAPI(self.session, self.base_url, self.api_url, self.egress)
        self.directory = BSECompanyDirectory(self.session, self.base_url, self.api_url, self.egress)
        self.documents = BSEDocumentAPI(self.session, self.base_url, self.api_url, self.egress)

    def fetch(self, url, params=None):
        return self.transport.bsefetch(url, params=params)

    def find(self, query: str) -> list[DirectoryEntry]: return self.directory.find(query)
    def lookup(self, isin: str) -> DirectoryEntry | None: return self.directory.lookup(isin)
    def resolve_isin(self, identifier: str) -> str | None: return self.directory.resolve_isin(identifier)

    def xbrlFile(self, url) -> str | None: return self.documents.xbrlFile(url)
    def xbrlFilePDF(self, url) -> fitz.Document | None: return self.documents.xbrlFilePDF(url)
    def pdfFile(self, file) -> fitz.Document | None: return self.documents.pdfFile(file)


# ---------------------------------------------------------------------------------------------------------------- NSE

NSE_ARCHIVES = {
    "equities": "https://archives.nseindia.com/content/equities/EQUITY_L.csv",
    "sme": "https://archives.nseindia.com/content/equities/SME_EQUITY_L.csv",
    "debt": "https://archives.nseindia.com/content/equities/DEBT.csv",
}


class _NSEBaseAPI:
    """Shared HTTP plumbing for every NSE sub-client. NSE's anti-bot defences need the cookies from the warm-up requests
    on every call, and need them picked up again when NSE decides they are stale (`rewarm`, reached only from a
    401/403/429 through the scheduler's `on_blocked`)."""

    def __init__(self, session, headers: dict, api_url: str, egress: EgressScheduler | None = None, warmer=None):
        self.session = session
        self.headers = headers
        self.api_url = api_url
        self.egress = egress or EgressScheduler()
        self.warmer = warmer

    def nsefetch(self, url, params=None):
        if self.warmer:
            self.warmer.ensure_warm()
        return self.egress.request(self.session, url, headers=self.headers, params=params,
                                   on_blocked=self.warmer.rewarm if self.warmer else None)


class NSECompanyDirectory(_NSEBaseAPI, _CompanyDirectory):
    exchange = "NSE"

    def __init__(self, session, headers, api_url, egress=None, warmer=None):
        super().__init__(session, headers, api_url, egress, warmer)
        self._init_directory()

    def _archive(self, index: str) -> list[DirectoryEntry]:
        try:
            response = self.nsefetch(NSE_ARCHIVES[index])
            if not response or response.status_code != 200:
                _log_failure(f"NSE {index} list", response)
                return []
            reader = csv.DictReader(io.StringIO(response.content.decode("utf-8-sig")))
            rows = [{(k or "").strip(): v for k, v in row.items()} for row in reader]
        except Exception as exc:                                                # noqa: BLE001
            log.warning("could not read the NSE %s list: %s", index, type(exc).__name__)
            return []
        if not rows:
            return []
        cols = list(rows[0])
        isin_col = next((c for c in cols if "ISIN NUMBER" in c.upper()), None)
        name_col = next((c for c in cols if "NAME OF COMPANY" in c.upper()), None)
        symbol_col = next((c for c in cols if "SYMBOL" in c.upper()), None)
        if not all((isin_col, name_col, symbol_col)):
            log.warning("unexpected columns in the NSE %s list: %s", index, cols)
            return []
        out = []
        for r in rows:
            isin, symbol = _clean(r.get(isin_col)), _clean(r.get(symbol_col))
            if isin and symbol:
                out.append(DirectoryEntry(isin=isin, identifier=symbol, name=_clean(r.get(name_col)) or "",
                                          symbol=symbol, index=index))
        return out

    def download(self) -> list[DirectoryEntry]:
        return [e for index in NSE_ARCHIVES for e in self._archive(index)]

    def _matches(self, entry, query):
        # NSE search covers symbol, name and ISIN (as before).
        return any(query in (v or "").lower() for v in (entry.identifier, entry.name, entry.isin))

    def resolve_isin(self, identifier: str) -> str | None:
        # NSE's directory only recognises an exact ISIN, so this does not widen to `find` (as before).
        entry = self.lookup(identifier)
        return entry.isin if entry else None


class NSEAnnouncementsAPI(_NSEBaseAPI):
    def rumourVerification(self):
        return _payload("rumourVerification", self.nsefetch(f"{self.api_url}/rumourVerification"))


class NSEDocumentAPI(_NSEBaseAPI, _DocumentAPI):
    """NSE filings carry absolute URLs, so `document_prefix` stays empty."""

    def _document_request(self, url):
        return self.nsefetch(url)


class NSEClient:
    exchange = "NSE"

    WARM_UP_URLS = ("https://www.nseindia.com", "https://www.nseindia.com/option-chain")

    def __init__(self, egress: EgressScheduler | None = None):
        self.base_url = "https://www.nseindia.com/"
        self.api_url = "https://www.nseindia.com/api"
        self.egress = egress or EgressScheduler()
        self.headers = {
            "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;"
                      "q=0.8,application/signed-exchange;v=b3;q=0.7",
            "accept-language": "en-US,en;q=0.9,en-IN;q=0.8,en-GB;q=0.7",
            "cache-control": "max-age=0",
            "priority": "u=0, i",
            "sec-ch-ua": '"Microsoft Edge";v="129", "Not=A?Brand";v="8", "Chromium";v="129"',
            "sec-ch-ua-mobile": "?0",
            "sec-ch-ua-platform": '"Windows"',
            "sec-fetch-dest": "document",
            "sec-fetch-mode": "navigate",
            "sec-fetch-site": "none",
            "sec-fetch-user": "?1",
            "upgrade-insecure-requests": "1",
            "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                          "Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0",
        }
        self.session = requests.Session()
        # Nothing here touches the network: the cookie warm-up happens on the first fetch, through the scheduler.
        self._warm = False
        self._warm_lock = threading.Lock()
        self.transport = _NSEBaseAPI(self.session, self.headers, self.api_url, self.egress, self)
        self.directory = NSECompanyDirectory(self.session, self.headers, self.api_url, self.egress, self)
        self.announcements = NSEAnnouncementsAPI(self.session, self.headers, self.api_url, self.egress, self)
        self.documents = NSEDocumentAPI(self.session, self.headers, self.api_url, self.egress, self)

    def ensure_warm(self) -> None:
        if self._warm:
            return
        with self._warm_lock:
            if self._warm:
                return
            self._fetch_warm_up()

    def rewarm(self) -> None:
        with self._warm_lock:
            self._warm = False
            self._fetch_warm_up()

    def _fetch_warm_up(self) -> None:
        """Caller holds `_warm_lock`. Marked warm even if the requests failed: `rewarm` is the second chance."""
        for url in self.WARM_UP_URLS:
            self.egress.request(self.session, url, headers=self.headers)
        self._warm = True

    def fetch(self, url, params=None):
        return self.transport.nsefetch(url, params=params)

    def find(self, query: str) -> list[DirectoryEntry]: return self.directory.find(query)
    def lookup(self, isin: str) -> DirectoryEntry | None: return self.directory.lookup(isin)
    def resolve_isin(self, identifier: str) -> str | None: return self.directory.resolve_isin(identifier)

    def rumourVerification(self): return self.announcements.rumourVerification()

    def xbrlFile(self, url) -> str | None: return self.documents.xbrlFile(url)
    def xbrlFilePDF(self, url) -> fitz.Document | None: return self.documents.xbrlFilePDF(url)
    def pdfFile(self, file) -> fitz.Document | None: return self.documents.pdfFile(file)


#: Which client class serves each registered exchange.
CLIENT_CLASSES = {"BSE": BSEClient, "NSE": NSEClient}


def build_clients(egress: EgressScheduler | None = None, exchanges=None) -> dict[str, ExchangeClient]:
    """One client per registered (and enabled) exchange, sharing ONE egress scheduler: the per-host budgets live on it,
    so separate schedulers would spend the same allowance twice."""
    missing = set(EXCHANGE_REGISTRY) - set(CLIENT_CLASSES)
    if missing:
        raise RuntimeError(f"exchanges {sorted(missing)} are registered but have no client class")
    scheduler = egress or EgressScheduler()
    wanted = [c for c in EXCHANGE_REGISTRY if exchanges is None or c in exchanges]
    return {code: CLIENT_CLASSES[code](egress=scheduler) for code in wanted}


# ----------------------------------------------------------------------------------------------------------------- AI

def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    return default if raw is None or raw.strip() == "" else raw.strip().lower() in {"1", "true", "yes", "on"}


class AI:
    """Reads facts out of PUBLIC exchange filings (the `ai` prompts in sources.json).

    Settings (all optional; off by default):
      EXCHANGE_AI_ENABLED   true to switch on
      EXCHANGE_AI_BASE_URL  any OpenAI-compatible chat-completions base URL (default OpenRouter, as before)
      EXCHANGE_AI_API_KEY   the key for that provider
      EXCHANGE_AI_MODEL     default openai/gpt-5-nano (as before)
      EXCHANGE_AI_PDF_MODE  "file" sends the PDF pages (OpenRouter's file-parser, as before); "text" extracts the text
                            locally and sends text only (for providers that do not accept files, such as Groq)

    These are public documents, so no masking is applied (masking would also replace the DINs the directors import
    needs). Calls are logged without any document text. Returns None when a call does not come back, which the pipeline
    treats as "not read yet" and retries on a later run.
    """

    def __init__(self, enabled: bool | None = None):
        self.enabled = _env_bool("EXCHANGE_AI_ENABLED") if enabled is None else enabled
        self.base_url = (os.environ.get("EXCHANGE_AI_BASE_URL") or "https://openrouter.ai/api/v1").rstrip("/")
        self.api_key = os.environ.get("EXCHANGE_AI_API_KEY") or ""
        self.model = os.environ.get("EXCHANGE_AI_MODEL") or "openai/gpt-5-nano"
        self.pdf_mode = (os.environ.get("EXCHANGE_AI_PDF_MODE") or "file").strip().lower()
        if self.enabled and not self.api_key:
            log.warning("EXCHANGE_AI_ENABLED is true but EXCHANGE_AI_API_KEY is empty: exchange AI stays off")
            self.enabled = False

    _INSTRUCTION = ("Extract the information requested in the following prompts from the attached {what}. Each prompt "
                    "is completely separate and independent. Provide the answers in the same order as the prompts, one "
                    "per line. If the information is not found, respond with 'None' for that prompt.")

    def _call(self, purpose: str, content: list, extra: dict | None = None) -> list[str] | None:
        if not self.enabled:
            return None
        started = time.monotonic()
        status = "ok"
        try:
            body = {"model": self.model, "messages": [{"role": "user", "content": content}], "max_tokens": 5000,
                    **(extra or {})}
            response = requests.post(f"{self.base_url}/chat/completions", data=json.dumps(body), timeout=(15, 180),
                                     headers={"Authorization": f"Bearer {self.api_key}",
                                              "Content-Type": "application/json"})
            if response.status_code != 200:
                status = f"http_{response.status_code}"
                return None
            message = response.json()["choices"][0]["message"]
            text = (message.get("content") or "").strip()
            return text.split("\n") if text else None
        except Exception as exc:                                                # noqa: BLE001
            status = type(exc).__name__
            return None
        finally:
            log.info("exchange ai call purpose=%s model=%s status=%s ms=%.0f", purpose, self.model, status,
                     (time.monotonic() - started) * 1000)

    def process_pdf(self, pdf: fitz.Document, prompts: list[str], pageStart=-1, pageEnd=-1) -> list[str] | None:
        if not self.enabled:
            return None
        if pageStart == -1:
            pageStart = 0
        if pageEnd == -1 or pageEnd > pdf.page_count:
            pageEnd = pdf.page_count - 1
        if pageEnd < pageStart:
            pageEnd = pageStart
        if self.pdf_mode == "text":
            text = "\n".join(pdf[i].get_text() for i in range(pageStart, min(pageEnd, pdf.page_count - 1) + 1))
            return self.process_text(text, prompts)
        part = fitz.open()
        try:
            part.insert_pdf(pdf, from_page=pageStart, to_page=pageEnd)
            data_url = "data:application/pdf;base64," + base64.b64encode(part.tobytes()).decode("utf-8")
        finally:
            part.close()
        content = [{"type": "text", "text": self._INSTRUCTION.format(what="PDF document")}]
        content += [{"type": "text", "text": p} for p in prompts]
        content.append({"type": "file", "file": {"filename": "document.pdf", "file_data": data_url}})
        return self._call("pdf", content, {"plugins": [{"id": "file-parser", "pdf": {"engine": "native"}}]})

    def process_text(self, text: str, prompts: list[str]) -> list[str] | None:
        content = [{"type": "text", "text": self._INSTRUCTION.format(what="text")}]
        content += [{"type": "text", "text": p} for p in prompts]
        content.append({"type": "text", "text": text})
        return self._call("text", content)
