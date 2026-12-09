"""Sending a meeting's notice ("Draft notice" on a Board or committee meeting card) with the firm's own documents.

Every recipient gets one e-mail: a covering message (standard wording, or the AI's paragraph when AI is on), a short
summary of the meeting, and as attachments the CURRENT Notice & Agenda (PDF and / or Word) - which must have been
Approved or Signed in maker-checker - plus, at shorter notice, that director's own Shorter-Notice Consent, and for a
committee meeting the members' Acknowledgement of the notice. A notice under 7 days without the Shorter notice tick
needs an explicit acknowledgement. Nothing is sent without the person's approval; sending never needs AI.

Each send is recorded per recipient in core.notice_dispatch (migration 019) - proof of dispatch - and the meeting's
Date of notice is filled in when empty. Mail goes to the local test server unless real sending is configured
(AI_SMTP_* settings, AI_SMTP_SANDBOX=false and AI_DATA_MODE=real), exactly as the existing notice feature does.
"""
from __future__ import annotations

import hashlib
import html
import logging
import smtplib
import threading
import uuid
from datetime import date
from email.message import EmailMessage
from pathlib import Path

from psycopg.types.json import Jsonb

from ..errors import ApiError, bad_request, conflict
from . import render
from .context import MeetingContext
from .fmt import day_name, days_between, fmt_date_long, fmt_time, person_name

log = logging.getLogger("bmp.drafting")

SENDABLE = ("Approved", "Signed")
FORMATS = ("pdf", "docx")
MIME = {"pdf": ("application", "pdf"), "docx": ("application", "vnd.openxmlformats-officedocument.wordprocessingml.document")}
SMTP = smtplib.SMTP                                    # replaced in tests
_SENT: set[str] = set()
_lock = threading.Lock()


# ---------------------------------------------------------------- what is being sent, to whom
def has_dispatch_table(conn) -> bool:
    return conn.execute("SELECT to_regclass('core.notice_dispatch') IS NOT NULL AS ok").fetchone()["ok"]


def current_version(conn, meeting_id: int, kind: str, directorship_id=None) -> dict | None:
    return conn.execute(
        """SELECT md.*, d.filename, d.storage_path, d.sha256 FROM core.meeting_document md
           JOIN core.document d ON d.id = md.document_id
           WHERE md.meeting_id = %s AND md.doc_kind = %s AND coalesce(md.directorship_id, 0) = coalesce(%s::bigint, 0)
             AND md.agenda_item_id IS NULL AND NOT md.is_archived ORDER BY md.version DESC LIMIT 1""",
        (meeting_id, kind, directorship_id)).fetchone()


def meeting_title(mc: MeetingContext) -> str:
    d, m = mc.drafter, mc.meeting
    return f"{d.cmt_name(m)} Meeting" if mc.is_committee else "Board Meeting"


def recipients(conn, mc: MeetingContext) -> list[dict]:
    """Board: every director / KMP in office on the meeting date. Committee: the committee's members. Each with the
    e-mail on the director's record (a missing address is shown, never guessed)."""
    d, m = mc.drafter, mc.meeting
    people = d.cmt_members(m) if mc.is_committee else list(mc.company.get("directors") or [])
    chair = d.cmt_chair(m) if mc.is_committee else {}
    ids = [p["id"] for p in people]
    emails = {r["id"]: (r["email"] or "").strip() for r in conn.execute(
        "SELECT ds.id, dr.email FROM core.directorship ds JOIN core.director dr ON dr.id = ds.director_id "
        "WHERE ds.id = ANY(%s::bigint[])", (ids,)).fetchall()} if ids else {}
    out = []
    for p in people:
        role = ("Chairman" if chair and p["id"] == chair.get("id") else "Member") if mc.is_committee else (p.get("designation") or "Director")
        out.append({"directorship_id": p["id"], "name": person_name(p.get("name")), "email": emails.get(p["id"], ""),
                    "role": role})
    return out


def standard_cover(mc: MeetingContext) -> str:
    m = mc.meeting
    return ("Dear {recipient_name},\n"
            f"Please find attached the notice and agenda of the {m.get('number') or ''} {meeting_title(mc)} of "
            f"{mc.company.get('name')}. Kindly acknowledge receipt and let us know if you will attend.").replace("  ", " ")


def summary(mc: MeetingContext, attached: list[str]) -> str:
    d, m = mc.drafter, mc.meeting
    venue = d.ctc_venue_phrase(m) if not mc.is_committee else html.unescape(d.cmt_venue_phrase(m))
    lines = [f"Meeting: {m.get('number') or ''} {meeting_title(mc)} of {mc.company.get('name')}".replace("  ", " "),
             f"Date and time: {day_name(m.get('date'))}, {fmt_date_long(m.get('date'))} at {fmt_time(m.get('startTime'))} (IST)",
             f"Venue: {venue}"]
    if m.get("shorterNotice"):
        lines.append("This meeting is being convened at shorter notice.")
    if attached:
        lines.append("Attached: " + "; ".join(attached) + ".")
    return "\n".join(lines)


def _notice_gap(m: dict) -> int | None:
    return days_between(m.get("noticeDate") or date.today().isoformat(), m.get("date"))


def _attachment_plan(conn, mc: MeetingContext, people: list[dict], formats: list[str], include_forms: bool) -> dict:
    m = mc.meeting
    plan = {"common": [], "per_person": {}}
    fmt_label = " and ".join(f.upper() if f == "pdf" else "Word" for f in formats)
    plan["common"].append({"doc_kind": "notice", "label": f"Notice & Agenda ({fmt_label})"})
    if include_forms and mc.is_committee:
        ack = current_version(conn, m["id"], "ack_notice")
        plan["common"].append({"doc_kind": "ack_notice", "label": "Acknowledgement of the notice (Word, to sign)",
                               "version": ack["version"] if ack else None, "will_generate": ack is None})
    if include_forms and m.get("shorterNotice"):
        for p in people:
            row = current_version(conn, m["id"], "shorter_consent", p["directorship_id"])
            plan["per_person"][p["directorship_id"]] = {"doc_kind": "shorter_consent", "label": "Shorter-Notice Consent (Word, to sign)",
                                                        "version": row["version"] if row else None, "will_generate": row is None}
    return plan


def fingerprint(subject: str, text: str, notice_row: dict | None, people: list[dict], plan: dict, formats: list[str]) -> str:
    h = hashlib.sha256()
    parts = [subject, text, f"{(notice_row or {}).get('id')}:{(notice_row or {}).get('version')}", ",".join(formats),
             repr(plan), *sorted(f"{p['name']}|{p['email']}" for p in people)]
    for part in parts:
        h.update(str(part).encode("utf-8"))
        h.update(b"\x00")
    return h.hexdigest()


def dispatches(conn, meeting_id: int) -> list[dict]:
    if not has_dispatch_table(conn):
        return []
    rows = conn.execute(
        """SELECT nd.batch, min(nd.sent_at) AS sent_at, bool_or(nd.sandbox) AS sandbox, md.version AS notice_version,
                  count(*) AS total, count(*) FILTER (WHERE nd.status = 'sent') AS sent,
                  array_agg(nd.recipient_name ORDER BY nd.recipient_name) FILTER (WHERE nd.status <> 'sent') AS not_reached,
                  max(u.name) AS sent_by
           FROM core.notice_dispatch nd JOIN core.meeting_document md ON md.id = nd.meeting_document_id
           LEFT JOIN core.app_user u ON u.id = nd.sent_by
           WHERE nd.meeting_id = %s AND NOT nd.is_archived
           GROUP BY nd.batch, md.version ORDER BY min(nd.sent_at) DESC""", (meeting_id,)).fetchall()
    return [dict(r, not_reached=r["not_reached"] or []) for r in rows]


def prepare(conn, mc: MeetingContext, ai_settings, *, formats=None, include_forms: bool = True, ai_cover: bool = True) -> dict:
    m = mc.meeting
    formats = [f for f in (formats or ["pdf"]) if f in FORMATS] or ["pdf"]
    notice_row = current_version(conn, m["id"], "notice")
    blocked, warnings = [], []
    if notice_row is None:
        blocked.append({"code": "no_notice", "message": "The Notice & Agenda has not been generated yet."})
    elif notice_row["status"] not in SENDABLE:
        blocked.append({"code": "not_approved",
                        "message": f"Notice & Agenda v{notice_row['version']} is {notice_row['status'].lower()}. Send it for review "
                                   "and have it approved before sending it to the directors."})
    gap = _notice_gap(m)
    if gap is not None and gap < 7 and not m.get("shorterNotice"):
        warnings.append({"code": "short_notice", "needs_ack": True,
                         "message": f"Only {max(gap, 0)} day(s) before the meeting, and the meeting is not marked as at shorter notice. "
                                    "Sec 173(3) and SS-1 1.3.7 require at least 7 days' notice unless the meeting is convened at "
                                    "shorter notice (tick Shorter notice on the meeting and obtain the directors' consents)."})
    if m.get("date") and m["date"] < date.today().isoformat():
        warnings.append({"code": "past", "needs_ack": False, "message": "The date of this meeting has already passed."})
    people = recipients(conn, mc)
    if not people:
        blocked.append({"code": "no_recipients", "message": "Nobody is on the board / committee on the date of this meeting."})
    plan = _attachment_plan(conn, mc, people, formats, include_forms)
    attached = [a["label"] for a in plan["common"]] + (["each director's own Shorter-Notice Consent"] if plan["per_person"] else [])
    subject = f"Notice of {meeting_title(mc)} - {mc.company.get('name')} - {fmt_date_long(m.get('date'))}"
    text = summary(mc, attached)
    cover, cover_by = standard_cover(mc), "standard"
    if ai_cover and ai_settings is not None and ai_settings.status()["enabled"]:
        try:
            from ..ai import notice as ai_notice
            cover, cover_by = ai_notice.draft_cover(ai_settings, {"title": meeting_title(mc)}), "ai"
        except Exception:                                                     # noqa: BLE001 - AI is optional
            log.warning("AI covering paragraph unavailable; using the standard wording", exc_info=True)
    out_people = []
    for p in people:
        own = plan["per_person"].get(p["directorship_id"])
        out_people.append({**p, "has_email": bool(p["email"]),
                           "attachments": [a["label"] for a in plan["common"]] + ([own["label"]] if own else [])})
    return {"subject": subject, "summary": text, "cover": cover, "cover_by": cover_by, "formats": formats,
            "include_forms": include_forms, "notice": ({"id": notice_row["id"], "version": notice_row["version"],
                                                       "status": notice_row["status"], "filename": notice_row["filename"]}
                                                      if notice_row else None),
            "attachments": plan["common"], "consents": bool(plan["per_person"]), "recipients": out_people,
            "blocked": blocked, "warnings": warnings, "meeting": {"id": m["id"], "number": m.get("number"), "date": m.get("date"),
                                                                 "shorter_notice": bool(m.get("shorterNotice")),
                                                                 "committee": mc.is_committee},
            "fingerprint": fingerprint(subject, text, notice_row, people, plan, formats),
            "sandbox": ai_settings is None or ai_settings.smtp_sandbox or ai_settings.data_mode != "real",
            "recorded": has_dispatch_table(conn), "history": dispatches(conn, m["id"])}


# ---------------------------------------------------------------- sending
def _file(conn, storage: Path, settings, row: dict, fmt: str) -> tuple[str, bytes]:
    doc, data = render.document_bytes(conn, storage, row["document_id"])
    if fmt == "docx":
        return doc["filename"], data
    return doc["filename"].rsplit(".", 1)[0] + ".pdf", render.pdf_bytes(storage, settings, doc, data)


def send(conn, engine, ctx, storage: Path, settings, ai_settings, mc: MeetingContext, body: dict) -> dict:
    if body.get("approve") is not True:
        raise bad_request("Sending needs an explicit approval.", {"approve": "Not approved"})
    cover = str(body.get("cover") or "").strip()[:1500]
    if not cover:
        raise bad_request("The covering message is empty.", {"cover": "Required"})
    if "{recipient_name}" not in cover:
        cover = "Dear {recipient_name},\n" + cover
    prep = prepare(conn, mc, ai_settings, formats=body.get("formats"), include_forms=body.get("include_forms", True), ai_cover=False)
    if prep["blocked"]:
        raise conflict(" ".join(b["message"] for b in prep["blocked"]), prep["blocked"][0]["code"])
    if body.get("fingerprint") != prep["fingerprint"]:
        raise conflict("The notice, its attachments or the recipients changed since you reviewed them. Please review again.", "changed")
    if any(w.get("needs_ack") for w in prep["warnings"]) and body.get("acknowledge_short_notice") is not True:
        raise bad_request("Confirm that you are sending this notice with less than 7 days' notice.",
                          {"acknowledge_short_notice": "Required"})
    m = mc.meeting
    key = f"{m['id']}:{prep['fingerprint']}:{hashlib.sha256(cover.encode()).hexdigest()}"
    with _lock:
        if key in _SENT:
            raise conflict("This notice has already been sent.", "already_sent")
        _SENT.add(key)

    notice_row = current_version(conn, m["id"], "notice")
    files_common, attach_common = [], []
    for fmt in prep["formats"]:
        name, data = _file(conn, storage, settings, notice_row, fmt)
        files_common.append((name, data, fmt))
        attach_common.append({"doc_kind": "notice", "version": notice_row["version"], "format": fmt, "filename": name})
    if prep["include_forms"] and mc.is_committee:
        row = current_version(conn, m["id"], "ack_notice")
        if row is None:
            render.generate(conn, engine, ctx, storage, mc, "ack_notice")
            row = current_version(conn, m["id"], "ack_notice")
        name, data = _file(conn, storage, settings, row, "docx")
        files_common.append((name, data, "docx"))
        attach_common.append({"doc_kind": "ack_notice", "version": row["version"], "format": "docx", "filename": name})

    sandbox = prep["sandbox"]
    host, port = ("localhost", ai_settings.smtp_port) if sandbox else (ai_settings.smtp_host, ai_settings.smtp_port)
    sender = ai_settings.smtp_from or "notices@localhost"
    smtp = None
    try:
        smtp = SMTP(host, port, timeout=15)
    except Exception as e:                                                   # noqa: BLE001
        log.warning("notice dispatch: mail server unreachable (%s)", type(e).__name__)
    batch = uuid.uuid4().hex
    results = []
    for p in prep["recipients"]:
        files, attach = list(files_common), list(attach_common)
        if prep["include_forms"] and m.get("shorterNotice"):
            row = current_version(conn, m["id"], "shorter_consent", p["directorship_id"])
            if row is None:
                render.generate(conn, engine, ctx, storage, mc, "shorter_consent", directorship_id=p["directorship_id"])
                row = current_version(conn, m["id"], "shorter_consent", p["directorship_id"])
            name, data = _file(conn, storage, settings, row, "docx")
            files.append((name, data, "docx"))
            attach.append({"doc_kind": "shorter_consent", "version": row["version"], "format": "docx", "filename": name})
        if not p["email"]:
            status = "no_email"
        elif smtp is None:
            status = "failed"
        else:
            msg = EmailMessage()
            msg["Subject"], msg["From"], msg["To"] = prep["subject"], sender, p["email"]
            msg.set_content(cover.replace("{recipient_name}", p["name"]) + "\n\n" + prep["summary"])
            for name, data, fmt in files:
                maintype, subtype = MIME[fmt]
                msg.add_attachment(data, maintype=maintype, subtype=subtype, filename=name)
            try:
                smtp.send_message(msg)
                status = "sent"
            except Exception as e:                                           # noqa: BLE001
                log.warning("notice dispatch: failed for one recipient (%s)", type(e).__name__)
                status = "failed"
        results.append({"name": p["name"], "email": p["email"], "status": status, "attachments": [a["filename"] for a in attach],
                        "directorship_id": p["directorship_id"], "role": p["role"], "_attach": attach})
    if smtp is not None:
        try:
            smtp.quit()
        except Exception:                                                    # noqa: BLE001
            pass

    recorded = has_dispatch_table(conn)
    if recorded:
        for r in results:
            conn.execute(
                """INSERT INTO core.notice_dispatch (company_id, meeting_id, meeting_document_id, batch, directorship_id,
                                                     recipient_name, recipient_email, recipient_role, status, attachments,
                                                     sandbox, sent_by)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                (mc.company["id"], m["id"], notice_row["id"], batch, r["directorship_id"], r["name"], r["email"] or None,
                 r["role"], r["status"], Jsonb(r["_attach"]), sandbox, ctx.id))
    sent = sum(1 for r in results if r["status"] == "sent")
    notice_date_set = None
    if sent and not m.get("noticeDate"):
        notice_date_set = date.today().isoformat()
        engine.update(conn, "meeting", ctx, str(m["id"]), {"notice_date": notice_date_set})
    log.info("notice dispatched meeting=%s batch=%s sent=%d of %d sandbox=%s recorded=%s by=%s", m["id"], batch, sent,
             len(results), sandbox, recorded, ctx.id)
    for r in results:
        r.pop("_attach", None)
    return {"results": results, "sent": sent, "total": len(results), "sandbox": sandbox, "recorded": recorded,
            "notice_date_set": notice_date_set, "notice_version": notice_row["version"]}


def reset_sent_guard() -> None:
    with _lock:
        _SENT.clear()


__all__ = ["prepare", "send", "dispatches", "ApiError"]
