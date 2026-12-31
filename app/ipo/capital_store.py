"""An engagement's share capital certificate: its files, the firm's decisions, and the certificate made from them. The rules are in capital.py."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from psycopg.types.json import Jsonb

from ..access import UserCtx
from ..drafting import render
from ..errors import bad_request, conflict, not_found
from . import certificate
from .capital import ROLES, Capital, read
from .service import FIX, today

TYPE = "IPO_CAPITAL"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
MAX_SHARES = 10 ** 15


def files(conn, engagement: dict) -> list[dict]:
    return conn.execute("""SELECT f.*, u.name AS created_by_name FROM core.ipo_capital_file f LEFT JOIN core.app_user u ON u.id = f.created_by
                           WHERE f.engagement_id = %s AND NOT f.is_archived ORDER BY f.id""", (engagement["id"],)).fetchall()


def decisions(conn, engagement: dict, lock: bool = False) -> dict:
    if lock:                                                                    # two people marking different holders both keep their change
        conn.execute("INSERT INTO core.ipo_capital (engagement_id, company_id) VALUES (%s, %s) ON CONFLICT (engagement_id) DO NOTHING", (engagement["id"], engagement["company_id"]))
    row = conn.execute(f"SELECT holders, allottees, pre_offer_shares FROM core.ipo_capital WHERE engagement_id = %s{' FOR UPDATE' if lock else ''}", (engagement["id"],)).fetchone()
    return row or {"holders": {}, "allottees": {}, "pre_offer_shares": None}


def build(have: list[dict], given: dict) -> Capital:
    events = [{**e, "file": f["filename"], "uid": f"{f['id']}:{e['id']}"} for f in have if f["kind"] == "workbook" and f["in_use"] for e in f["content"]["events"]]
    matrix = next((f["content"] for f in reversed(have) if f["kind"] == "matrix" and f["in_use"]), None)
    return Capital(events, given["holders"], given["allottees"], given["pre_offer_shares"], matrix)


def fingerprint(annexures: list[dict]) -> str:
    return hashlib.sha256(json.dumps([[t["key"], [{k: v for k, v in r.items() if k != "entries"} for r in t["rows"]]] for t in annexures], sort_keys=True).encode()).hexdigest()


def _file_out(f: dict, now: dict[bool, str]) -> dict:
    c = f["content"]
    out = {k: f[k] for k in ("id", "kind", "document_id", "filename", "in_use", "created_at", "created_by_name")}
    if f["kind"] == "workbook":
        out |= {"sheets": c["sheets"], "entries": len(c["events"])}
    elif f["kind"] == "matrix":
        out |= {"promoters": len(c["promoter"]), "group": len(c["promoter_group"])}
    elif f["kind"] == "certificate":
        out |= {k: c[k] for k in ("report", "left", "open", "related_only")} | {"outdated": bool(now) and c["hash"] != now[c["related_only"]]}
    return out


def detail(conn, engagement: dict, can_write: bool, related_only: bool = False) -> dict:
    have, given = files(conn, engagement), decisions(conn, engagement)
    cap = build(have, given)
    tables = {r: cap.annexures(r) for r in (False, True)} if cap.events else {}
    used = [f for f in have if f["kind"] == "workbook" and f["in_use"]]
    count = lambda *kinds: sum(len(g["rows"]) for g in cap.groups if g["kind"] in kinds)                       # noqa: E731
    transfers, taken = count("transfer"), count("buyback", "cancellation", "redemption", "forfeiture", "converted")
    return {"files": [_file_out(f, {r: fingerprint(t) for r, t in tables.items()}) for f in reversed(have)], "can_write": can_write and not engagement["is_archived"],
            "roles": ROLES, "entries": len(cap.events), "events": len(cap.groups), "counts": {"allotments": len(cap.events) - transfers - taken, "reductions": taken, "transfers": transfers},
            "reconciled": cap.reconcile(), "to_name": cap.to_name(), "differences": cap.differences(),
            "issues": [{**i, "file": f["filename"]} for f in used for i in f["content"]["issues"]], "notes": [{**i, "file": f["filename"]} for f in used for i in f["content"]["notes"]],
            "holders": cap.holders, "unmatched": cap.unmatched, "base": {"given": given["pre_offer_shares"], "worked_out": cap.issued}, "related_only": related_only,
            "annexures": [{**t, "rows": [{k: v for k, v in r.items() if k != "entries"} for r in t["rows"]]} for t in tables.get(related_only, [])]}


# ---- files ----------------------------------------------------------------------------------------------------------
def _keep(conn, engine, ctx: UserCtx, storage: Path, engagement: dict, kind: str, name: str, raw: bytes, content: dict) -> int:
    doc = render.save_company_document(conn, engine, ctx, storage, engagement["company_id"], name, raw, TYPE, XLSX if kind == "workbook" else render.DOCX_MIME)
    return conn.execute("INSERT INTO core.ipo_capital_file (engagement_id, company_id, kind, document_id, filename, content, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id",
                        (engagement["id"], engagement["company_id"], kind, doc["id"], name, Jsonb(content), ctx.id)).fetchone()["id"]


def _replace(conn, engagement: dict, kind: str, new: int, name: str | None = None) -> None:
    conn.execute("UPDATE core.ipo_capital_file SET in_use = false WHERE engagement_id = %s AND kind = %s AND id <> %s AND in_use AND (%s::text IS NULL OR lower(filename) = lower(%s))",
                 (engagement["id"], kind, new, name, name))


def add_workbook(conn, engine, ctx: UserCtx, storage: Path, engagement: dict, name: str, raw: bytes) -> None:
    """A workbook of the same name replaces the one in use; another name is added to it (allotments and transfers are often in two files)."""
    _replace(conn, engagement, "workbook", _keep(conn, engine, ctx, storage, engagement, "workbook", name, raw, read(name, raw)), name)


def add_matrix(conn, engine, ctx: UserCtx, storage: Path, engagement: dict, name: str, raw: bytes) -> None:
    _replace(conn, engagement, "matrix", _keep(conn, engine, ctx, storage, engagement, "matrix", name, raw, certificate.read_matrix(raw)))


def use(conn, engagement: dict, file_id: int, on: bool) -> None:
    row = conn.execute("SELECT * FROM core.ipo_capital_file WHERE id = %s AND engagement_id = %s AND NOT is_archived", (file_id, engagement["id"])).fetchone()
    if row is None or row["kind"] not in ("workbook", "matrix"):
        raise not_found("File")
    conn.execute("UPDATE core.ipo_capital_file SET in_use = %s WHERE id = %s", (on, file_id))
    if on:
        _replace(conn, engagement, row["kind"], file_id, row["filename"] if row["kind"] == "workbook" else None)


# ---- decisions ---------------------------------------------------------------------------------------------------------
def decide(conn, engagement: dict, payload: dict) -> None:
    """payload: any of {holders: {key: {role?, print_as?}}, allottees: {key: [{name, shares}] | []}, pre_offer_shares: number | null}. Only what is given changes."""
    if not payload or set(payload) - {"holders", "allottees", "pre_offer_shares"}:
        raise bad_request("Nothing to save.")
    row = decisions(conn, engagement, lock=True)
    cap, holders, typed, base = build(files(conn, engagement), row), dict(row["holders"]), dict(row["allottees"]), row["pre_offer_shares"]
    given = {k: payload.get(k) for k in ("holders", "allottees")}
    if any(k in payload and not isinstance(given[k], dict) for k in given):
        raise bad_request(FIX)
    known = {h["key"] for h in cap.holders}
    for key, change in (given["holders"] or {}).items():
        if key not in known or not isinstance(change, dict) or set(change) - {"role", "print_as"}:
            raise bad_request("This holder is not in the workbooks in use. Reload the page.", {"holders": key})
        now = {**holders.get(key, {}), **change}
        if now.get("role") not in (None, *ROLES):
            raise bad_request(FIX, {"role": "Choose a role"})
        name = now.get("print_as")
        if name is not None and (not isinstance(name, str) or len(name) > 200):
            raise bad_request(FIX, {"print_as": "At most 200 characters"})
        now["print_as"] = " ".join(name.split()) if name else None
        holders[key] = {k: v for k, v in now.items() if v}
    events = {g["key"]: g for g in cap.groups if g["unnamed"]}
    for key, people in (given["allottees"] or {}).items():
        if key not in events or not isinstance(people, list) or len(people) > 2000:
            raise bad_request("This event is not in the workbooks in use. Reload the page.", {"allottees": key})
        clean = []
        for i, a in enumerate(people, 1):
            name, n = (a.get("name"), a.get("shares")) if isinstance(a, dict) else (None, None)
            if not isinstance(name, str) or not name.strip() or len(name) > 200 or type(n) is not int or not 0 < n < MAX_SHARES:
                raise bad_request(f"Line {i} needs a name and a whole number of shares.", {"allottees": f"Line {i}"})
            clean.append({"name": " ".join(name.split()), "shares": n})
        typed.pop(key, None)
        if clean:
            typed[key] = clean
    if "pre_offer_shares" in payload:
        base = payload["pre_offer_shares"]
        if base is not None and (type(base) is not int or not 0 < base < MAX_SHARES):
            raise bad_request(FIX, {"pre_offer_shares": "Enter a whole number of shares"})
    conn.execute("UPDATE core.ipo_capital SET holders = %s, allottees = %s, pre_offer_shares = %s WHERE engagement_id = %s", (Jsonb(holders), Jsonb(typed), base, engagement["id"]))


# ---- the certificate ------------------------------------------------------------------------------------------------------
def make_certificate(conn, engine, ctx: UserCtx, storage: Path, engagement: dict, related_only: bool, upload: tuple[str, bytes] | None) -> dict:
    """Fill the firm's certificate: the one uploaded now, else the one used last. Returns the new file's row."""
    have = files(conn, engagement)
    cap = build(have, decisions(conn, engagement))
    if not cap.events:
        raise conflict("Read the share capital workbook first.")
    checked = cap.reconcile()
    if checked["missing"] or checked["repeated"]:
        raise conflict("Not every entry of the workbooks reached an annexure exactly once, so the certificate is not filled.")
    last = next((f for f in reversed(have) if f["kind"] == "template" and f["in_use"]), None)
    if upload:
        name, raw = upload
    elif last:
        name, raw = last["filename"], render.document_bytes(conn, storage, last["document_id"])[1]
    else:
        raise bad_request("Choose the firm's certificate (.docx).", {"file": "Required"})
    annexures = cap.annexures(related_only)
    data, report, left = certificate.fill(raw, annexures)
    if not any(r["filled"] for r in report):
        raise bad_request("Nothing could be filled in this file. " + " ".join(dict.fromkeys(f"{r['label']}: {r['why']}" for r in report)), {"file": "No annexure filled"})
    if upload and not (last and render.document_bytes(conn, storage, last["document_id"])[1] == raw):
        _replace(conn, engagement, "template", _keep(conn, engine, ctx, storage, engagement, "template", name, raw, {}))
    out = render.safe_name(f"{name[:-5][:90]} (filled {today(conn)}).docx")
    waiting = sum(t["state"] == "open" for t in cap.to_name())
    new = _keep(conn, engine, ctx, storage, engagement, "certificate", out, data, {"report": report, "left": left, "open": waiting, "related_only": related_only, "hash": fingerprint(annexures)})
    return next(f for f in files(conn, engagement) if f["id"] == new)
