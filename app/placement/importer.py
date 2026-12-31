"""Reading a list of allottees from Excel, CSV or a Word table: find the table, match its columns, check every row.

Ported from the client's "Import Allottees" (pickGrid, autoMapColumns, dataRowsOf). Deliberate differences:
  * a value that cannot be read is reported with its row number; the client took the first digits it found ("10 lakh" became 10);
  * a row without a name is reported, not dropped silently;
  * a person already on the list is not added a second time;
  * a comma inside quotes in a CSV file does not split the cell.
Nothing here touches the database except save()."""
from __future__ import annotations

import io
import re
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from ..doc_formats import _cell, _decode
from ..errors import ApiError, bad_request
from .compliance import PAN_PATTERN

TYPES = (".xlsx", ".csv", ".docx")
MAX_ROWS, MAX_COLS = 5000, 60


@dataclass(frozen=True)
class Field:
    label: str
    pattern: str
    kind: str = "text"            # text, join (several columns make one value), count, money, date, yes; same: only compared with the issue


FIELDS: dict[str, Field] = {      # in this order: the first that fits a heading takes it, as in the client's app
    "folio_no": Field("Folio / DP ID and client ID", r"folio|dp[\s.\-]?id|client id|demat", "join"),
    "name": Field("Name of allottee", r"share\s*holder\s*name|name of (the )?(allottee|investor|subscriber|shareholder|member)|allottee name|investor name|subscriber name|^name\b|holder name"),
    "father_or_spouse_name": Field("Father's / spouse's name", r"father|husband|spouse|mother|nominee"),
    "occupation": Field("Occupation", r"occupation"),
    "is_non_resident": Field("Non-resident (yes / no)", r"non[\s-]?resident|\bnri\b", "yes"),
    "nationality": Field("Nationality", r"nationality"),
    "pan": Field("PAN / passport / CIN", r"\bpan\b|passport|\bcin\b|other registration"),
    "address": Field("Address", r"(?<!bank\s)(?<!bank_)(address|pincode|pin\s?code)|^city|^town|^state$", "join"),
    "phone": Field("Mobile", r"phone|mobile|contact no"),
    "email": Field("E-mail", r"e-?mail"),
    "category": Field("Status / category", r"\bstatus\b|category|\bnature"),
    "received_on": Field("Received on", r"(received|payment|receipt) (on|date)|date of (receipt|payment)", "date"),
    "distinctive_from": Field("Distinctive no. from", r"distinctive.*from|from no", "count"),
    "distinctive_to": Field("Distinctive no. to", r"distinctive.*to\b|to no", "count"),
    "face_value": Field("Face value (compared only)", r"nominal|face value", "same"),
    "premium": Field("Premium per security (compared only)", r"premium\s*(value|per|of)|^premium", "same"),
    "number_of_securities": Field("Number of securities", r"no\.?\s*of\s*(equity |preference )?(shares|securities|ccps|cssp|warrants|debentures)|number of\s+(equity |preference )?(securit|share)|securit\w*\s+allot(t)?ed|shares?\s+allotted|\bshares\b|quantity|qty", "count"),
    "amount_received": Field("Amount received (₹)", r"amount\s*(paid|received)|(paid|received) amount", "money"),
    "amount_payable": Field("Amount payable (₹)", r"to be paid|payable|^amount|total amount|subscription (price|amount)|total value|investment", "money"),
}
_IGNORE = re.compile(r"made in cash|other than cash|payable in cash|cash\s*/\s*consideration|date of allotment|%|percent|sl\.?\s*no|^s\.?\s*no", re.I)


# ---- the file -> tables ----------------------------------------------------------------------------
def tables(name: str, raw: bytes) -> list[tuple[str, list[list[str]]]]:
    """(title, rows) for each sheet or table. Row n of the list is row n of the sheet, so messages can name it."""
    low = name.lower()
    if low.endswith(".csv"):
        return [("", _csv(raw))]
    try:
        out = _xlsx(raw) if low.endswith(".xlsx") else _docx(raw)
    except ApiError:
        raise
    except Exception:                                                                  # noqa: BLE001  damaged or password-protected
        raise bad_request("This file could not be read (is it password-protected or damaged?).", {"file": "Could not be read"})
    return out


def _too_long():
    return bad_request(f"This list has more than {MAX_ROWS} rows. Split it into smaller files.", {"file": "Too many rows"})


def _csv(raw: bytes) -> list[list[str]]:
    import csv
    text = _decode(raw)
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    dialect.doublequote = True
    try:
        rows = [[_cell(c) for c in r[:MAX_COLS]] for r in csv.reader(io.StringIO(text, newline=""), dialect)]
    except csv.Error:
        raise bad_request("This CSV file could not be read.", {"file": "Could not be read"})
    if len(rows) > MAX_ROWS + 40:
        raise _too_long()
    return rows


def _xlsx(raw: bytes) -> list[tuple[str, list[list[str]]]]:
    from openpyxl import load_workbook
    wb, out = load_workbook(io.BytesIO(raw), read_only=True, data_only=True), []
    try:
        for ws in wb.worksheets:
            if ws.sheet_state != "visible":
                continue
            rows, last = [], 0
            for n, row in enumerate(ws.iter_rows(values_only=True, max_col=MAX_COLS), 1):
                rows.append([_cell(v) for v in row])
                if any(rows[-1]):
                    last = n
                if last > MAX_ROWS + 40:
                    raise _too_long()
                if n - last > 1000:                                                    # formatted but empty rows to the end of the sheet
                    break
            rows = rows[:last]
            wide = max((i for r in rows for i, c in enumerate(r, 1) if c), default=0)
            out.append((ws.title, [r[:wide] for r in rows]))
    finally:
        wb.close()
    return out


def _docx(raw: bytes) -> list[tuple[str, list[list[str]]]]:
    from docx import Document
    from docx.oxml.ns import qn
    out = []
    for n, t in enumerate(Document(io.BytesIO(raw)).tables, 1):
        if len(t._tbl.tr_lst) > MAX_ROWS + 40:
            raise _too_long()
        out.append((f"Table {n}", [[" ".join("".join(x.text or "" for x in tc.iter(qn("w:t"))).split()) for tc in tr.tc_lst] for tr in t._tbl.tr_lst]))
    return out


# ---- which table, which columns ----------------------------------------------------------------------
def field_of(heading: str) -> str:
    h = " ".join(str(heading).replace("_", " ").split())
    if not h or _IGNORE.search(h):
        return ""
    return next((k for k, f in FIELDS.items() if re.search(f.pattern, h, re.I)), "")


def match_columns(headings: list[str]) -> list[str]:
    used, out = set(), []
    for h in headings:
        k = field_of(h)
        if k and k in used and FIELDS[k].kind != "join":
            k = ""                                                                     # the first column that fits is the one
        used.add(k)
        out.append(k)
    return out


def find(all_tables: list) -> dict | None:
    """The table whose heading row fits best: {table, header, columns}."""
    best = None
    for t, (_, rows) in enumerate(all_tables):
        scores = [(sum(bool(field_of(c)) for c in r), -i) for i, r in enumerate(rows[:40])]
        if not scores:
            continue
        score, neg = max(scores)
        key = (score, len(rows) + neg)
        if score >= 2 and (best is None or key > best[0]):
            best = (key, {"table": t, "header": -neg, "columns": match_columns(rows[-neg])})
    return best[1] if best else None


# ---- values ------------------------------------------------------------------------------------------
_NUMBER = re.compile(r"(?:rs\.?|inr|₹)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:/-)?$", re.I)


def number(text: str) -> Decimal:
    m = _NUMBER.match(text.strip())
    if not m:
        raise ValueError("is not a number")
    n = Decimal(m[1].replace(",", ""))
    if n >= 10 ** 15:
        raise ValueError("is too large")
    return n


def day(text: str) -> date:
    s = text.strip()
    try:
        if re.fullmatch(r"\d{5}", s):                                                  # Excel's own day number
            return date(1899, 12, 30) + timedelta(days=int(s))
        if m := re.match(r"(\d{4})-(\d{2})-(\d{2})", s):
            return date(int(m[1]), int(m[2]), int(m[3]))
        if m := re.fullmatch(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})", s):              # day first, as in India
            return date(int(m[3]), int(m[2]), int(m[1]))
        if m := re.fullmatch(r"(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([A-Za-z]{3})[a-z]*[,\s\-]+(\d{4})", s):
            return date(int(m[3]), ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].index(m[2].lower()) + 1, int(m[1]))
    except ValueError:
        pass
    raise ValueError("is not a date (use dd/mm/yyyy)")


def _value(kind: str, text: str):
    if kind == "count":
        n = number(text)
        if n != int(n):
            raise ValueError("is not a whole number")
        return int(n)
    if kind == "money":
        return number(text).quantize(Decimal("0.01"))
    if kind == "same":
        return number(text)
    if kind == "date":
        return day(text)
    if kind == "yes":
        low = text.strip().lower()
        if low in ("yes", "y", "true", "1", "nri", "non-resident", "non resident"):
            return True
        if low in ("no", "n", "false", "0", "resident"):
            return False
        raise ValueError("should be yes or no")
    return text.strip()


def _is_total(row: list[str]) -> bool:
    first = next((c for c in row if c.strip()), "")
    return bool(re.match(r"(grand\s+)?total\b|table\s*-?\s*[a-z]\b|not applicable", first.strip(), re.I))


def rows_of(grid: list[list[str]], header: int, columns: list[str], issue: dict, today: date) -> list[dict]:
    """[{row: its number in the file, values, problems, notes}], down to the total."""
    out = []
    for n, cells in enumerate(grid[header + 1:], header + 2):
        if not any(c.strip() for c in cells):
            continue
        if _is_total(cells):
            break
        bag: dict[str, list[str]] = {}
        for key, cell in zip(columns, cells):
            if key and cell.strip() and cell.strip() not in ("-", "–", "NA", "N.A.", "NIL"):
                bag.setdefault(key, []).append(cell.strip())
        values, problems, notes = {}, [], []
        for key, found in bag.items():
            f = FIELDS[key]
            try:
                values[key] = (" / " if key == "folio_no" else ", ").join(dict.fromkeys(found)) if f.kind == "join" else _value(f.kind, found[0])
            except ValueError as e:
                problems.append(f"{f.label}: “{found[0][:40]}” {e}")
        if not values.get("name"):
            problems.append("No name")
        if values.get("pan"):
            values["pan"] = re.sub(r"\s+", "", values["pan"]).upper()
            if not re.match(PAN_PATTERN, values["pan"]):
                notes.append("Not in the form of a PAN")
        lo, hi, count = values.get("distinctive_from"), values.get("distinctive_to"), values.get("number_of_securities")
        if lo and hi and hi < lo:
            problems.append("Distinctive numbers run backwards")
        elif lo and hi and count is not None and hi - lo + 1 != count:
            notes.append(f"Distinctive numbers cover {hi - lo + 1}, not {count}")
        if values.get("received_on") and values["received_on"] > today:
            problems.append("Received on is in the future")
        for key in ("face_value", "premium"):
            given = values.pop(key, None)
            if given is not None and issue.get(key) is not None and given != issue[key]:
                notes.append(f"{'Face value' if key == 'face_value' else 'Premium'} differs from the issue; the issue's is used")
        out.append({"row": n, "values": values, "problems": problems, "notes": notes})
    return out


def _same_name(s) -> str:
    return " ".join(str(s or "").lower().split())


def compare(rows: list[dict], listed: list[dict]) -> None:
    """Marks each row that is already on the list with `match` (the allottee's id), by PAN, or by name when a PAN is missing."""
    by_pan, by_name, seen = {}, {}, {}
    for a in listed:
        if a["pan"]:
            by_pan.setdefault(a["pan"].strip().upper(), a)
        by_name.setdefault(_same_name(a["name"]), []).append(a)
    for r in rows:
        pan, name = r["values"].get("pan"), _same_name(r["values"].get("name"))
        same = by_pan.get(pan) if pan else None
        if same is None and name:
            named = [a for a in by_name.get(name, []) if not (pan and a["pan"])]
            same = named[0] if len(named) == 1 else None
        r["match"] = same["id"] if same else None
        key = pan or name
        if key and key in seen:
            r["notes"].append(f"Same person as row {seen[key]}")
        elif key:
            seen[key] = r["row"]


COLUMNS = [k for k, f in FIELDS.items() if f.kind != "same"]


def save(conn, row: dict, rows: list[dict], mode: str) -> dict:
    """mode: add (only people not on the list), update (those too), replace (and remove the people the file does not have)."""
    base = {"placement_id": row["id"], "company_id": row["company_id"]}
    new = [r for r in rows if not r["match"]]
    out = {"added": len(new), "updated": 0, "removed": 0, "skipped": len(rows) - len(new)}
    if mode == "replace":
        kept = [r["match"] for r in rows if r["match"]]
        out["removed"] = conn.execute("UPDATE core.placement_allottee SET is_archived = true WHERE placement_id = %s AND NOT is_archived AND id <> ALL(%s::bigint[])",
                                      (row["id"], kept)).rowcount
    if mode in ("update", "replace"):
        done = set()
        for r in rows:
            if r["match"] and r["match"] not in done and r["values"]:
                done.add(r["match"])
                sets = ", ".join(f"{k} = %({k})s" for k in COLUMNS if k in r["values"])    # a blank cell leaves what is recorded
                conn.execute(f"UPDATE core.placement_allottee SET {sets} WHERE id = %(id)s", {**r["values"], "id": r["match"]})
        out.update(updated=len(done), skipped=len(rows) - len(new) - len(done))
    names = ["placement_id", "company_id", *COLUMNS]
    with conn.cursor() as cur:
        cur.executemany(f"INSERT INTO core.placement_allottee ({', '.join(names)}) VALUES ({', '.join(f'%({k})s' for k in names)})",
                        [{**dict.fromkeys(COLUMNS), **{"is_non_resident": False}, **r["values"], **base} for r in new])
    return out


# ---- the list as a file --------------------------------------------------------------------------------
def workbook(rows: list[dict]) -> bytes:
    """The list in the columns the import reads; with nobody listed, an empty form to fill in."""
    from openpyxl import Workbook
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter
    heads = {"name": "Name of allottee", "father_or_spouse_name": "Father's / spouse's name", "pan": "PAN / passport / CIN", "address": "Address",
             "phone": "Mobile", "email": "E-mail", "occupation": "Occupation", "nationality": "Nationality", "category": "Status / category",
             "is_non_resident": "Non-resident (yes / no)", "folio_no": "Folio / DP ID and client ID", "number_of_securities": "Number of securities",
             "amount_payable": "Amount payable", "amount_received": "Amount received", "received_on": "Received on",
             "distinctive_from": "Distinctive no. from", "distinctive_to": "Distinctive no. to"}
    wb = Workbook()
    ws = wb.active
    ws.title = "Allottees"
    for c, label in enumerate(heads.values(), 1):
        ws.cell(1, c, label).font = Font(bold=True)
        ws.column_dimensions[get_column_letter(c)].width = max(14, min(len(label) + 4, 34))
    ws.freeze_panes = "B2"
    for r, a in enumerate(rows, 2):
        for c, k in enumerate(heads, 1):
            v = a[k]
            if k == "is_non_resident":
                v = "Yes" if v else "No"
            cell = ws.cell(r, c)
            cell.value = v
            if isinstance(v, str):
                cell.data_type = "s"                                                   # never a formula, whatever it starts with
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
