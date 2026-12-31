"""Putting figures from a file into a return: read, shown for review, and applied only where the user ticked them.

Reading keeps nothing. Applying reads the file again, so what is saved comes from the file and not from the page; the page sends the values it
showed, and a difference is refused. The file, the lines chosen and the cell behind every figure are then kept in core.fla_import."""
from __future__ import annotations

import re
from decimal import Decimal
from pathlib import Path

from psycopg.types.json import Jsonb

from ..access import UserCtx
from ..drafting import render
from ..errors import ApiError, bad_request, conflict
from . import form, returnfile, service, statements
from .records import norm
from .statements import COSTS, COUNTS, UNITS, Statements

TYPE = "FLA_SOURCE"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
KINDS = ("financials", "overseas", "fla_file")
COLS = (("amtPrev", "prev"), ("amtCur", "cur"))

INPUTS = {"1.1a": "Equity share capital", "shares": "Number of equity shares", "1.1b": "Participating preference shares", "1.2": "Non-participating preference shares", "4.1": "Reserves and surplus / other equity",
          "4.2": "Profit and loss account balance", "3.1": "Profit before tax", "3.2": "Profit after tax", "3.3": "Dividend", "3.4": "Tax on dividend", "revenue": "Revenue from operations", "exports": "Exports",
          "expenses": "Total expenses", "depreciation": "Depreciation and amortisation", "additions": "Additions to fixed assets", "imports": "Imports", "6.1": "Number of employees",
          "payable": "Payable to the direct investor", "receivable": "Receivable from the direct investor"}
# item of the return -> what it is made of; the first has to be there, the others count as nil when they are not chosen
FINANCIALS = [
    ("Balance sheet", [("1.1a", [("+", "1.1a")]), ("1.1a#", [("+", "shares")]), ("1.1b", [("+", "1.1b")]), ("1.2", [("+", "1.2")]), ("4.1", [("+", "4.1")]), ("4.2", [("+", "4.2")])]),
    ("Profit and loss account", [("3.1", [("+", "3.1")]), ("3.2", [("+", "3.2")]), ("3.3", [("+", "3.3")]), ("3.4", [("+", "3.4")])]),
    ("Sales and purchases", [("5.1", [("+", "revenue"), ("-", "exports")]), ("5.2", [("+", "exports")]),
                             ("5.4", [("+", "expenses"), ("-", "depreciation"), ("+", "additions"), ("-", "imports")]), ("5.5", [("+", "imports")])]),
    ("Employees", [("6.1", [("+", "6.1")])]),
    ("Balances with the direct investor", [("cap.2.1", [("+", "payable")]), ("cap.2.2", [("+", "receivable")])])]
OVERSEAS = [("Its accounts", [("acc.3.2", [("+", "1.1a")]), ("acc.3.4", [("+", "4.1")]), ("acc.3.4.1", [("+", "4.2")]), ("acc.3.7", [("+", "revenue")]), ("acc.3.7.1", [("+", "exports")]),
                              ("acc.3.8", [("+", "expenses")]), ("acc.3.8.1", [("+", "imports")]), ("acc.3.9", [("+", "6.1")])])]


def _cell(item: str, col: str) -> str:
    return f"1.1a.{col.replace('amt', 'sh')}" if item == "1.1a#" else f"{item}.{col}"


def _label(item: str, overseas: bool) -> str:
    if item == "1.1a#":
        return "1.1(a) Number of equity shares"
    if item == "1.1a":
        return "1.1(a) Ordinary / equity shares"
    if item == "1.1b":
        return "1.1(b) Participating preference shares"
    cells = form.PARTY_CELLS["odi_10" if overseas else "fdi_10"] if "." in item and item[0] in "ac" else form.RETURN_CELLS
    return cells[f"{item}.amtCur"]["label"]


def _rows(overseas: bool) -> list[tuple[str, str, list]]:
    return [(group, item, parts) for group, items in (OVERSEAS if overseas else FINANCIALS) for item, parts in items]


def _is_count(parts: list) -> bool:
    return parts[0][1] in COUNTS


def figures_of(st: Statements, picks: dict[str, list[str]], units: dict[str, str]) -> dict[str, str]:
    """{cell: value} for every item with a line behind it: lakh to four places, overseas accounts in full, counts whole."""
    out = {}
    for _, item, parts in _rows(st.overseas):
        for col, side in COLS:
            values = [(sign, st.value(i, picks.get(i, []), side, units)) for sign, i in parts]
            if values[0][1] is None:
                continue
            total = sum((v if sign == "+" else -v for sign, v in values if v is not None), Decimal(0))
            out[_cell(item, col)] = form.plain(total.to_integral_value() if _is_count(parts) else round(total, 2) if st.overseas else round(total / 100000, 4))
    return out


# ---- reading for review ------------------------------------------------------------------------------------------------
def remembered(conn, row: dict, kind: str, party: dict | None) -> dict:
    """The lines and units chosen the last time for this company (or this overseas company)."""
    last = conn.execute("""SELECT i.picks FROM core.fla_import i LEFT JOIN core.fla_party p ON p.id = i.party_id
                           WHERE i.company_id = %s AND i.kind = %s AND NOT i.is_archived AND (%s::text IS NULL OR lower(p.name) = lower(%s)) ORDER BY i.id DESC LIMIT 1""",
                        (row["company_id"], kind, party and party["name"], party and party["name"])).fetchone()
    return last["picks"] if last else {}


def _statements(conn, row: dict, kind: str, party: dict | None, raw: bytes) -> Statements:
    st = Statements(raw, row["year_end"], kind == "overseas", remembered(conn, row, kind, party))
    if not st.lines:
        raise bad_request("No balance sheet or profit and loss account was found in this file. Name the sheets “Balance Sheet” and “Profit and Loss”, with the years as column headings." if not st.kinds
                          else " ".join(st.notes) or "No figures could be read from this file.", {"file": "Nothing found"})
    return st


def party_for(conn, row: dict, kind: str, party_id: int | None, lock: bool = True) -> dict | None:
    if kind not in KINDS:
        raise bad_request("Choose what the file is.", {"kind": "Not valid"})
    if kind != "overseas":
        return None
    party = None
    if party_id:
        party = service.party_of(conn, row, party_id) if lock else next((p for p in service.parties_of(conn, row["id"]) if p["id"] == party_id), None)
    if party is None or party["kind"] != "odi_10":
        raise bad_request("Choose the overseas company these accounts belong to.", {"party_id": "Required"})
    return party


def recognise(conn, row: dict, raw: bytes) -> tuple[str, int | None]:
    """What an uploaded workbook is: (kind, the overseas company it belongs to). An FLA return by its sections; accounts by the company named at the
    top of the sheets, else by their currency."""
    book = statements.open_book(raw)
    if returnfile.sections(book):
        return "fla_file", None
    if not statements.classify(book):
        raise bad_request("This file was not recognised. Upload an FLA return (sheets “Section 1” to “Section 4”) or accounts (sheets “Balance Sheet” and “Profit and Loss”).", {"file": "Not recognised"})
    top = f" {norm(' '.join(statements._flat(rows, 5) for rows in book.values()))} "
    abroad = [p for p in service.parties_of(conn, row["id"]) if p["kind"] == "odi_10"]
    named = [p for p in abroad if p["name"] and f" {norm(p['name'])} " in top]
    own = conn.execute("SELECT name FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()["name"]
    if len(named) == 1:
        return "overseas", named[0]["id"]
    money, rupees = statements.currency(book, list(book)), any(re.search(r"₹|\binr\b|\brupees?\b|\brs\.?(?=[\s\d)])", statements._flat(rows, 10)) for rows in book.values())
    if not named and (f" {norm(own)} " in top or rupees or not money):
        return "financials", None
    if not abroad:
        raise bad_request(f"These look like the accounts of an overseas company, in {money}, and the return has no overseas company yet. Upload last year's FLA return first, which adds it, or add it under 4. Foreign assets.", {"file": "No overseas company"})
    raise bad_request(f"These look like the accounts of an overseas company, but they do not name one that is in this return ({', '.join(p['name'] or p['country'] for p in abroad[:5])}). Open that company under 4. Foreign assets and upload them there.", {"file": "Which company?"})


def read(conn, row: dict, kind: str, party: dict | None, name: str, raw: bytes) -> dict:
    if kind == "fla_file":
        return _return_file(conn, row, name, raw)
    st, parties = _statements(conn, row, kind, party, raw), service.parties_of(conn, row["id"])
    over = kind == "overseas"
    investors = [] if over else [p for p in parties if p["kind"] == "fdi_10"]
    used = {i for _, _, parts in _rows(over) for _, i in parts}
    groups = [{"title": g, "rows": [{"id": item, "label": _label(item, over), "cells": [_cell(item, c) for c, _ in COLS], "parts": parts, "count": _is_count(parts),
                                     "signed": bool((form.PARTY_CELLS["odi_10" if over else "fdi_10"] | form.RETURN_CELLS)[_cell(item, "amtCur")].get("signed"))} for item, parts in items]}
              for g, items in (OVERSEAS if over else FINANCIALS) if g != "Balances with the direct investor" or investors]
    shown = [t for t in st.order if st.usable(t)]
    keep = {i for ids in st.picks.values() for i in ids}
    lines = [x for n, x in enumerate(st.lines.values()) if x["id"] in keep or n < statements.MAX_LINES]
    out = {"kind": kind, "filename": name, "sheets": [{"name": t, "kind": statements.KINDS[st.kinds[t]], "unit": st.units[t], "heads": _heads(st, t)} for t in shown],
           "units": [[k, label, str(worth)] for k, (label, worth) in UNITS.items()], "lines": [{**x, "loss": statements.is_loss(x)} for x in lines],
           "inputs": {i: {"label": INPUTS[i] if not (over and i == "4.1") else "Reserves and surplus / retained earnings", "lines": st.picks.get(i, []), "unsure": i in st.unsure, "cost": i in COSTS, "count": i in COUNTS} for i in used},
           "groups": groups, "values": figures_of(st, st.picks, st.units), "now": dict(party["figures"]) if over else dict(row["figures"]), "notes": list(st.notes),
           "investors": [{"id": p["id"], "name": p["name"], "figures": p["figures"]} for p in investors], "people": []}
    if over:
        found = statements.currency(st.book, shown)
        out["currency"] = {"found": found if found and found != party["figures"].get("currency") else None, "now": party["figures"].get("currency")}
    else:
        out["people"] = [{**p, "pct_cur": _pct(p["pct_cur"]), "pct_prev": _pct(p["pct_prev"]), "known": any(norm(p["name"]) == norm(x["name"]) for x in parties)}
                         for p in st.people if max(p["pct_cur"] or 0, p["pct_prev"] or 0) >= 10]
        small = [p["name"] for p in st.people if 0 < max(p["pct_cur"] or 0, p["pct_prev"] or 0) < 10]
        if small:
            out["notes"].append(f"Holders below 10% who seem to be abroad: {', '.join(small[:5])}. Add their countries in Section 3.")
        if "exports" not in st.picks and "revenue" in st.picks and investors:
            out["notes"].append("No exports were found, so all sales are shown as domestic. If sales are billed to the overseas group, choose that line under Exports.")
    return out


def _pct(v) -> str | None:
    return None if v is None else form.plain(Decimal(v))


def _heads(st: Statements, t: str) -> str:
    c = st.cols[t]
    if c["years"]:
        return " and ".join(c["heads"][y] for y in (st.year - 1, st.year) if y in c["years"])
    return "one column, no date" if c["single"] is not None else "no dates found"


def _return_file(conn, row: dict, name: str, raw: bytes) -> dict:
    got, parties = returnfile.read(raw, row["year_end"]), service.parties_of(conn, row["id"])
    labels = {f["id"]: f["label"] for f in form.PARTICULARS}
    out = {"kind": "fla_file", "filename": name, "year": form.year_text(got["year"]) if got["year"] else None, "notes": got["notes"], "groups": []}
    out["particulars"] = [{"id": k, "label": labels[k], "value": v, "from": w, "now": row["particulars"].get(k)} for k, (v, w) in got["particulars"].items()]
    out["figures"] = [{"cell": k, "label": service.cell_label(k), "value": v, "from": w, "now": row["figures"].get(k), "count": bool(form.RETURN_CELLS.get(k, {}).get("whole")) or k == "piCountries"} for k, (v, w) in got["cells"].items()]
    other = [labels[k] for k in ("cin", "pan") if k in got["particulars"] and row["particulars"].get(k) and norm(got["particulars"][k][0]) != norm(row["particulars"][k])]
    if other:
        out["notes"] = [f"This may be another company's return: its {' and '.join(other)} {'are' if len(other) > 1 else 'is'} not the same as here.", *got["notes"]]
    out["parties"] = []
    for n, p in enumerate(got["parties"]):
        same = _same(parties, p)
        out["parties"].append({"n": n, "kind": form.PARTIES[p["kind"]]["title"].split(". ", 1)[1], "name": p["name"] or p["country"], "country": p["country"], "pct_prev": _pct(p["pct_prev"]), "pct_cur": _pct(p["pct_cur"]),
                               "amounts": len([k for k in p["figures"] if k != "currency"]), "known": bool(same), "new": len(_blanks(same, p)) if same else None})
    if not (out["particulars"] or out["figures"] or out["parties"]):
        raise bad_request(" ".join(["Nothing in this file can be used for this return.", *got["notes"]]), {"file": "Nothing found"})
    return out


def _same(parties: list[dict], p: dict) -> dict | None:
    key = "country" if form.PARTIES[p["kind"]]["by_country"] else "name"
    return next((x for x in parties if x["kind"] == p["kind"] and norm(x[key]) == norm(p[key])), None)


def _blanks(have: dict, p: dict) -> dict:
    """What the file adds to a party that is already in the return: only where nothing is entered."""
    return {k: v for k, v in {**{k: (p[k], p["where"]) for k in ("country", "pct_prev", "pct_cur") if p[k] is not None and have[k] is None}, **{k: v for k, v in p["figures"].items() if k not in have["figures"]}}.items()}


# ---- applying ---------------------------------------------------------------------------------------------------------------
def _list(given: dict, key: str, kind) -> list:
    v = given.get(key, [])
    if not isinstance(v, list) or any(type(x) is not kind for x in v):
        raise bad_request("The choices could not be read. Read the file again.", {key: "Not valid"})
    return v


def apply(conn, engine, ctx: UserCtx, storage: Path, row: dict, kind: str, party: dict | None, name: str, raw: bytes, given: dict) -> int:
    """given: {updated_at, party_updated_at?, ...} and for statements {picks, units, cells: {cell: value shown}, investor_id?, people: [names], currency?}, for an FLA file
    {particulars: [ids], figures: [cells], parties: [n]}. Answers with how many figures were put in."""
    if not isinstance(given, dict):
        raise bad_request("The choices could not be read. Read the file again.")
    service._version(given, row)
    if party:
        service._version({"updated_at": given.get("party_updated_at")}, party)
    picks, applied = {}, {}
    if kind == "fla_file":
        count = _apply_return_file(conn, row, raw, given, applied)
    else:
        count, picks = _apply_statements(conn, row, kind, party, raw, given, applied)
    if not count:
        raise bad_request("Nothing is ticked.")
    doc = render.save_company_document(conn, engine, ctx, storage, row["company_id"], name, raw, TYPE, XLSX)
    conn.execute("INSERT INTO core.fla_import (return_id, company_id, party_id, kind, document_id, filename, picks, applied, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
                 (row["id"], row["company_id"], party["id"] if party else None, kind, doc["id"], name, Jsonb(picks), Jsonb(applied), ctx.id))
    return count


def _apply_statements(conn, row: dict, kind: str, party: dict | None, raw: bytes, given: dict, applied: dict) -> tuple[int, dict]:
    st, over = _statements(conn, row, kind, party, raw), kind == "overseas"
    picks, units, cells = given.get("picks", {}), given.get("units", {}), given.get("cells", {})
    if not all(isinstance(x, dict) for x in (picks, units, cells)) or any(i not in INPUTS or not isinstance(ids, list) or any(not isinstance(x, str) or x not in st.lines for x in ids) for i, ids in picks.items()) \
            or any(t not in st.units or not isinstance(u, str) or u not in UNITS for t, u in units.items()):
        raise bad_request("The choices do not match this file. Read it again.")
    units = {**st.units, **units}
    values, owners = figures_of(st, picks, units), {_cell(item, c): (item, parts, side) for _, item, parts in _rows(over) for c, side in COLS}
    investor = None
    if any(c.startswith("cap.") for c in cells):
        investor = service.party_of(conn, row, given["investor_id"]) if type(given.get("investor_id")) is int else None
        if investor is None or investor["kind"] != "fdi_10":
            raise bad_request("Choose the direct investor these balances are with.", {"investor_id": "Required"})
    own, theirs = {}, {}
    for cell, shown in cells.items():
        if cell not in values:
            raise bad_request("The choices do not match this file. Read it again.", {cell: "No figure"})
        try:
            if abs(Decimal(str(shown)) - Decimal(values[cell])) > Decimal("0.02" if over else "0.0002"):
                raise ApiError(409, "changed", "The figures shown are not the ones in the file any more. Read the file again.")
        except ArithmeticError:
            raise bad_request("The choices do not match this file. Read it again.", {cell: "Not a number"})
        item, parts, side = owners[cell]
        source = {"value": values[cell], "from": _source(st, picks, parts, side)}
        if over or cell.startswith("cap."):
            theirs[cell] = values[cell]
            applied[f"p{(party or investor)['id']}:{cell}"] = source
        else:
            own[cell] = values[cell]
            applied[cell] = source
    if own:
        new = service.merged(row, {"figures": own})
        conn.execute("UPDATE core.fla_return SET figures = %s WHERE id = %s", (Jsonb(new["figures"]), row["id"]))
    code = given.get("currency")
    if over and code:
        theirs["currency"] = code
    if theirs:
        who = party or investor
        v = service.party_values(who["kind"], {"figures": theirs}, who)
        conn.execute("UPDATE core.fla_party SET figures = %s WHERE id = %s", (Jsonb(v["figures"]), who["id"]))
    added, parties = 0, service.parties_of(conn, row["id"])
    for name in _list(given, "people", str) if not over else ():
        p = next((p for p in st.people if p["name"] == name), None)
        if p is None:
            raise bad_request("The choices do not match this file. Read it again.", {"people": name})
        if any(norm(x["name"]) == norm(name) for x in parties):
            raise conflict(f"{name} is already in the return.", "duplicate")
        v = service.party_values("fdi_10", {k: _pct(p[k]) if k.startswith("pct") else p[k] for k in ("name", "country", "pct_prev", "pct_cur")})
        new_id = service._add_party(conn, row, v)
        applied[f"p{new_id}:pct"] = {"value": _pct(p["pct_cur"] if p["pct_cur"] is not None else p["pct_prev"]), "from": f"{p['sheet']} {p['cell']}"}
        added += 1
    chosen = {i for c in cells for _, i in owners[c][1]}
    lines = {i: [[st.lines[x]["sheet"], st.lines[x]["label"]] for x in ids if not st.lines[x]["made"]] for i, ids in picks.items() if i in chosen and ids}
    return len(own) + len(theirs) + added, {"lines": {i: x for i, x in lines.items() if len(x) == len(picks[i])}, "units": {t: units[t] for t in st.order}}


def _source(st: Statements, picks: dict, parts: list, side: str) -> str:
    out = []
    for n, (sign, i) in enumerate(parts):
        for x in (st.lines[k] for k in picks.get(i, [])):
            if x[side] is not None:
                cell = x["cells"][0 if side == "cur" else 1]
                out.append(f"{'less ' if sign == '-' else 'plus ' if out else ''}{x['label']} ({x['sheet']}{' ' + cell if cell else ''})")
    return ", ".join(out)


def _apply_return_file(conn, row: dict, raw: bytes, given: dict, applied: dict) -> int:
    got, parties = returnfile.read(raw, row["year_end"]), service.parties_of(conn, row["id"])
    ids, cells, which = _list(given, "particulars", str), _list(given, "figures", str), _list(given, "parties", int)
    if any(k not in got["particulars"] for k in ids) or any(k not in got["cells"] for k in cells) or any(not 0 <= n < len(got["parties"]) for n in which):
        raise bad_request("The choices do not match this file. Read it again.")
    if ids or cells:
        new = service.merged(row, {"particulars": {k: got["particulars"][k][0] for k in ids}, "figures": {k: got["cells"][k][0] for k in cells}})
        conn.execute("UPDATE core.fla_return SET particulars = %s, figures = %s WHERE id = %s", (Jsonb(new["particulars"]), Jsonb(new["figures"]), row["id"]))
        applied |= {k: {"value": v, "from": w.replace("!", " ")} for src, keys in ((got["particulars"], ids), (got["cells"], cells)) for k in keys for v, w in [src[k]]}
    count = len(ids) + len(cells)
    for n in dict.fromkeys(which):
        p = got["parties"][n]
        same = _same(parties, p)
        add = _blanks(same, p) if same else {**{k: (p[k], p["where"]) for k in ("name", "country", "pct_prev", "pct_cur") if p[k] is not None}, **p["figures"]}
        top = {k: _pct(v) if k.startswith("pct") else v for k, (v, _) in add.items() if k in ("name", "country", "pct_prev", "pct_cur")}
        figures = {k: v for k, (v, _) in add.items() if k not in top}
        v = service.party_values(p["kind"], {**top, "figures": figures}, same)
        if same:
            conn.execute("UPDATE core.fla_party SET country = %s, pct_prev = %s, pct_cur = %s, figures = %s WHERE id = %s", (v["country"], v["pct_prev"], v["pct_cur"], Jsonb(v["figures"]), same["id"]))
        party_id = same["id"] if same else service._add_party(conn, row, v)
        applied |= {f"p{party_id}:{k}": {"value": str(figures[k]), "from": w.replace("!", " ")} for k, (_, w) in add.items() if k in figures}
        count += len(add)
    return count


# ---- where a figure came from ---------------------------------------------------------------------------------------------------
def files(conn, row: dict) -> list[dict]:
    return conn.execute("""SELECT i.id, i.kind, i.party_id, i.document_id, i.filename, i.applied, i.created_at, u.name AS created_by_name, p.name AS party
                           FROM core.fla_import i LEFT JOIN core.app_user u ON u.id = i.created_by LEFT JOIN core.fla_party p ON p.id = i.party_id
                           WHERE i.return_id = %s AND NOT i.is_archived ORDER BY i.id""", (row["id"],)).fetchall()


def sources(have: list[dict], row: dict, parties: list[dict]) -> dict:
    """{cell: {"from", "file"}} for the figures that are still what the file gave; one changed by hand has no source any more."""
    now = {**row["particulars"], **row["figures"]}
    for p in parties:
        now |= {f"p{p['id']}:{k}": v for k, v in p["figures"].items()}
    last = {k: {"from": s["from"], "file": f["filename"], "value": s["value"]} for f in have for k, s in f["applied"].items()}
    return {k: {"from": s["from"], "file": s["file"]} for k, s in last.items() if now.get(k) == s["value"]}
