"""AI for IPO due diligence: which requisition items a file answers, the covering words of a reminder, and an answer to a question
about one engagement. Nothing here saves or sends anything.

The model only recognises and words. Code decides what is shown: a match must name an item that is on the list and quote words that
are really in the file; an answer may not bring in a figure of its own. Holders of the share capital papers are never sent, nor is the
client's contact; of a file that is matched only the beginning of each page is sent."""
from __future__ import annotations

import re

from ..drafting.fmt import fmt_date
from ..errors import ApiError
from ..ipo.service import NOT_APPLICABLE
from . import placement
from .llm import invoke_structured
from .masking import mask, unmask
from .schemas import FileMatches, NoticeCover
from .settings import AiSettings
from .suggest import _alnum, pieces, prompt, verify_quote

MAX_PIECES = 4                     # calls for one file
HEAD, LEAST = 1500, 200            # characters of each page: what a paper is stands at its beginning
# demat (IN + 14, or 16 digits), folio and account numbers without a label. Amounts with commas and pairs of years stay readable.
LONG_NUMBER = re.compile(r"(?<!\w)(?:(?:IN)?\d{8,}|\d{4}(?:[ -]\d{4}){3})(?!\w)", re.I)


def hide(text: str, mapping: dict | None = None) -> tuple[str, dict]:
    """mask(), and every other long number."""
    text, mapping = mask(text, mapping)
    used = {v: k for k, v in mapping.items() if k.startswith("[NUMBER_")}

    def put(m: re.Match) -> str:
        if m[0] not in used:
            used[m[0]] = f"[NUMBER_{len(used) + 1}]"
            mapping[used[m[0]]] = m[0]
        return used[m[0]]
    return LONG_NUMBER.sub(put, text), mapping


# ---- which items a file answers ------------------------------------------------------------------------------
def heads(pages: list[str], room: int) -> tuple[list[str], int]:
    """The beginning of every page, as much of each as fits together; of a very long file only the first pages. -> (pages, characters of each)"""
    filled = sum(bool(p.strip()) for p in pages) or 1
    each = min(HEAD, max(LEAST, room // filled - 30))
    out, used = [], 0
    for p in pages:
        text = p.strip()[:each]
        if used + len(text) + 30 > room and used:
            text = ""
        used += len(text) + 30 if text else 0
        out.append(text)
    return out, each


def really_there(quote: str, claimed: int, pages: list[str], ocr: set) -> tuple[str, int | None]:
    """The longest part of the quote that stands in the file, and its page. The model may shorten a quote ("...") or run lines together
    that are apart; a part that is not in the file is never shown."""
    parts = [quote, *re.split(r"\.{3,}|…|\n", quote)]
    for part in sorted((p.strip() for p in parts if len(_alnum(p)) >= 8), key=len, reverse=True):
        page = verify_quote(part, claimed, pages, ocr)
        if not page:
            order = sorted(range(1, len(pages) + 1), key=lambda n: n != claimed)
            page = next((n for n in order if _alnum(part) in _alnum(pages[n - 1])), None)
        if page:
            return part, page
    return "", None


def match(s: AiSettings, filename: str, pages: list[str], items: list[dict], *, ocr_pages: set | None = None, meta: dict | None = None) -> dict:
    """items: those of the engagement (service.items_of). What is marked not applicable is not offered."""
    ocr, mapping = set(ocr_pages or ()), {}
    asked = {i["ref"]: i for i in items if i["status"] != NOT_APPLICABLE}
    listing = "\n".join(f"{ref}: {hide(' '.join(i['description'].split()), mapping)[0]}" for ref, i in asked.items())
    intro = f"Items asked for:\n{listing}\n\nFile name: {hide(filename, mapping)[0]}\n\n"
    size = max(500, s.max_input_tokens - len(intro) // 4)
    sent, each = heads([hide(p, mapping)[0] for p in pages], int(MAX_PIECES * max(800, size * 4 - 1200) * 0.8))             # pieces do not fill up exactly
    parts = pieces(sent, size, {n for n, p in enumerate(sent, 1) if p})[:MAX_PIECES]
    found, read, limited = {}, set(), False
    for part in parts if asked else []:
        try:
            out = invoke_structured(s, "extract", prompt("match_ipo_v1.txt"), intro + part, FileMatches, meta=meta)
        except ApiError as e:                                                                  # the limit was reached part-way: keep what was read
            if e.code != "ai_rate_limited" or not read:
                raise
            limited = True
            break
        read |= {int(n) for n in re.findall(r"^=== Page (\d+) ===$", part, re.M)}
        for m in out.matches:
            ref = re.match(r"\W*([A-E])\W?(\d+)", m.item.upper())                                # "B4", "[B4]", "B4: Audited financial statements"
            i = ref and asked.get(ref[1] + ref[2])
            quote, page = really_there(m.source_quote, m.page, sent, ocr) if i else ("", None)
            if not page:
                continue
            hit = found.setdefault(i["ref"], {"item_id": i["id"], "ref": i["ref"], "description": i["description"], "status": i["status"], "quote": unmask(quote, mapping)[:300],
                                              "page": page, "ocr": page in ocr, "complete": False})
            hit["complete"] = hit["complete"] or m.complete
    return {"matches": [found[r] for r in asked if r in found], "pages": sum(bool(p.strip()) for p in pages), "pages_read": sorted(read), "limited": limited,
            "beginnings": any(len(p.strip()) > each for p in pages), "ocr_pages": sorted(ocr & read)}


# ---- a question ------------------------------------------------------------------------------------------------
STATE = {"ready": "every document that applies has been received", "near": "nearly complete", "blocked": "documents awaited", "na": "no document applies"}


def facts(d: dict, capital: dict) -> list[dict]:
    """What is recorded, in passages. Left out: the client's contact, and every holder's name of the share capital papers."""
    e, c, day = d["engagement"], d["counts"], lambda v: fmt_date(v) if v else "not recorded"               # noqa: E731
    group = lambda title, rows: {"title": title, "text": "\n".join(rows)}                                  # noqa: E731
    out = [group("Engagement", [f"Reference: {e['reference']}", f"Status: {e['status']}", f"Requisition issued on: {day(e['requested_on'])}", f"DRHP / filing target: {day(e['target_date'])}",
                                f"Merchant banker: {e['merchant_banker'] or 'not recorded'}", *([f"Notes: {e['notes']}"] if e["notes"] else []), *d["notes"]]),
           group("Totals", [f"Documents asked for: {c['total']}", f"Received: {c['received']}", f"Partially received: {c['partial']}", f"Pending: {c['pending']}",
                            f"Not applicable: {c['not_applicable']}", f"Outstanding (pending or partially received): {c['outstanding']}",
                            *(f"Certificate {x['code']}, {x['title']}: {STATE[x['state']]}, {x['counts']['received']} of {x['counts']['applicable']} received, {x['counts']['outstanding']} outstanding"
                              for x in d["certificates"])])]
    items = [i for x in d["certificates"] for i in x["items"]]
    waiting = sorted((i for i in items if i["age"] is not None), key=lambda i: -i["age"])[:8]
    if waiting:
        out.append(group("Waiting longest", [f"{i['ref']} {' '.join(i['description'].split())[:80]}: {i['age']} days" for i in waiting]))
    for x in d["certificates"]:
        rows = []
        for i in x["items"]:
            bits = [i["status"], i["date_received"] and f"received on {day(i['date_received'])}", i["requested_on"] and f"asked for on {day(i['requested_on'])}",
                    i["first_requested_on"] and f"first asked for on {day(i['first_requested_on'])}", i["age"] is not None and f"waiting {i['age']} days", i["is_flagged"] and "marked for follow-up",
                    i["remarks"] and f"remarks: {' '.join(i['remarks'].split())}", i["files"] and "files: " + ", ".join(f["filename"] for f in i["files"])]
            rows.append(f"{i['ref']} {' '.join(i['description'].split())} | " + "; ".join(b for b in bits if b))
        if rows:
            out.append(group(f"Tracker, certificate {x['code']}", [x["title"], *rows]))
    if capital["entries"]:
        n, last = capital["counts"], next((f for f in capital["files"] if f["kind"] == "certificate"), None)
        out.append(group("Share capital", [f"Entries read from the workbooks: {capital['entries']}", f"Allotments: {n['allotments']}", f"Reductions: {n['reductions']}", f"Transfers: {n['transfers']}",
                                          f"Holders marked as promoters: {sum(h['role'] == 'promoter' for h in capital['holders'])}",
                                          f"Events whose holders are still to be named: {sum(t['state'] == 'open' for t in capital['to_name'])}",
                                          f"Figures that do not agree: {len(capital['differences'])}", f"Rows to check: {len(capital['issues'])}",
                                          "Certificate: " + ("not filled yet" if last is None else "filled, but the figures have changed since" if last["outdated"] else "filled")]))
    return out


def ask(s: AiSettings, question: str, passages: list[dict], documents: list[dict], library: list[dict], *, meta: dict | None = None) -> dict:
    """documents: passages of the files attached to this engagement (index.query)."""
    papers = [{"title": f"{p['meta']['filename']}, page {p['meta']['page']}", "text": p["text"]} for p in documents]
    return placement.ask(s, question, passages, library, documents=papers, prompt_name="ask_ipo_v1.txt", hide=hide,
                         nothing="I could not find this in what is recorded about the engagement or in the files attached to it.", meta=meta)


# ---- a reminder ------------------------------------------------------------------------------------------------
# kind -> (label, what the model is told, subject, wording used when the model's is not fit)
MESSAGES = {
    "reminder": ("A reminder", "It is a friendly reminder that some of the papers asked for have not been received yet, and asks for them",
                 "Documents awaited for the PCS certificates", "This is a reminder about the documents we asked for in connection with the certificates for the proposed public issue. The items listed below have not reached us yet. "
                 "We would be grateful if you could send them to us."),
    "again": ("A second, firmer reminder", "The papers were asked for before and are still awaited. It is firm but courteous, says that the work on the certificates cannot be finished without them, and asks when they can be expected",
              "Second reminder: documents awaited for the PCS certificates", "We have written to you earlier about the documents listed below, which we have still not received. We cannot finish our work on the certificates without them. "
              "Please send them to us, or let us know when we can expect them."),
    "part": ("Thanks for papers received, with what is left", "It thanks them for the papers already received and asks for the ones that are still awaited",
             "Documents received, and those still awaited", "Thank you for the documents you have sent us so far. The items listed below are still awaited. We would be grateful if you could send these as well."),
}
UNFIT = re.compile(r"[\[\]{}₹\d]|https?:|penalt|legal action|prosecut|guarantee|regards|sincerely", re.I)


def message(s: AiSettings, kind: str, d: dict, request_list: str, *, meta: dict | None = None) -> dict:
    """The model is told only the kind of message. The name, dates and the list are added by code. request_list: service.request_text."""
    _, purpose, subject, standard = MESSAGES[kind]
    e = d["engagement"]
    out = invoke_structured(s, "chat", prompt("message_ipo_v1.txt"), f"{purpose}.", NoticeCover, meta=meta)
    text = re.sub(r"^\s*Dear [^\n,]*,?\s*", "", out.cover.strip()).strip()
    fit = 20 <= len(text) <= 1200 and not UNFIT.search(text)
    target = f"\n\nTarget date for filing the draft offer document: {fmt_date(e['target_date'])}." if e["target_date"] and not any("target date has passed" in n for n in d["notes"]) else ""
    return {"kind": kind, "subject": f"{subject} - {d['company']['name']}", "standard": not fit,
            "text": f"Dear {e['contact_name'] or '{recipient_name}'},\n\n{text if fit else standard}{target}\n\n{request_list}"}
