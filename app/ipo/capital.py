"""The share capital history of a company: read from the client's workbook, and laid out as annexures B, C and D of the certificate.

Ported from the client's own dashboard (parseCapTable, groupEvents, withCumulative, annexureB/C/D). tests/ipo/test_ipo_capital.py compares
the two on the same sheets. Where this deliberately differs:
  * "preferential allotment" on a line of its own does not start the preference share section;
  * a transmission is a movement between holders, not new shares; redemption, forfeiture and surrender reduce the capital; shares allotted under a
    business transfer agreement are an allotment;
  * a split given by its date and new face value alone is read (it used to vanish), and any other dated line without shares is reported;
  * the line for a split gives the old face value when only the new one is in the row, and a consolidation is worded as one;
  * a promoter's holding is restated on a split, and shares bought back from a promoter whose name was typed in or read from a sentence reduce it;
  * a transfer whose date cannot be read is reported (it used to vanish), as are allotments that seem to be in two sheets, missing prices, and
    rows of one event with different prices.
Nothing here touches the database."""
from __future__ import annotations

import io
import re
import zipfile
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from ..errors import bad_request

TYPES = (".xlsx", ".xlsm")
MAX_ROWS, MAX_COLS, MAX_UNPACKED = 20_000, 60, 200 * 1024 * 1024
ROLES = {"promoter": "Promoter", "promoter_group": "Promoter group", "selling": "Selling shareholder", "other": "Other shareholder"}
CLASS_NAME = {"equity": "equity", "preference": "preference", "ccd": "debentures"}
BLANK = "[●]"


# ---- numbers, dates, text ------------------------------------------------------------------------------
def text(v) -> str:
    if v is None:
        return ""
    if isinstance(v, datetime):
        v = v.date()
    if isinstance(v, date):
        return f"{v:%d-%m-%Y}"
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return " ".join(str(v).split())


def number(v) -> int | float | None:
    if v is None or isinstance(v, (bool, date)):
        return None
    if isinstance(v, (int, float)):
        return int(v) if v == int(v) else v
    s = str(v).strip()
    if not s or s == "-" or re.fullmatch(r"na|n\.a\.?|not applicable|nil", s, re.I):
        return None
    minus = bool(re.fullmatch(r"\(.*\)", s))
    s = re.sub(r"^(?:rs\.?|inr|rupees)", "", re.sub(r"[()₹,\s]", "", s), flags=re.I)
    m = re.match(r"[+-]?(?:\d+\.?\d*|\.\d+)", re.sub(r"/-+$", "", s))
    if not m:
        return None
    n = float(m[0])
    n = int(n) if n.is_integer() else n
    return -abs(n) if minus else n


def fmt(n, places: int | None = None) -> str:
    if n is None:
        return ""
    if places is None:
        places = 2 if abs(n % 1) > 1e-9 else 0
    return f"{Decimal(n).quantize(Decimal(1).scaleb(-places), ROUND_HALF_UP):,}"


def shares_text(n) -> str:
    """A reduction is shown in brackets, as the DRHP does."""
    return "" if n is None else f"({fmt(abs(n))})" if n < 0 else fmt(n)


_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]


def _month(w: str) -> int | None:
    w = w.lower().replace(".", "")
    return next((i for i, m in enumerate(_MONTHS, 1) if len(w) >= 3 and (m.startswith(w) or w == "sept" and i == 9)), None)


def _date(y: int, m: int | None, d: int) -> str | None:
    if y < 100:
        y += 2000 if y < 70 else 1900
    try:
        return date(y, m or 0, d).isoformat()
    except ValueError:
        return None


def day(v) -> str | None:
    """"05th September 2014", "31.01.2018", an Excel date or its number -> "2014-09-05"."""
    if isinstance(v, datetime):
        return (v + timedelta(minutes=5)).date().isoformat() if v.hour == 23 and v.minute >= 55 else v.date().isoformat()      # Excel can fall seconds short of midnight
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float)):
        return (date(1899, 12, 30) + timedelta(days=round(v))).isoformat() if 20000 < v < 80000 else None
    s = str(v).strip()
    if m := re.fullmatch(r"(\d{1,2})\s*(?:st|nd|rd|th)?[\s.\-]+([A-Za-z]{3,})[\s.\-,]+(\d{2,4})", s):
        return _date(int(m[3]), _month(m[2]), int(m[1]))
    if m := re.fullmatch(r"([A-Za-z]{3,})[\s.\-,]+(\d{1,2})\s*(?:st|nd|rd|th)?[\s.\-,]+(\d{2,4})", s):
        return _date(int(m[3]), _month(m[1]), int(m[2]))
    if m := re.fullmatch(r"(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})", s):
        return _date(int(m[3]), int(m[2]), int(m[1]))
    if m := re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", s):
        return _date(int(m[1]), int(m[2]), int(m[3]))
    return None


def long_date(iso: str | None) -> str:
    """As the DRHP writes it: September 5, 2014."""
    return f"{date.fromisoformat(iso):%B} {int(iso[8:])}, {iso[:4]}" if iso else BLANK


# ---- what kind of event ----------------------------------------------------------------------------------
def kind_of(nature: str, cls: str = "equity") -> str:
    s = re.sub(r"business transfer|transfer of (?:the |its )?(?:business|undertaking)", " ", nature.lower())
    if re.search(r"transfer|gift|transmission", s):
        return "transfer"
    if re.search(r"buy\s*-?\s*back", s):
        return "buyback"
    if re.search(r"redemption|redeemed", s):
        return "redemption"
    if re.search(r"forfeit|surrender", s):
        return "forfeiture"
    if re.search(r"cancellation|cancelled|extinguish", s):
        return "cancellation"
    if re.search(r"\bsplit\b|sub-?division|sub\s*divided|consolidation of (?:the )?(?:equity |preference )?(?:shares|share capital|face)", s):
        return "split"
    if "bonus" in s:
        return "bonus"
    if re.search(r"conversion|convert", s):
        return "converted" if cls != "equity" and re.search(r"\b(?:in)?to\b.{0,20}\bequity", s) else "conversion"       # out of this class
    return "allotment"


TAKEN_FROM = {"buyback": "bought back from", "cancellation": "cancelled, held by", "redemption": "redeemed from", "forfeiture": "forfeited, held by",
              "converted": "converted into equity shares, held by"}                    # the kinds that reduce the issued capital


# ---- names -------------------------------------------------------------------------------------------------
def norm(name: str) -> str:
    """The same holder is written "M/s. Example Services Pvt.Ltd" in one file and "Example Services Private Limited" in another."""
    whole = t = re.sub(r"[“”\"'’`]", "", str(name or "").lower()).strip()
    for _ in range(3):
        t = re.sub(r"^(m\s*/\s*s|messrs|mr|mrs|ms|miss|dr|shri|sri|smt|late)[\s.,]+", "", t)
    t = re.sub(r"\b(private|pvt|limited|ltd|llp|inc|incorporated|company|co|pte|plc|the)\b", " ", t)
    return " ".join(re.sub(r"[^a-z0-9]+", " ", t).split()) or whole


def _clean_name(s: str) -> str:
    t = text(s)
    for p in (r"^the following allotments? (?:have|has) been made[:\-]?\s*", r"^allotments? (?:have|has) been made (?:to|in favour of)\s*",
              r"^(?:shares? )?allotted to\s*", r"^to\s+"):
        t = re.sub(p, "", t, flags=re.I)
    return re.sub(r"[.,;]\s*$", "", t).strip()


def _is_prose(t: str) -> bool:
    return (not t.strip() or len(t) > 90 or ";" in t or bool(re.search(r"\d[\d,]*\s*(?:shares|equity)", t, re.I))
            or bool(re.search(r"\bratio\b|face value from|split of|every\s+\d", t, re.I)))


def _party(s: str) -> str:
    t = re.sub(r"^(?:and|also|to|the|of|in favour of|favour of)\s+", "", text(s), flags=re.I)
    t = re.sub(r"[,;:\-]+$", "", re.sub(r"^[,;:.\-]+", "", t)).strip()
    return re.sub(r"\bM\s*/\s*s\b\.?", "M/s.", re.sub(r"\.$", "", t).strip(), count=1, flags=re.I)


def _is_party(t: str) -> bool:
    return (3 <= len(t) <= 70 and not re.search(r"\d", t) and bool(re.search(r"[A-Za-z]{3}", t))
            and not re.search(r"\b(?:allot|allotted|share|shares|value|each|total|totaling|totalling|ratio|respectively|following|made)\b", t, re.I))


_NAME, _COUNT, _UNIT = r"([A-Za-z][A-Za-z.,&'’/\s-]{2,69}?)", r"(\d[\d,]*(?:\.\d+)?)", r"\s*(?:equity\s+|preference\s+)?shares?"


def names_in(sentence: str, total) -> list[dict] | None:
    """"Asha Rao has been allotted 514 shares, totaling 51,400; ..." -> the names and the number just before the word "shares".
    Only ever printed when the numbers add up to the total the workbook gives for the event."""
    s, out = text(sentence), {}

    def add(name: str, n) -> None:
        name = _party(name)
        if _is_party(name):
            out.setdefault(name.lower(), {"name": name, "shares": n})
    for m in re.finditer(_NAME + r"\s+(?:has|have|was|were|being)\s+(?:been\s+)?allotted\s+" + _COUNT + _UNIT + r"\b", s, re.I):
        add(m[1], number(m[2]))
    if not out:
        for m in re.finditer(r"\bto\s+" + _NAME + r"\s+of\s+" + _COUNT + _UNIT + r"\b", s, re.I):
            add(m[1], number(m[2]))
    if not out:
        for m in re.finditer(_COUNT + _UNIT + r"\s+(?:were\s+|was\s+)?(?:allotted|issued)\s+to\s+" + _NAME + r"(?=[;,]|\sand\s|$)", s, re.I):
            add(m[2], number(m[1]))
    if not out:                                                                       # one recipient and no number
        found = [m[1] for m in re.finditer(r"\b(?:in favour of|favour of|allotted to|issued to|made to)\s+" + _NAME + r"(?=;|$)", s, re.I)]
        if found and not re.search(r"\band\b", _party(found[-1]), re.I):
            add(found[-1], None if total is None else abs(total))
    return list(out.values()) or None


# ---- the workbook --------------------------------------------------------------------------------------------
_COLS = [(k, re.compile(p, re.I)) for k, p in (
    ("date", r"date of allotment|date of event|date of transfer|^date$"), ("nature", r"nature of allotment|nature of transaction|nature of transfer"),
    ("consideration", r"nature of consideration"), ("shares", r"^number of (equity |preference |debenture )?shares|^no\.?\s*of\s*shares|^shares transferred"),
    ("cum_a", r"cumulative number"), ("cum_b", r"cumulative number"), ("face_value", r"face value"),
    ("issue_price", r"issue price|acquisition price|offer price|transfer price"), ("cum_capital", r"cumulative paid-?up"),
    ("names", r"names? of allottees?|names? of the allottees?"), ("from", r"name of (the )?transferor|^transferor|name of the shareholders?"),
    ("to", r"name of (the )?transferees?|^transferees?"),
    *(("other%d" % i, p) for i, p in enumerate((r"resident", r"shareholders meeting|or\s*/\s*sr", r"valuation", r"pas\s*-?\s*3|form\s*-?\s*2|sh-?4", r"bank statement", r"remark"))))]


def _header(row: list) -> dict[str, int]:
    out = {}
    for c, v in enumerate(row):
        cell = text(v)
        key = cell and next((k for k, p in _COLS if k not in out and p.search(cell)), None)
        if key:
            out[key] = c
    return out


def _section(t: str) -> str | None:
    s = t.lower()
    if "equity share capital" in s or re.fullmatch(r"\W*(?:[a-z0-9]{1,3}[.)])?\s*equity shares?\W*", s):
        return "equity"
    if re.search(r"debenture|\bccds?\b", s):
        return "ccd"
    return "preference" if re.search(r"preference|\bpref\b|\bccps\b", s) else None


def _sub_header(row: list) -> int | None:
    """Where an "S. No. | Shareholders | No. of Shares" strip starts."""
    for c in range(len(row) - 2):
        if (re.fullmatch(r"s\.?\s*no\.?", text(row[c]), re.I) and re.search(r"shareholder|allottee|holder|name", text(row[c + 1]), re.I)
                and re.search("shares", text(row[c + 2]), re.I)):
            return c
    return None


def _split_sentence(t: str) -> dict | None:
    """A split is often stated only as a sentence: read the two face values, the date and the new number out of it."""
    if not re.search(r"sub-?divid|sub\s*divided|\bsplit\b|sub-?division|consolidat", t, re.I):
        return None
    values = [v for v in (number(m) for m in re.findall(r"(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)", t, re.I)) if v]
    new = next((v for v in values if v != values[0]), None)
    if new is None:
        return None
    m = re.search(r"[A-Za-z]{3,}\s+\d{1,2},?\s+\d{4}|\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,},?\s+\d{4}", t)
    counts = [number(c) for c in re.findall(r"(\d[\d,]{4,})\s*(?:equity\s+)?shares", t, re.I)]
    return {"date": day(m[0]) if m else None, "old": values[0], "new": new, "count": counts[-1] if counts else None}


def parse(rows: list[list], sheet: str = "") -> dict:
    """{events, issues, notes, mode}. Every data row becomes exactly one event. Three layouts are read: one row per allottee ("flat"), one row
    per event with its allottees underneath ("nested"), and a register with transferor and transferee columns ("transfer")."""
    events, issues, notes, cols, cls = [], [], [], None, _section(sheet) or "equity"
    sub = current = pending_date = None
    mode, pending_nature, pending_row = "flat", "", 0

    def issue(n: int, message: str) -> None:
        issues.append({"row": n, "sheet": sheet, "message": message})

    def event(n: int, row: list, on: str | None, nature: str, name, shares, part: int = 0, **more) -> dict:
        get = lambda k: row[cols[k]] if k in cols and cols[k] < len(row) else None                          # noqa: E731
        kind = more.pop("kind", None) or kind_of(nature, cls)
        clean = _clean_name(name)
        cum = number(get("cum_b"))
        e = {"id": f"{n}.{part}", "row": n, "cls": cls, "kind": kind, "date": on, "nature": nature, "consideration": text(get("consideration")),
             "shares": -abs(shares) if shares is not None and kind in TAKEN_FROM else shares, "face_value": number(get("face_value")),
             "issue_price": number(get("issue_price")), "cum_shares": cum if cum is not None else number(get("cum_a")), "said": text(name),
             "name": "" if _is_prose(clean) else clean, "prose": _is_prose(clean), **more}
        events.append(e)
        return e

    def lost() -> None:
        """A date that led to no entry is never dropped silently."""
        if pending_date:
            issue(pending_row, f"The line of {long_date(pending_date)} has a date but no shares, so it is not included.")

    for n, row in enumerate(rows, 1):
        filled = [text(c) for c in row if text(c)]
        if not filled:
            continue
        joined = " ".join(filled)
        head = _header(row)
        if "date" in head and ("nature" in head or ("to" in head and "from" in head)):       # a sheet can repeat its headings per section
            lost()
            cols, sub, current, pending_date, pending_nature = head, None, None, None, ""
            mode = "transfer" if "to" in cols and "from" in cols else "flat"
            of = text(row[cols["shares"]]) if "shares" in cols else ""
            cls = {"preference": "preference", "ccd": "ccd"}.get(_section(of), cls)
            continue
        if len(filled) <= 2 and len(joined) <= 120 and (found := _section(joined)):
            cls, current = found, None
            continue
        if cols is None:
            continue
        cell = lambda k: row[cols[k]] if k in cols and cols[k] < len(row) else None                          # noqa: E731
        strip = _sub_header(row)
        if strip is not None:
            sub, mode = strip, "nested"
            if not any(text(c) for i, c in enumerate(row) if not strip <= i <= strip + 2):
                continue
        on, nature, count = day(cell("date")), text(cell("nature")), number(cell("shares"))
        in_sub = sub is not None and strip is None                       # when the strip is in this row, its cells are titles, not an allottee
        sub_name = text(row[sub + 1]) if in_sub and sub + 1 < len(row) else ""
        sub_count = number(row[sub + 2]) if in_sub and sub + 2 < len(row) else None
        names = "" if sub is not None else text(cell("names"))

        if mode == "transfer":
            if not on:
                if count is not None and (text(cell("from")) or text(cell("to"))):
                    issue(n, f'The date of this transfer could not be read ("{text(cell("date"))}"), so it is not in annexure D.')
                elif not (count is not None and re.search("total", joined, re.I)):
                    notes.append({"row": n, "sheet": sheet, "text": joined[:300]})
                continue
            e = event(n, row, on, nature or f"Transfer of {shares_text(abs(count)) + ' ' if count is not None else ''}shares", "", count, kind="transfer")
            e["from"], e["to"] = text(cell("from")), text(cell("to"))
            if not e["from"] or not e["to"]:
                issue(n, f"Transfer on {long_date(on)}: the transferor or the transferee is blank.")
            if count is None:
                issue(n, f"Transfer on {long_date(on)}: there is no number of shares.")
            continue

        if in_sub and not on and count is None and sub_name and sub_count is not None:          # an allottee under its event
            if re.fullmatch(r"(?:grand |sub[- ]?)?total\W*", sub_name, re.I):
                continue
            if current is None:
                issue(n, f'The allottee "{sub_name}" stands above the first allotment and is not included.')
                continue
            e = event(n, current["row"], current["date"], current["nature"], sub_name, sub_count, current["n"], cls=current["cls"], parent=current["at"])
            if current["n"] == 1:
                e["event_shares"] = current["count"]
            current["n"] += 1
            continue

        cums = [number(cell(k)) for k in ("cum_capital", "cum_b", "cum_a")]
        if count is None and not any(cums) and not sub_name and not names:                    # a line that belongs to the next event, or a sentence
            if (s := _split_sentence(joined)):
                known = on or s["date"] or pending_date
                e = event(n, row, known or (events[-1]["date"] if events else None), "Sub-division of equity shares", "", None, kind="split")
                e.update(face_value=s["new"], old_face_value=s["old"], cum_shares=s["count"])
                if not known:
                    issue(n, f"A split is described without a date; {long_date(e['date'])} is used. Check it.")
                current = None
            elif (on or pending_date) and kind_of(nature) == "split" and number(cell("face_value")):        # a split needs no number: the face values give it
                event(n, row, on or pending_date, nature, "", None)
                pending_date, pending_nature, current = None, "", None
            elif on or nature:
                if on:
                    lost()
                pending_date, pending_nature, pending_row = on or pending_date, nature or pending_nature, n
            else:
                notes.append({"row": n, "sheet": sheet, "text": joined[:300]})
            continue

        if on and pending_date and on != pending_date:
            lost()
            pending_nature = ""
        on, nature = on or pending_date, nature or pending_nature
        pending_date, pending_nature = None, ""
        if not on:
            if text(cell("date")):
                if not re.fullmatch(r"(?:grand |sub[- ]?)?total\W*", text(cell("date")), re.I):
                    issue(n, f'The date "{text(cell("date"))}" could not be read, so this row is not included.')
            elif not any(cums) and (names or sub_name):
                issue(n, "This row has no date, so it is not included.")
            continue                                                                          # otherwise the sheet's own totals
        if strip is not None:                                                                 # opens an event; the rows below are its allottees
            current = {"row": row, "at": n, "date": on, "nature": nature, "cls": cls, "count": count, "n": 1}
            continue
        e = event(n, row, on, nature, sub_name if sub is not None else names, sub_count if sub_count is not None else count, 1 if sub is not None else 0)
        if sub is not None:
            e["event_shares"] = count
            current = {"row": row, "at": n, "date": on, "nature": nature, "cls": cls, "count": count, "n": 2}
        if e["kind"] == "transfer":
            m = re.match(r"([\s\S]{2,}?)\s+to\s+([\s\S]{2,})$", e["said"], re.I)
            e["from"] = text(cell("from")) or (m[1].strip(" ,;") if m else "")
            e["to"] = text(cell("to")) or (m[2].strip(" ,;") if m else "")
            if not e["from"] or not e["to"]:
                issue(n, f'Transfer on {long_date(on)}: from whom and to whom could not be read from "{e["said"]}". Write it as "A to B" in the workbook and read it again.')
        if not nature:
            issue(n, f"The entry of {long_date(on)} does not say what it was; it is treated as an allotment.")
        if e["shares"] is None and e["kind"] != "split":
            issue(n, f"There is no number of shares for the entry of {long_date(on)}.")
    lost()
    return {"events": events, "issues": issues, "notes": notes, "mode": mode, "found": cols is not None}


def read(name: str, raw: bytes) -> dict:
    """A workbook -> {events, issues, notes, sheets}. Every visible sheet that reads as share capital data is taken: allotments and transfers are often apart."""
    from openpyxl import load_workbook
    unreadable = bad_request("This workbook could not be read (is it password-protected or damaged? An .xls file has to be saved as .xlsx first).", {"file": "Could not be read"})
    out = {"events": [], "issues": [], "notes": [], "sheets": []}
    try:
        check_zip(raw)
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception:                                                                         # noqa: BLE001
        raise unreadable
    try:
        for ws in wb.worksheets:
            if ws.sheet_state != "visible":
                out["sheets"].append({"name": ws.title, "mode": None, "entries": 0, "why": "hidden, not read"})
                continue
            rows, last = [], 0
            for n, row in enumerate(ws.iter_rows(values_only=True, max_col=MAX_COLS), 1):
                rows.append(list(row))
                if any(text(c) for c in row):
                    last = n
                if last > MAX_ROWS:
                    raise bad_request(f"The sheet {ws.title} has more than {MAX_ROWS} rows.", {"file": "Too many rows"})
                if n - last > 1000:
                    break
            got = parse(rows[:last], ws.title)
            if got["events"]:
                k = len(out["sheets"])
                for e in got["events"]:
                    e["id"], e["sheet"] = f"{k}.{e['id']}", ws.title
                for part in ("events", "notes"):
                    out[part] += got[part]
            if got["events"] or got["found"]:
                out["issues"] += got["issues"]
            out["sheets"].append({"name": ws.title, "mode": got["mode"] if got["events"] else None, "entries": len(got["events"]),
                                  "why": None if got["events"] else "no entries under its headings" if got["found"] else "no share capital headings"})
    except Exception as e:                                                                    # noqa: BLE001
        raise e if getattr(e, "status", None) or type(e).__name__ == "ApiError" else unreadable
    finally:
        wb.close()
    if not out["events"]:
        raise bad_request('No share capital entries were found. A sheet needs a heading row with "Date of allotment" and "Nature of allotment", or for transfers '
                          '"Date of transfer", "Name of transferor" and "Name of transferee".', {"file": "Nothing found"})
    return out


def check_zip(raw: bytes) -> None:
    """Office files are zip files: refuse one that would unpack to something enormous."""
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        if sum(i.file_size for i in z.infolist()) > MAX_UNPACKED:
            raise ValueError("too large when unpacked")


# ---- events -> the rows of the annexure ------------------------------------------------------------------------
def key_of(e: dict) -> str:
    return f"{e['cls']}|{e['date']}|{e['kind']}|{' '.join(e['nature'].lower().split())}"


def group(events: list[dict]) -> list[dict]:
    """The DRHP has one row per allotment with its allottees inside. Entries with the same class, date, kind and nature are one event."""
    out: dict[str, dict] = {}
    for e in events:
        out.setdefault(key_of(e), {"key": key_of(e), **{k: e[k] for k in ("cls", "kind", "date", "nature")}, "rows": []})["rows"].append(e)
    for g in out.values():
        rows, first = g["rows"], g["rows"][0]
        g.update({k: first[k] for k in ("consideration", "face_value", "issue_price")}, shares=sum(e["shares"] or 0 for e in rows), old_face_value=first.get("old_face_value"),
                 cum_said=rows[-1]["cum_shares"], total_said=first.get("event_shares"), read=None, ties=False, sentence="")
        g["unnamed"] = g["kind"] not in ("transfer", "split") and any(e["prose"] for e in rows)
        g["differs"] = [k for k in ("face_value", "issue_price", "consideration") if g["kind"] not in ("transfer", "split") and len({e[k] for e in rows}) > 1]
        if g["unnamed"]:
            got = []
            for e in rows:
                part = [{"name": e["name"], "shares": e["shares"]}] if not e["prose"] else names_in(e["said"], e["shares"])
                if e["prose"]:
                    g["sentence"] = g["sentence"] or e["said"]
                if part is None:
                    got = None
                    break
                got += part
            if got:
                g["read"], g["read_total"] = got, sum(abs(a["shares"] or 0) for a in got)
                g["ties"] = abs(g["read_total"] - abs(g["shares"])) < 0.5
    return list(out.values())


def cumulate(groups: list[dict]) -> None:
    """The running total, worked out per class and compared with the sheet's own column."""
    total, face = {}, {}
    for g in groups:
        c = g["cls"]
        before = total.setdefault(c, 0)
        if g["kind"] == "split":
            old = g["old_face_value"] = g["old_face_value"] if g["old_face_value"] is not None else face.get(c)
            new = g["face_value"]
            if g["cum_said"] is not None:
                total[c] = g["cum_said"]
            elif new and old and before:
                total[c] = int(Decimal(before) * Decimal(str(old)) / Decimal(str(new)) + Decimal("0.5"))
            elif g["shares"]:
                total[c] = g["shares"]
            g["ratio"] = Decimal(str(old)) / Decimal(str(new)) if old and new else Decimal(total[c]) / Decimal(before) if before else Decimal(1)
            g["restated"] = int(before * g["ratio"] + Decimal("0.5"))
        elif g["kind"] != "transfer":
            total[c] += g["shares"]
        if g["face_value"] is not None and g["kind"] != "transfer":
            face[c] = g["face_value"]
        moves = g["kind"] == "transfer"
        g["cum"] = None if moves else total[c]
        g["capital"] = None if moves or face.get(c) is None else total[c] * face[c]
        said = g["cum_said"]
        # inside an allotment of several rows the sheet's column runs per allottee, and some sheets only repeat the row's own number there
        g["cum_differs"] = (g["kind"] not in ("transfer", "split") and len(g["rows"]) == 1 and said is not None
                            and abs(said - abs(g["shares"])) >= 0.5 and abs(said - total[c]) > 0.5)


class Capital:
    """The entries of the workbooks in use, with what the firm has decided: roles, names to print, allottees typed in."""

    def __init__(self, events: list[dict], holders: dict | None = None, allottees: dict | None = None, base: int | None = None, matrix: dict | None = None):
        self.events = sorted(events, key=lambda e: e["date"] or "")                            # stable: entries of one day keep the order of their sheet
        self.given, self.typed = holders or {}, allottees or {}
        self.groups = group(self.events)
        cumulate(self.groups)
        self.matrix = {norm(n): role for role in ("promoter_group", "promoter") for n in (matrix or {}).get(role, [])}
        self.unmatched = []
        self.holders = self._holders()
        if matrix:
            self.unmatched = [{"name": n, "role": role} for role in ("promoter", "promoter_group") for n in matrix.get(role, []) if norm(n) not in {h["key"] for h in self.holders}]
        closing = {g["cls"]: g["cum"] for g in self.groups if g["cum"] is not None}
        self.issued = closing.get("equity", 0) + closing.get("preference", 0)
        self.base = base or self.issued
        self.classes = [c for c in ("equity", "preference", "ccd") if c in {g["cls"] for g in self.groups}]

    # ---- names and roles
    def shown(self, name: str) -> str:
        return (self.given.get(norm(name)) or {}).get("print_as") or name

    def role(self, name: str) -> tuple[str, str | None]:
        """(role, who gave it): by hand, else from the matrix. It does not matter which of two spellings was given the role."""
        same = [norm(name), norm(self.shown(name))]
        same += [k for k, v in self.given.items() if v.get("print_as") and norm(v["print_as"]) == same[1]]
        for source, by in ((lambda k: (self.given.get(k) or {}).get("role"), "hand"), (self.matrix.get, "matrix")):
            for k in same:
                if source(k):
                    return source(k), by
        return "other", None

    def allottees(self, g: dict) -> list[dict]:
        typed = self.typed.get(g["key"])
        if typed:
            return typed
        if g["read"] and g["ties"]:
            return g["read"]
        return [a for a in g["rows"] if a["name"]]

    def _holders(self) -> list[dict]:
        out: dict[str, dict] = {}

        def add(name: str) -> None:
            if name:
                h = out.setdefault(norm(name), {"key": norm(name), "name": name, "entries": 0, "spellings": []})
                h["entries"] += 1
                if name not in h["spellings"]:
                    h["spellings"].append(name)
        for g in self.groups:
            if g["kind"] == "transfer":
                for e in g["rows"]:
                    add(e.get("from"))
                    add(e.get("to"))
            else:
                for a in self.allottees(g):
                    add(a["name"])
        for h in out.values():
            h["role"], h["role_by"] = self.role(h["name"])
            h["print_as"] = (self.given.get(h["key"]) or {}).get("print_as")
        return list(out.values())

    # ---- annexure B: the share capital history
    def annexure_b(self, cls: str) -> dict:
        unit = {"preference": "Preference Shares", "ccd": "CCDs"}.get(cls, "equity shares")
        one = "equity share" if cls == "equity" else "share"
        cols = [f"Date of allotment/ buy back of {unit}", f"Number of {unit} allotted/ bought back", f"Face value per {one} (in ₹)",
                f"Issue price/ buy back price per {one} (in ₹)", "Nature of allotment/ details of buy back", "Nature of consideration",
                f"Names of allottees/ shareholders/ persons from whom {unit} were bought back", f"Cumulative number of {unit}", f"Cumulative paid-up {one} capital (in ₹)"]
        rows = []
        for g in self.groups:
            if g["cls"] != cls or g["kind"] == "transfer":
                continue
            row = {"entries": [e["uid"] for e in g["rows"]]}
            if g["kind"] == "split":
                each = {"preference": "preference share", "ccd": "debenture"}.get(cls, "equity share")
                old, new = fmt(g["old_face_value"]) or BLANK, fmt(g["face_value"]) or BLANK
                up = g["old_face_value"] and g["face_value"] and g["face_value"] > g["old_face_value"]
                rows.append({**row, "kind": "narrative", "text": f"Pursuant to a resolution passed by the Board and a resolution passed by the Shareholders on {long_date(g['date'])}, "
                             + (f"the {each}s of face value of ₹ {old} each have been consolidated into {each}s of face value of ₹ {new} each" if up else
                                f"each {each} of face value of ₹ {old} each has been split into {each}s of face value of ₹ {new} each")
                             + f". Accordingly, the issued, subscribed and paid-up capital of the Company was {'consolidated' if up else 'sub-divided'} to "
                             f"{fmt(g['cum'])} {each}s of face value of ₹ {new} each."})
                continue
            people, names, nested = self.allottees(g), BLANK, None
            if len(people) == 1:
                verb = TAKEN_FROM.get(g["kind"], "allotted to")
                names = (f"{fmt(abs(people[0]['shares'] or g['shares'] or 0))} {unit} of face value of ₹ {fmt(g['face_value']) or BLANK} each {verb} {self.shown(people[0]['name'])}")
            elif people:
                names, nested = "", {"cols": ["Name of the allottee", f"Number of {unit} allotted"],
                                     "rows": [[self.shown(a["name"]), fmt(abs(a["shares"] or 0))] for a in people]}
            rows.append({**row, "kind": "data", "nested": nested, "nested_at": 6 if nested else None, "cells": [
                long_date(g["date"]), shares_text(g["shares"]), fmt(g["face_value"]) or BLANK, "N.A." if self._no_price(g) else fmt(g["issue_price"], 2), g["nature"],
                g["consideration"] or BLANK, names, fmt(g["cum"]), fmt(g["capital"])]})
        what = {"equity": "equity share capital", "preference": "preference share capital"}.get(cls, "compulsorily convertible debentures")
        return {"title": f"Build-up of {what}", "cols": cols, "rows": rows}

    @staticmethod
    def _no_price(g: dict) -> bool:
        return g["kind"] in ("cancellation", "bonus") or bool(re.search("scheme|merger|amalgamation", g["nature"], re.I)) or g["issue_price"] is None

    # ---- annexure C: the promoters' build-up
    def promoters(self, cls: str) -> list[dict]:
        """Every movement of each promoter's holding. Two spellings printed under one name are one promoter."""
        out: dict[str, dict] = {}

        def move(name: str, shares, e: dict, label: str) -> None:
            if self.role(name)[0] == "promoter":
                p = out.setdefault(norm(self.shown(name)), {"name": self.shown(name), "rows": [], "total": 0, "lowest": 0})
                p["rows"].append({"date": e["date"], "label": label, "shares": shares, "consideration": e["consideration"], "face_value": e["face_value"],
                                  "price": e["issue_price"], "adjust": Decimal(1)})
                p["total"] += shares or 0
                p["lowest"] = min(p["lowest"], p["total"])
        for g in self.groups:
            if g["cls"] != cls:
                continue
            if g["kind"] == "split":
                for p in out.values():
                    new = int(p["total"] * g["ratio"] + Decimal("0.5"))
                    for r in p["rows"]:
                        r["adjust"] *= g["ratio"]
                    if p["total"] > 0:
                        word = "consolidation" if g["ratio"] < 1 else "sub-division"
                        p["rows"].append({"text": f"Pursuant to the {word} of shares on {long_date(g['date'])}, {fmt(p['total'])} shares of face value of ₹ {fmt(g['old_face_value']) or BLANK} each "
                                                  f"held became {fmt(new)} shares of face value of ₹ {fmt(g['face_value']) or BLANK} each."})
                        for r in p["rows"]:
                            r.setdefault("adjust", Decimal(1))
                    p["total"] = new
            elif g["kind"] == "transfer":
                for e in g["rows"]:
                    how = "Gift" if re.search("gift", e["nature"], re.I) else "Transmission" if re.search("transmission", e["nature"], re.I) else "Transfer"
                    label = f"{how} of shares from {self.shown(e['from']) or BLANK} to {self.shown(e['to']) or BLANK}"
                    for side, sign in (("to", 1), ("from", -1)):
                        if e[side]:
                            move(e[side], sign * abs(e["shares"] or 0), e, label)
            else:
                for a in self.allottees(g):
                    n = g["shares"] if a["shares"] is None else a["shares"]
                    move(a["name"], -abs(n) if g["kind"] in TAKEN_FROM else n, g, g["nature"])
        return list(out.values())

    def _percent(self, n) -> str:
        if not self.base:
            return BLANK
        p = Decimal(abs(n)) / Decimal(self.base) * 100
        return "Nil" if p == 0 else "Negligible" if p < Decimal("0.01") else f"{p.quantize(Decimal('0.01'), ROUND_HALF_UP)}"

    def annexure_c(self, cls: str) -> dict:
        unit, one = ("Preference Shares", "share") if cls == "preference" else ("equity shares", "equity share")
        cols = ["Date of allotment/ transfer", "Nature of transaction", f"Number of {unit} allotted/ transferred", "Nature of consideration", f"Face value per {one} (in ₹)",
                f"Issue price/ transfer price per {one} (in ₹)", "Percentage of the pre-Offer equity share capital on a fully diluted basis (%)",
                "Percentage of post-Offer equity share capital (%)"]
        rows, tags, grand = [], [], 0
        total = lambda label, n: {"kind": "total", "cells": [label, "", shares_text(n) if n else "Nil", "", "", "", self._percent(n), BLANK]}                        # noqa: E731
        for i, p in enumerate(self.promoters(cls)):
            rows.append({"kind": "section", "text": p["name"]})
            rows += [{"kind": "narrative", "text": r["text"]} if "text" in r else {"kind": "data", "cells": [
                long_date(r["date"]), r["label"], shares_text(r["shares"]), r["consideration"] or BLANK, fmt(r["face_value"]) or BLANK,
                "N.A." if r["price"] is None else fmt(r["price"], 2), self._percent((r["shares"] or 0) * r["adjust"]), BLANK]} for r in p["rows"]]
            tags.append("ABCDEFGHIJKLMNOPQRSTUVWXYZ"[i % 26] * (i // 26 + 1))
            rows.append(total(f"Total ({tags[-1]})", p["total"]))
            grand += p["total"]
        if tags:
            rows.append(total(f"Total ({'+'.join(tags)})", grand))
        return {"title": f"Build-up of the Promoters’ {'preference' if cls == 'preference' else 'equity'} shareholding", "cols": cols, "rows": rows}

    # ---- annexure D: transfers
    def annexure_d(self, related_only: bool = False) -> dict:
        cols = ["Sr. No.", "Name of the transferor", "Name of the transferee", "Date of transfer", "Number of equity shares transferred", "Nature of transaction",
                "Face value per equity share (in ₹)", "Transfer price per equity share (in ₹)"]
        rows = []
        for e in (e for g in self.groups if g["kind"] == "transfer" for e in g["rows"]):
            if related_only and all(self.role(e[s])[0] == "other" for s in ("from", "to")):
                continue
            rows.append({"kind": "data", "entries": [e["uid"]], "cells": [
                str(len(rows) + 1), self.shown(e["from"]) or BLANK, self.shown(e["to"]) or BLANK, long_date(e["date"]), fmt(abs(e["shares"] or 0)),
                e["nature"] + ("" if e["cls"] == "equity" else f" ({CLASS_NAME[e['cls']]})"), fmt(e["face_value"]) or BLANK,
                "N.A." if e["issue_price"] is None else fmt(e["issue_price"], 2)]})
        return {"title": "Details of transfers of Shares", "cols": cols, "rows": rows}

    def annexures(self, related_only: bool = False) -> list[dict]:
        out = [{"key": "B", "label": "Annexure B: equity", "about": "Every allotment, buy-back and cancellation since incorporation.", **self.annexure_b("equity")}]
        if "preference" in self.classes:
            out.append({"key": "B_pref", "label": "Annexure B: preference", "about": "Preference share allotments.", **self.annexure_b("preference")})
        if "ccd" in self.classes:
            out.append({"key": "B_ccd", "label": "Annexure B: debentures", "about": "For reference: the certificate has no place for debentures.", **self.annexure_b("ccd")})
        out.append({"key": "C", "label": "Annexure C: Promoters", "about": "The same entries, for the holders marked as promoters.", **self.annexure_c("equity")})
        if "preference" in self.classes:
            out.append({"key": "C_pref", "label": "Annexure C: preference", "about": "Preference shares of the promoters.", **self.annexure_c("preference")})
        out.append({"key": "D", "label": "Annexure D: transfers", "about": "Transfers to or from a promoter, the promoter group or a selling shareholder."
                    if related_only else "Every transfer in the workbooks.", **self.annexure_d(related_only)})
        return out

    # ---- checks
    def reconcile(self) -> dict:
        """Did every entry reach annexure B or D, and none twice?"""
        placed = [u for t in (*(self.annexure_b(c) for c in self.classes), self.annexure_d()) for r in t["rows"] for u in r["entries"]]
        rows = {e["uid"]: f"{e.get('sheet') or ''} row {e['row']}".strip() for e in self.events}
        return {"total": len(self.events), "missing": [v for u, v in rows.items() if u not in set(placed)], "repeated": sorted({rows[u] for u in placed if placed.count(u) > 1})
                if len(placed) != len(set(placed)) else []}

    def to_name(self) -> list[dict]:
        """Events described in a sentence: who received the shares has to be typed in, or was read from it and can be corrected."""
        out = []
        for g in self.groups:
            if not g["unnamed"]:
                continue
            typed = self.typed.get(g["key"])
            state = "typed" if typed else "read" if g["read"] and g["ties"] else "open"
            why = None
            if state == "open":
                s = g["sentence"]
                why = ("The name cell is empty." if not s else f"The names read from it add up to {fmt(g['read_total'])} shares, not {fmt(abs(g['shares']))}." if g["read"] else
                       "It gives the ratio, not the holders who received the shares." if re.search(r"\bratio\b|\bfor every\b|\d\s*:\s*\d", s, re.I) else
                       "It names who renounced the shares, not who received them." if re.search("renounc", s, re.I) else "No name with a number of shares could be read from it.")
            people = typed or g["read"] or []
            out.append({"key": g["key"], "date": g["date"], "nature": g["nature"], "shares": abs(g["shares"]), "where": self._where(g), "sentence": g["sentence"], "state": state,
                        "why": why, "allottees": [{"name": a["name"], "shares": abs(a["shares"]) if a["shares"] is not None else None} for a in people]})
        return out

    @staticmethod
    def _where(g: dict) -> str:
        rows = list(dict.fromkeys(e.get("parent") or e["row"] for e in g["rows"]))
        return f"{g['rows'][0].get('sheet') or ''} row {', '.join(map(str, rows[:8]))}{' …' if len(rows) > 8 else ''}".strip()

    def differences(self) -> list[dict]:
        """Things the workbook says that do not agree. Nothing is changed because of them; each says what is printed."""
        out = []

        def add(g: dict | None, message: str) -> None:
            out.append({"title": f"{long_date(g['date'])}, {g['nature']}" if g else None, "where": self._where(g) if g else None, "message": message})
        for g in self.groups:
            typed = self.typed.get(g["key"])
            if g["total_said"] is not None and g["kind"] != "transfer" and abs(abs(g["shares"]) - abs(g["total_said"])) > 0.5:
                add(g, f"The allottees add up to {fmt(abs(g['shares']))} shares; the sheet gives {fmt(abs(g['total_said']))} for the event. The sum of the allottees is printed.")
            if typed and g["unnamed"] and abs(sum(a["shares"] for a in typed) - abs(g["shares"])) > 0.5:
                add(g, f"The allottees typed in add up to {fmt(sum(a['shares'] for a in typed))} shares; the workbook has {fmt(abs(g['shares']))}.")
            if g["cum_differs"]:
                add(g, f"The entries add up to {fmt(g['cum'])} shares in issue; the sheet's running total says {fmt(g['cum_said'])}. The added-up number is printed.")
            if g["kind"] == "split" and g["cum_said"] is not None and g["restated"] and abs(g["restated"] - g["cum"]) > 1:
                add(g, f"By the two face values the split gives {fmt(g['restated'])} shares; the sheet says {fmt(g['cum'])}. The sheet's number is printed.")
            if g["differs"]:
                words = {"face_value": "face value", "issue_price": "price", "consideration": "consideration"}
                add(g, f"The rows of this event differ in {' and '.join(words[k] for k in g['differs'])}; those of the first row are printed. Give the event two different natures if they are two allotments.")
            if g["kind"] in ("allotment", "conversion", "buyback") and g["issue_price"] is None and not self._no_price(g | {"issue_price": 0}) and re.search(r"\bcash\b", g["consideration"], re.I) \
                    and not re.search("other than cash", g["consideration"], re.I):
                add(g, 'It was for cash but has no price; "N.A." is printed.')
            if g["cum"] is not None and g["cum"] < 0:
                add(g, "More shares are taken back than had been allotted up to this date.")
        for cls in ("equity", "preference"):
            for p in self.promoters(cls):
                if p["lowest"] < 0:
                    add(None, f"{p['name']} parts with more {cls} shares than the workbooks show them receiving. An acquisition may be missing, or be under another spelling of the name.")
        seen: dict[tuple, dict] = {}
        double: dict[tuple, int] = {}
        for e in self.events:
            if e["kind"] == "split" or not e["shares"]:
                continue
            k = (e["cls"], e["date"], e["kind"], norm(e["name"] or e["said"]), norm(e.get("from") or ""), norm(e.get("to") or ""), abs(e["shares"]))
            first = seen.setdefault(k, e)
            place, other = (first.get("file"), first.get("sheet")), (e.get("file"), e.get("sheet"))
            if place != other:
                double[(place, other)] = double.get((place, other), 0) + 1
        for (a, b), n in double.items():
            place = lambda p: " / ".join(x for x in p if x)                                       # noqa: E731
            add(None, f"{n} entr{'y is' if n == 1 else 'ies are'} in both {place(a)} and {place(b)}, and counted twice. If one is a copy of the other, stop using it.")
        if self.base < self.issued:
            add(None, f"The pre-Offer capital given ({fmt(self.base)}) is less than the shares in issue ({fmt(self.issued)}).")
        today = date.today().isoformat()
        for e in self.events:
            if e["date"] and e["date"] > today:
                add(None, f"{e.get('sheet') or ''} row {e['row']} is dated {long_date(e['date'])}, which is in the future.")
        return out
