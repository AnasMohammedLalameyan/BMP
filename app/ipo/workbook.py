"""The firm's tracker workbook ("PCS Certificate Tracker"): written in its layout, and read back to update an engagement.

Reading only proposes: each difference is shown, the user ticks what to take, and the same file is then read again and saved."""
from __future__ import annotations

import hashlib
import io
import json
import re
from datetime import date

from ..errors import bad_request, conflict
from ..placement.importer import day as read_day, tables
from .requirements import CERTIFICATES
from .service import NOT_APPLICABLE, PARTIAL, PENDING, RECEIVED, add_item, change_item, count, items_of, ref, today


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()


def status_of(text: str) -> str | None:
    """None for a blank cell; ValueError for one that is not a status."""
    s = _norm(text)
    if not s:
        return None
    if s.startswith("partial") or s.startswith("part received"):
        return PARTIAL
    if s.startswith(("not received", "yet to", "pending", "awaited")) or s == "no":
        return PENDING
    if s.startswith("received") or s in ("yes", "done"):
        return RECEIVED
    if s.startswith("not applicable") or s in ("na", "n a"):
        return NOT_APPLICABLE
    raise ValueError(f'"{text}" is not a status')


def read(name: str, raw: bytes) -> list[dict]:
    """[{certificate, item_no, description, status, date, remarks, problems}] from the first sheet laid out as the tracker."""
    for _, rows in tables(name, raw):
        out, code = [], None
        for n, row in enumerate(rows, 1):
            first = next((i for i, c in enumerate(row) if c.strip()), None)
            if first is None:
                continue
            a, b, status, received, remarks = ([c.strip() for c in row[first:first + 5]] + [""] * 5)[:5]
            if re.fullmatch(r"[A-Z]\.?", a) and len(b) > 6:
                code = a[0]
            elif re.fullmatch(r"\d{1,3}\.?", a) and len(b) > 10 and code:
                item = {"row": n, "certificate": code, "description": b, "status": None, "date": None, "remarks": remarks or None, "problems": []}
                try:
                    item["status"] = status_of(status)
                except ValueError as e:
                    item["problems"].append(str(e))
                if received not in ("", "-", "–", "—"):
                    try:
                        item["date"] = read_day(received)
                    except ValueError as e:
                        item["problems"].append(f'Date received "{received}" {e}')
                out.append(item)
        if out:
            return out
    raise bad_request("No tracker was found in this workbook. It needs the certificates as sections (A., B. …) with numbered documents under them.", {"file": "No tracker found"})


def compare(conn, engagement: dict, found: list[dict]) -> dict:
    """What the workbook would change. An empty cell never clears anything."""
    now, items = today(conn), items_of(conn, engagement)
    known = {(i["certificate"], _norm(i["description"])): i for i in items}
    removed = {(i["certificate"], _norm(i["description"])) for i in items_of(conn, engagement, True)}
    rows, seen, same = [], set(), 0
    for f in found:
        key, problems, changes = (f["certificate"], _norm(f["description"])), list(f["problems"]), []
        if f["certificate"] not in CERTIFICATES:
            rows.append({"key": None, "kind": "left_out", "ref": f["certificate"], "description": f["description"], "changes": [], "back": False, "problems": ["Not one of the five certificates"]})
            continue
        if key in seen:
            rows.append({"key": None, "kind": "left_out", "ref": f["certificate"], "description": f["description"], "changes": [], "back": False, "problems": [f"Listed twice (row {f['row']})"]})
            continue
        seen.add(key)
        item = known.get(key)
        status = f["status"] or (item["status"] if item else PENDING)
        received = f["date"]
        if received and received > now:
            problems.append("The date received is in the future and is not used")
            received = None
        if received and status not in (PARTIAL, RECEIVED):
            problems.append(f"It has a date received but is marked {status.lower()}; the date is not used")
            received = None
        if item is None:
            if key in removed:
                problems.append("This item was removed from the engagement")
            rows.append({"key": f"new:{f['certificate']}:{f['row']}", "kind": "new", "ref": f["certificate"], "description": f["description"], "back": key in removed, "problems": problems,
                         "changes": [{"field": k, "from": None, "to": v} for k, v in (("status", status), ("date_received", received), ("remarks", f["remarks"])) if v]})
            continue
        if status != item["status"]:
            changes.append({"field": "status", "from": item["status"], "to": status})
        if received and received != item["date_received"]:
            changes.append({"field": "date_received", "from": item["date_received"], "to": received})
        if f["remarks"] and f["remarks"] != (item["remarks"] or ""):
            changes.append({"field": "remarks", "from": item["remarks"], "to": f["remarks"]})
        rank = {PENDING: 0, PARTIAL: 1, RECEIVED: 2}
        back = status != item["status"] and item["status"] != PENDING and (status == NOT_APPLICABLE or rank[status] < rank.get(item["status"], 3))
        if changes or problems:
            rows.append({"key": f"item:{item['id']}" if changes else None, "kind": "change" if changes else "left_out", "ref": ref(item), "description": item["description"],
                         "changes": changes, "back": back, "problems": problems})
        else:
            same += 1
    missing = [ref(i) for i in items if (i["certificate"], _norm(i["description"])) not in seen]
    token = hashlib.sha256(json.dumps(rows, default=str, sort_keys=True).encode()).hexdigest()[:32]
    return {"rows": rows, "same": same, "missing": missing, "token": token}


def apply(conn, engine, ctx, engagement: dict, plan: dict, keys, token: str) -> dict:
    if token != plan["token"]:
        raise conflict("The engagement has changed since this file was read. Read the file again.", "stale")
    by_key = {r["key"]: r for r in plan["rows"] if r["key"]}
    if not isinstance(keys, list) or not keys or any(not isinstance(k, str) or k not in by_key for k in keys):
        raise bad_request("Tick what to take from the workbook.", {"keys": "Nothing chosen"})
    done = {"changed": 0, "added": 0}
    for k in dict.fromkeys(keys):
        r = by_key[k]
        values = {c["field"]: c["to"].isoformat() if isinstance(c["to"], date) else c["to"] for c in r["changes"]}
        if r["kind"] == "new":
            add_item(conn, engine, ctx, engagement, {"certificate": r["ref"], "description": r["description"]}, values)
            done["added"] += 1
        else:
            change_item(conn, engine, ctx, engagement, engine.get(conn, "ipo_requirement", ctx, k.split(":")[1]), values, imported=True)
            done["changed"] += 1
    return done


# ---- the workbook as a file ------------------------------------------------------------------------------------
def write(conn, engagement: dict, company: dict) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    wb = Workbook()
    ws = wb.active
    ws.title = "PCS Certificate Tracker"
    for col, width in zip("ABCDEF", (2, 8, 82, 20, 15, 40)):
        ws.column_dimensions[col].width = width
    items, n = items_of(conn, engagement), 0
    dmy = lambda d: d.strftime("%d/%m/%Y") if d else "-"                                                    # noqa: E731

    def line(*cells, bold=False, fill=None):
        nonlocal n
        n += 1
        for c, v in enumerate(cells, 2):
            cell = ws.cell(n, c)
            cell.value = v
            if isinstance(v, str):
                cell.data_type = "s"                                                                       # never a formula, whatever it starts with
            if isinstance(v, date):
                cell.number_format = "DD/MM/YYYY"
            cell.alignment = Alignment(wrap_text=c in (3, 6), vertical="top", horizontal="left")
            if bold:
                cell.font = Font(bold=True)
            if fill:
                cell.fill = PatternFill("solid", fgColor=fill)
    line("Document Requisition Tracker – PCS Certificates (IPO)", bold=True)
    line(f"{company['name']}  ({company['cin']})", bold=True)
    line(f"Requisition issued: {dmy(engagement['requested_on'])}   |   Position as on: {dmy(today(conn))}")
    for r in range(1, 4):
        ws.cell(r, 2).alignment = Alignment(wrap_text=False)
    line()
    line("S. No.", "Document / Information Requested", "Status", "Date Received", "Remarks / Client Comments", bold=True, fill="D9E2F3")
    ws.freeze_panes = "A6"
    for code, (title, _) in CERTIFICATES.items():
        line(f"{code}.", title, None, None, None, bold=True, fill="F2F2F2")
        for i in (x for x in items if x["certificate"] == code):
            line(str(i["item_no"]), i["description"], i["status"], i["date_received"], i["remarks"])
    c = count(items)
    line()
    line("Summary", bold=True)
    for label, k in (("Received", "received"), ("Partially Received", "partial"), ("Pending", "pending"), ("Not Applicable", "not_applicable"), ("Total Items", "total")):
        line(label, c[k])
    line()
    line("Legend:", bold=True)
    line("Received – document/information provided in full | Partially Received – some but not all documents/information provided | Pending – yet to be provided | "
         "Not Applicable – does not apply to the Company")
    ws.cell(n, 2).alignment = Alignment(wrap_text=False)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
