"""What is kept with an FLA return besides its figures: RBI's acknowledgement (PDF), and the client's e-mails confirming that nothing is due."""
from __future__ import annotations

import re
from datetime import date
from pathlib import Path

from ..access import UserCtx
from ..drafting import render
from ..errors import ApiError, bad_request, conflict, not_found
from . import form, service

ACK, EMAIL = "acknowledgement", "nil_email"
TYPE, PDF = "FLA_ACK", "application/pdf"
MAX_BODY = 20000


def parse(text: str) -> dict:
    """The year and the printing date in an acknowledgement. Only the date it names as its own: any other date on the page is not taken."""
    out: dict = {"year_end": None, "dated": None, "cin": None}
    if m := re.search(r"\bfor\s+((?:19|20)\d\d)\s*[-–/]\s*((?:19|20)?\d\d)\b", text, re.I):
        first, last = int(m[1]), int(m[2]) % 100
        if (first + 1) % 100 == last:
            out["year_end"] = first + 1
    if m := re.search(r"Date\s+and\s+Time\s+of\s+Printing\s*:?\s*(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{4})", text, re.I):
        try:
            out["dated"] = date(int(m[3]), int(m[2]), int(m[1]))
        except ValueError:
            pass
    if m := re.search(r"\b[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b", text):
        out["cin"] = m[0]
    return out


def of(conn, return_id: int) -> list[dict]:
    return conn.execute("""SELECT p.id, p.kind, p.document_id, p.filename, p.year_end, p.dated, p.subject, p.body, p.created_at, p.updated_at, u.name AS created_by_name
                           FROM core.fla_paper p LEFT JOIN core.app_user u ON u.id = p.created_by WHERE p.return_id = %s AND NOT p.is_archived ORDER BY p.dated DESC NULLS LAST, p.id DESC""", (return_id,)).fetchall()


def one(conn, row: dict, paper_id: int) -> dict:
    p = conn.execute("SELECT * FROM core.fla_paper WHERE id = %s AND return_id = %s AND NOT is_archived FOR UPDATE", (paper_id, row["id"])).fetchone()
    if p is None:
        raise not_found("Paper")
    return p


def _day(conn, value, field: str = "dated", required: bool = False) -> date | None:
    if value in (None, "") and not required:
        return None
    try:
        d = date.fromisoformat(str(value or ""))
    except ValueError:
        raise bad_request(service.FIX, {field: "Enter a valid date"})
    if not date(2000, 1, 1) <= d <= service.today(conn):
        raise bad_request(service.FIX, {field: "Enter a date up to today"})
    return d


def add_acknowledgement(conn, engine, ctx: UserCtx, storage: Path, row: dict, name: str, raw: bytes) -> list[str]:
    """Keeps the PDF and answers with what to check. One acknowledgement at a time; the one before it is archived."""
    if not raw.startswith(b"%PDF"):
        raise bad_request("This is not a PDF file.", {"file": "Not a PDF"})
    try:
        got = parse(render.text_of(raw, name)[0])
    except ApiError:                                                                             # a scan that cannot be read is still worth keeping
        got = parse("")
    notes, cin = [], re.sub(r"\s", "", row["particulars"].get("cin") or "").upper()
    if got["dated"] and got["dated"] > service.today(conn):
        got["dated"] = None
    if got["year_end"] and got["year_end"] != row["year_end"]:
        notes.append(f"This acknowledgement is for {form.year_text(got['year_end'])}, not {form.year_text(row['year_end'])}. Remove it if it is the wrong file.")
    if got["cin"] and cin and got["cin"] != cin:
        notes.append(f"This acknowledgement names another company ({got['cin']}). Remove it if it is the wrong file.")
    if not got["dated"]:
        notes.append("The date could not be read from the file. Enter it.")
    conn.execute("UPDATE core.fla_paper SET is_archived = true, archived_at = now(), archived_by = %s WHERE return_id = %s AND kind = %s AND NOT is_archived", (ctx.id, row["id"], ACK))
    doc = render.save_company_document(conn, engine, ctx, storage, row["company_id"], name, raw, TYPE, PDF)
    conn.execute("INSERT INTO core.fla_paper (return_id, company_id, kind, document_id, filename, year_end, dated, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                 (row["id"], row["company_id"], ACK, doc["id"], name, got["year_end"], got["dated"], ctx.id))
    return notes


def _email(conn, payload: dict) -> tuple:
    extra = set(payload) - {"dated", "subject", "body", "updated_at"}
    if extra:
        raise bad_request("Some fields cannot be set here.", {f: "Cannot be set here" for f in extra})
    subject, body = payload.get("subject") or "", payload.get("body") or ""
    if not isinstance(subject, str) or not isinstance(body, str):
        raise bad_request(service.FIX, {"body": "Enter text"})
    if not body.strip():
        raise bad_request(service.FIX, {"body": "Paste the client's e-mail"})
    if len(body) > MAX_BODY or len(subject) > 300:
        raise bad_request(service.FIX, {"body" if len(body) > MAX_BODY else "subject": "This is too long"})
    return _day(conn, payload.get("dated"), required=True), " ".join(subject.split()) or None, body.strip()


def add_email(conn, ctx: UserCtx, row: dict, payload: dict) -> None:
    dated, subject, body = _email(conn, payload)
    conn.execute("INSERT INTO core.fla_paper (return_id, company_id, kind, dated, subject, body, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s)", (row["id"], row["company_id"], EMAIL, dated, subject, body, ctx.id))


def change(conn, paper: dict, payload: dict) -> None:
    """An e-mail's date, subject and text; an acknowledgement's date only."""
    service._version(payload, paper)
    if paper["kind"] == EMAIL:
        dated, subject, body = _email(conn, {k: paper[k] for k in ("dated", "subject", "body")} | payload)
    else:
        if set(payload) - {"dated", "updated_at"}:
            raise bad_request("Only the date can be changed.", {f: "Cannot be changed here" for f in set(payload) - {"dated", "updated_at"}})
        dated, subject, body = _day(conn, payload.get("dated")), None, None
    conn.execute("UPDATE core.fla_paper SET dated = %s, subject = %s, body = %s WHERE id = %s", (dated, subject, body, paper["id"]))


def remove(conn, ctx: UserCtx, row: dict, paper: dict) -> None:
    if row["status"] == service.NOT_DUE and paper["kind"] == EMAIL and sum(p["kind"] == EMAIL for p in of(conn, row["id"])) == 1:
        raise conflict("This return is marked not due because of this e-mail. Reopen the return first.")
    conn.execute("UPDATE core.fla_paper SET is_archived = true, archived_at = now(), archived_by = %s WHERE id = %s", (ctx.id, paper["id"]))
