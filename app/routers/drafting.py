"""Board Meeting drafting for the Activities Dashboard: a meeting's documents (generate, download as Word or PDF,
preview, upload an edited version, status and physical copy, review, versions and diff, maker-checker), the Board
Meeting pack, use-as-template / update-a-pack, standard and pre-AGM agenda items, conflict warnings and search.

Access: reading needs read access to the meeting's company, changing needs write access; row-level security in the
database applies as well (a meeting of another company is simply not found).
"""
from __future__ import annotations

import json
from datetime import date

from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile
from starlette.responses import Response

from ..access import UserCtx
from ..deps import current_user, readable_company, session, writable_company
from ..errors import ApiError, bad_request, conflict, forbidden, not_found
from ..responses import ok
from ..drafting import agenda_rules as rules
from ..drafting import context as ctxmod
from ..drafting import dispatch, docx_replace, render, reviewer, template_apply, versions
from ..placement.documents import KINDS as PLACEMENT_KINDS
from ..updates import service as record_updates
from ..drafting.resolutions import get as get_resolution, to_agenda_item

router = APIRouter(tags=["drafting"])

DOCX_MIME = render.DOCX_MIME
PDF_MIME = "application/pdf"
MAX_DOCX = 15 * 1024 * 1024


# ---------------------------------------------------------------- helpers
def _storage(request: Request):
    return request.app.state.settings.storage_dir


def _meeting_company(conn, meeting_id: int) -> int:
    row = conn.execute("SELECT company_id FROM core.meeting WHERE id = %s AND NOT is_archived", (meeting_id,)).fetchone()
    if row is None:
        raise not_found("Meeting")
    return row["company_id"]


def _load(conn, ctx: UserCtx, meeting_id: int, write: bool = False) -> ctxmod.MeetingContext:
    cid = _meeting_company(conn, meeting_id)
    (writable_company if write else readable_company)(ctx, cid)
    mc = ctxmod.load(conn, meeting_id)
    if mc is None:
        raise ApiError(404, "not_found", "Documents are drafted for Board and committee meetings only.")
    return mc


def _mdoc(conn, ctx: UserCtx, mdoc_id: int, write: bool = False) -> dict:
    row = conn.execute("SELECT * FROM core.meeting_document WHERE id = %s AND NOT is_archived", (mdoc_id,)).fetchone()
    if row is None:
        raise not_found("Document")
    (writable_company if write else readable_company)(ctx, row["company_id"])
    return row


def _is_current(conn, row: dict) -> bool:
    top = conn.execute(
        """SELECT max(version) AS v FROM core.meeting_document WHERE meeting_id = %s AND doc_kind = %s
             AND coalesce(directorship_id, 0) = coalesce(%s::bigint, 0) AND coalesce(agenda_item_id, 0) = coalesce(%s::bigint, 0)
             AND NOT is_archived""", (row["meeting_id"], row["doc_kind"], row["directorship_id"], row["agenda_item_id"])).fetchone()
    return top["v"] == row["version"]


def _read_upload(file: UploadFile, limit: int = MAX_DOCX, kinds=(".docx",)) -> tuple[str, bytes]:
    name = (file.filename or "").strip()
    if not name.lower().endswith(kinds):
        raise bad_request("Please upload " + " / ".join(kinds) + " file.", {"file": "File type not accepted"})
    data = file.file.read(limit + 1)
    if not data:
        raise bad_request("The file is empty.", {"file": "Empty file"})
    if len(data) > limit:
        raise ApiError(413, "too_large", f"The file is larger than {limit // (1024 * 1024)} MB.")
    return name, data


def _slot_of(row: dict) -> dict:
    return {"doc_kind": row["doc_kind"], "directorship_id": row["directorship_id"], "agenda_item_id": row["agenda_item_id"]}


def _out_row(conn, row: dict) -> dict:
    r = dict(row)
    d = conn.execute("SELECT filename, sha256 FROM core.document WHERE id = %s", (row["document_id"],)).fetchone()
    r["filename"] = d["filename"] if d else None
    return r


# ---------------------------------------------------------------- the Documents panel
@router.get("/meetings/{meeting_id}/documents")
def documents(meeting_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        mc = _load(conn, ctx, meeting_id)
        reg = render.register(conn, mc)
        lh = conn.execute("SELECT 1 FROM core.company_letterhead WHERE company_id = %s AND NOT is_archived "
                          "AND (header_document_id IS NOT NULL OR footer_document_id IS NOT NULL OR docx_document_id IS NOT NULL)",
                          (mc.company["id"],)).fetchone()
    m = mc.meeting
    return ok({"meeting": {"id": m["id"], "number": m["number"], "date": m["date"], "committee": mc.is_committee,
                           "committee_name": m.get("committeeName"), "shorter_notice": m["shorterNotice"]},
               "documents": reg, "can_write": mc.company["id"] in ctx.writable, "has_letterhead": bool(lh),
               "letterhead_kinds": sorted(render.LETTERHEAD_KINDS)})


@router.post("/meetings/{meeting_id}/documents/{kind}/generate")
def generate(meeting_id: int, kind: str, request: Request, body: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    with session(request, ctx) as conn:
        mc = _load(conn, ctx, meeting_id, write=True)
        row = render.generate(conn, request.app.state.engine, ctx, _storage(request), mc, kind,
                              directorship_id=body.get("directorship_id"), agenda_item_id=body.get("agenda_item_id"))
        return ok({"document": _out_row(conn, row)}, 201)


@router.post("/meetings/{meeting_id}/pack")
def pack(meeting_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx) as conn:
        mc = _load(conn, ctx, meeting_id, write=True)
        data = render.build_pack(conn, _storage(request), mc)
        row = render.record_version(conn, request.app.state.engine, ctx, _storage(request), mc, "pack", data)
        return ok({"document": _out_row(conn, row)}, 201)


@router.get("/meeting-documents/{mdoc_id}/download")
def download(mdoc_id: int, request: Request, format: str = "docx", ctx: UserCtx = Depends(current_user)):  # noqa: A002
    if format not in ("docx", "pdf"):
        raise bad_request("format must be docx or pdf")
    with session(request, ctx, readonly=True) as conn:
        row = _mdoc(conn, ctx, mdoc_id)
        doc, data = render.document_bytes(conn, _storage(request), row["document_id"])
    name = doc["filename"]
    if format == "pdf":
        data = render.pdf_bytes(_storage(request), request.app.state.settings, doc, data)
        name = name.rsplit(".", 1)[0] + ".pdf"
    return Response(data, media_type=PDF_MIME if format == "pdf" else DOCX_MIME,
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/meeting-documents/{mdoc_id}/preview")
def preview(mdoc_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        row = _mdoc(conn, ctx, mdoc_id)
        doc, data = render.document_bytes(conn, _storage(request), row["document_id"])
    return ok({"html": render.preview_html(data), "filename": doc["filename"], "version": row["version"]})


@router.post("/meeting-documents/{mdoc_id}/upload-version")
def upload_version(mdoc_id: int, request: Request, file: UploadFile = File(...), ctx: UserCtx = Depends(current_user)):
    """A document edited in Word and uploaded back becomes the next version of the same document."""
    _, data = _read_upload(file)
    try:
        render.html_docx.docx_bytes_text(data)
    except Exception:                                                     # noqa: BLE001
        raise bad_request("This is not a Word (.docx) file that can be opened.", {"file": "Not a .docx"})
    with session(request, ctx) as conn:
        row = _mdoc(conn, ctx, mdoc_id, write=True)
        if row["status"] in ("Under review",):
            raise conflict("This document is with a checker. Wait for their decision before uploading a new version.", "under_review")
        mc = _load(conn, ctx, row["meeting_id"], write=True)
        new = render.record_version(conn, request.app.state.engine, ctx, _storage(request), mc, row["doc_kind"], data,
                                    directorship_id=row["directorship_id"], agenda_item_id=row["agenda_item_id"], origin="uploaded")
        return ok({"document": _out_row(conn, new)}, 201)


@router.patch("/meeting-documents/{mdoc_id}")
def update_document(mdoc_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """Physical copy held / where, and the Signed status (only after a checker approved it)."""
    with session(request, ctx) as conn:
        row = _mdoc(conn, ctx, mdoc_id, write=True)
        sets, params = [], {"id": mdoc_id}
        if "physical_copy_held" in body:
            sets.append("physical_copy_held = %(pch)s")
            params["pch"] = bool(body["physical_copy_held"])
        if "physical_location" in body:
            loc = (str(body["physical_location"] or "").strip() or None)
            if loc and len(loc) > 300:
                raise bad_request("Too long", {"physical_location": "Too long"})
            sets.append("physical_location = %(loc)s")
            params["loc"] = loc
        if "status" in body:
            st = body["status"]
            if st == "Signed":
                if row["status"] != "Approved":
                    raise conflict("Only an approved document can be marked as signed.", "not_approved")
            elif st == "Draft":
                if row["status"] == "Under review":
                    raise conflict("This document is with a checker.", "under_review")
            else:
                raise bad_request("Status changes to Under review and Approved go through Send for review.",
                                  {"status": "Use Send for review"})
            sets.append("status = %(st)s")
            params["st"] = st
        if not sets:
            raise bad_request("Nothing to change")
        upd = conn.execute(f"UPDATE core.meeting_document SET {', '.join(sets)} WHERE id = %(id)s RETURNING *", params).fetchone()
        return ok({"document": _out_row(conn, upd)})


# ---------------------------------------------------------------- sending the notice (proof of dispatch)
def _ai_settings(request: Request):
    from .ai import settings_of
    return settings_of(request)


@router.post("/meetings/{meeting_id}/notice/prepare")
def notice_prepare(meeting_id: int, request: Request, body: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    """What "Draft notice" would send, for review: subject, covering message (standard, or the AI's when AI is on),
    summary, recipients with their attachments, what blocks sending and what needs an acknowledgement. Sends nothing."""
    with session(request, ctx, readonly=True) as conn:
        mc = _load(conn, ctx, meeting_id, write=True)
        return ok(dispatch.prepare(conn, mc, _ai_settings(request), formats=body.get("formats"),
                                   include_forms=body.get("include_forms", True), ai_cover=body.get("ai_cover", True)))


@router.post("/meetings/{meeting_id}/notice/send")
def notice_send(meeting_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """Send the reviewed notice: one e-mail per recipient with the approved Notice & Agenda attached (and consents /
    acknowledgement forms), recorded per recipient as proof of dispatch. Needs approve=true and the reviewed fingerprint."""
    with session(request, ctx) as conn:
        mc = _load(conn, ctx, meeting_id, write=True)
        return ok(dispatch.send(conn, request.app.state.engine, ctx, _storage(request), request.app.state.settings,
                                _ai_settings(request), mc, body))


@router.get("/meetings/{meeting_id}/notice/dispatches")
def notice_dispatches(meeting_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        readable_company(ctx, _meeting_company(conn, meeting_id))
        return ok({"dispatches": dispatch.dispatches(conn, meeting_id), "recorded": dispatch.has_dispatch_table(conn)})


# ---------------------------------------------------------------- review and versions
def _legacy_for_checks(conn, company_id: int, meeting_id: int) -> tuple[str | None, dict | None]:
    from .. import minutes_service as svc
    m = svc.one(conn, company_id, meeting_id)
    return (m["register"], m) if m else (None, None)


def run_review(conn, mc: ctxmod.MeetingContext | None, text: str) -> list[dict]:
    company = mc.company if mc else None
    meeting = mc.meeting if mc else None
    present = quorum = None
    if mc:
        d = mc.drafter
        present = d.present_count(mc.meeting) if mc.meeting.get("attendance") else None
        quorum = d.cmt_quorum(mc.meeting) if mc.is_committee else d.quorum()
    findings = reviewer.review(text, company, meeting, present=present, quorum=quorum)
    if mc:
        reg, legacy = _legacy_for_checks(conn, mc.company["id"], mc.meeting["id"])
        if reg:
            findings += reviewer.meeting_checks(reg, legacy)
    return findings


@router.post("/meeting-documents/{mdoc_id}/review")
def review_document(mdoc_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    from psycopg.types.json import Jsonb
    with session(request, ctx) as conn:
        row = _mdoc(conn, ctx, mdoc_id)
        mc = _load(conn, ctx, row["meeting_id"])
        _, data = render.document_bytes(conn, _storage(request), row["document_id"])
        findings = run_review(conn, mc, render.html_docx.docx_bytes_text(data))
        if row["company_id"] in ctx.writable:
            conn.execute("UPDATE core.meeting_document SET review_findings = %s WHERE id = %s", (Jsonb(findings), mdoc_id))
    return ok({"findings": findings, "summary": reviewer.summary(findings)})


@router.get("/meeting-documents/{mdoc_id}/diff")
def diff(mdoc_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """Word-level difference: ?from=<version row id>&to=<version row id>; by default the previous version -> this one."""
    q = request.query_params
    with session(request, ctx, readonly=True) as conn:
        row = _mdoc(conn, ctx, mdoc_id)
        sibs = conn.execute(
            """SELECT id, version, document_id FROM core.meeting_document WHERE meeting_id = %s AND doc_kind = %s
                 AND coalesce(directorship_id, 0) = coalesce(%s::bigint, 0) AND coalesce(agenda_item_id, 0) = coalesce(%s::bigint, 0)
                 AND NOT is_archived ORDER BY version""",
            (row["meeting_id"], row["doc_kind"], row["directorship_id"], row["agenda_item_id"])).fetchall()
        by_id = {s["id"]: s for s in sibs}
        try:
            to_id = int(q.get("to") or mdoc_id)
            frm = q.get("from")
            if frm:
                from_id = int(frm)
            else:
                prev = [s for s in sibs if s["version"] < by_id[to_id]["version"]]
                if not prev:
                    raise bad_request("There is no earlier version to compare with.")
                from_id = prev[-1]["id"]
        except (KeyError, ValueError):
            raise bad_request("Choose two versions of the same document.")
        if from_id not in by_id or to_id not in by_id:
            raise bad_request("Choose two versions of the same document.")
        texts = []
        for rid in (from_id, to_id):
            _, data = render.document_bytes(conn, _storage(request), by_id[rid]["document_id"])
            texts.append(render.html_docx.docx_bytes_text(data))
    out = versions.word_diff(*texts)
    out.update({"from": {"id": from_id, "version": by_id[from_id]["version"]}, "to": {"id": to_id, "version": by_id[to_id]["version"]}})
    return ok(out)


@router.post("/meeting-documents/{mdoc_id}/send-for-review")
def send_for_review(mdoc_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """Maker-checker: ask a colleague with write access to this company to approve or return the current version."""
    with session(request, ctx) as conn:
        row = _mdoc(conn, ctx, mdoc_id, write=True)
        if not _is_current(conn, row):
            raise conflict("Only the latest version can be sent for review.", "not_current")
        if row["status"] != "Draft":
            raise conflict(f"This document is {row['status'].lower()}, not a draft.", "not_draft")
        conf = conn.execute("INSERT INTO ops.confirmation (subject_type, subject_id, requested_by) VALUES ('meeting_document', %s, %s) "
                            "RETURNING *", (mdoc_id, ctx.id)).fetchone()
        upd = conn.execute("UPDATE core.meeting_document SET status = 'Under review', review_note = NULL WHERE id = %s RETURNING *",
                           (mdoc_id,)).fetchone()
        return ok({"document": _out_row(conn, upd), "confirmation": conf})


@router.post("/meeting-documents/{mdoc_id}/decision")
def decision(mdoc_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """The checker approves the document or returns it to the maker with a note. The checker cannot be the maker, unless an administrator."""
    choice = body.get("decision")
    if choice not in ("approve", "return"):
        raise bad_request("decision must be approve or return", {"decision": "approve or return"})
    note = (str(body.get("note") or "").strip() or None)
    if choice == "return" and not note:
        raise bad_request("Say what needs to change.", {"note": "Required when returning"})
    with session(request, ctx) as conn:
        row = _mdoc(conn, ctx, mdoc_id, write=True)
        conf = conn.execute("SELECT * FROM ops.confirmation WHERE subject_type = 'meeting_document' AND subject_id = %s "
                            "AND status = 'pending' AND NOT is_archived ORDER BY id DESC LIMIT 1", (mdoc_id,)).fetchone()
        if row["status"] != "Under review" or conf is None:
            raise conflict("This document is not waiting for review.", "not_under_review")
        if not ctx.may_confirm(conf["requested_by"]):
            raise forbidden("A document must be checked by someone other than the person who sent it for review.")
        conn.execute("UPDATE ops.confirmation SET status = %s, confirmed_by = %s, confirmed_at = now() WHERE id = %s",
                     ("confirmed" if choice == "approve" else "rejected", ctx.id, conf["id"]))
        upd = conn.execute("UPDATE core.meeting_document SET status = %s, review_note = %s WHERE id = %s RETURNING *",
                           ("Approved" if choice == "approve" else "Draft", note, mdoc_id)).fetchone()
        return ok({"document": _out_row(conn, upd)})


@router.get("/drafting/reviews")
def review_queue(request: Request, ctx: UserCtx = Depends(current_user)):
    """Documents waiting for a checker, in the companies the user can write to (not the user's own requests)."""
    with session(request, ctx, readonly=True) as conn:
        rows = conn.execute(
            """SELECT md.id, md.meeting_id, md.company_id, md.doc_kind, md.version, md.status, c.name AS company_name,
                      m.meeting_number, m.meeting_date, conf.requested_by, u.name AS requested_by_name, conf.created_at AS sent_at
               FROM core.meeting_document md
               JOIN ops.confirmation conf ON conf.subject_type = 'meeting_document' AND conf.subject_id = md.id
                    AND conf.status = 'pending' AND NOT conf.is_archived
               JOIN core.company c ON c.id = md.company_id JOIN core.meeting m ON m.id = md.meeting_id
               LEFT JOIN core.app_user u ON u.id = conf.requested_by
               WHERE md.status = 'Under review' AND NOT md.is_archived AND md.company_id = ANY(%s::bigint[])
               ORDER BY conf.created_at""", (ctx.writable,)).fetchall()
        placed = conn.execute(
            """SELECT v.id, v.placement_id, v.company_id, v.doc_kind, v.version, v.status, c.name AS company_name, p.reference,
                      a.name AS allottee_name, conf.requested_by, u.name AS requested_by_name, conf.created_at AS sent_at
               FROM core.placement_document v
               JOIN ops.confirmation conf ON conf.subject_type = 'placement_document' AND conf.subject_id = v.id
                    AND conf.status = 'pending' AND NOT conf.is_archived
               JOIN core.company c ON c.id = v.company_id JOIN core.private_placement p ON p.id = v.placement_id AND NOT p.is_archived
               LEFT JOIN core.placement_allottee a ON a.id = v.allottee_id LEFT JOIN core.app_user u ON u.id = conf.requested_by
               WHERE v.status = 'Under review' AND NOT v.is_archived AND v.company_id = ANY(%s::bigint[])
               ORDER BY conf.created_at""", (ctx.writable,)).fetchall()
        posting = conn.execute(
            """SELECT p.id AS placement_id, p.company_id, c.name AS company_name, p.reference, conf.requested_by, u.name AS requested_by_name, conf.created_at AS sent_at
               FROM ops.confirmation conf JOIN core.private_placement p ON p.id = conf.subject_id AND NOT p.is_archived
               JOIN core.company c ON c.id = p.company_id LEFT JOIN core.app_user u ON u.id = conf.requested_by
               WHERE conf.subject_type = 'placement_allotment' AND conf.status = 'pending' AND NOT conf.is_archived AND p.company_id = ANY(%s::bigint[])
               ORDER BY conf.created_at""", (ctx.writable,)).fetchall()
        updates = record_updates.queue(conn, request.app.state.engine, ctx)
    return ok({"updates": updates, "postings": [dict(r, mine=r["requested_by"] == ctx.id) for r in posting],
               "placements": [dict(r, label=PLACEMENT_KINDS[r["doc_kind"]], mine=r["requested_by"] == ctx.id) for r in placed],
               "reviews": [dict(r, label=render.LABELS[r["doc_kind"]], mine=r["requested_by"] == ctx.id) for r in rows]})


# ---------------------------------------------------------------- use as template / update a pack
@router.post("/meeting-documents/{mdoc_id}/apply-template")
def apply_template(mdoc_id: int, request: Request, file: UploadFile = File(...), pairs: str | None = Form(None),
                   source_meeting_id: int | None = Form(None), ctx: UserCtx = Depends(current_user)):
    """Without `pairs`: read the uploaded sample (another meeting's document, or a whole pack) and propose every
    replacement for review. With `pairs` (the reviewed JSON list of {old, new}): apply them inside the Word file,
    keeping its formatting, and save the result as the next version of this document."""
    name, data = _read_upload(file)
    with session(request, ctx) as conn:
        row = _mdoc(conn, ctx, mdoc_id, write=True)
        mc = _load(conn, ctx, row["meeting_id"], write=True)
        text = render.html_docx.docx_bytes_text(data)
        if pairs is None:
            m, d = mc.meeting, mc.drafter
            proposed = template_apply.template_pairs(text, mc.company, m, d.regd_of(m))
            if source_meeting_id:
                src = _load(conn, ctx, int(source_meeting_id))
                a = template_apply.meeting_values(src.company, src.meeting, src.drafter.ordinal_meeting(src.meeting),
                                                  src.drafter.director_name(src.meeting.get("chairmanId")))
                b = template_apply.meeting_values(mc.company, m, d.ordinal_meeting(m), d.director_name(m.get("chairmanId")))
                seen = {p["old"] for p in proposed}
                proposed += [p for p in template_apply.meeting_pairs(a, b) if p["old"] not in seen]
            for p in proposed:
                p["found"] = text.count(p["old"])
            return ok({"pairs": proposed, "detected_kind": template_apply.detect_kind(text, name),
                       "document_kind": row["doc_kind"], "filename": name})
        try:
            chosen = [p for p in json.loads(pairs) if isinstance(p, dict) and str(p.get("old") or "").strip()]
        except (ValueError, TypeError):
            raise bad_request("pairs must be a JSON list of {old, new}")
        if not chosen:
            raise bad_request("Keep at least one replacement.")
        out, count = docx_replace.docx_replace(data, [{"old": str(p["old"]), "new": str(p.get("new") or "")} for p in chosen])
        new = render.record_version(conn, request.app.state.engine, ctx, _storage(request), mc, row["doc_kind"], out,
                                    directorship_id=row["directorship_id"], agenda_item_id=row["agenda_item_id"], origin="template")
        return ok({"document": _out_row(conn, new), "replacements": count}, 201)


# ---------------------------------------------------------------- agenda: standard / pre-AGM / CSR items, conflicts
def _to_client(items: list[dict]) -> list[dict]:
    return [{"id": a.get("id"), "title": a.get("text") or "", "type": a.get("item_type") or "Routine",
             "section": a.get("section_ref") or "", "preamble": "", "noticePreamble": a.get("notice_preamble") or "",
             "minutesPreamble": a.get("minutes_preamble") or "", "resolution": a.get("resolution_text") or "",
             "resolutionTables": a.get("resolution_tables") or [], "resolution_id": a.get("resolution_id"),
             "_row": a} for a in items or []]


def _from_client(items: list[dict]) -> list[dict]:
    out = []
    for a in items:
        base = dict(a.get("_row") or {"reg30": "NA", "forms": "", "docs": "", "comments": ""})
        base.update({"id": a.get("id"), "text": a.get("title"), "item_type": a.get("type") or "Routine",
                     "section_ref": a.get("section") or base.get("section_ref") or "",
                     "notice_preamble": a.get("noticePreamble") or a.get("preamble") or "",
                     "minutes_preamble": a.get("minutesPreamble") or a.get("preamble") or "",
                     "resolution_text": a.get("resolution") or "", "resolution_tables": a.get("resolutionTables") or [],
                     "resolution_id": a.get("resolution_id")})
        base.setdefault("reg30", "NA")
        out.append(base)
    return out


def _draft_meeting(conn, ctx: UserCtx, meeting_id: int, body: dict) -> tuple[dict, list[dict], dict, bool]:
    """(the meeting being edited, its company's board meetings, company, is-committee) - saved or not yet saved."""
    if meeting_id:
        cid = _meeting_company(conn, meeting_id)
    else:
        try:
            cid = int(body.get("company_id"))
        except (TypeError, ValueError):
            raise bad_request("company_id is required for a meeting that is not saved yet", {"company_id": "Required"})
    readable_company(ctx, cid)
    meetings = [ctxmod._meeting_shape(r) for r in conn.execute(ctxmod.MEETINGS_SQL, (cid,)).fetchall()]
    m = next((x for x in meetings if x["id"] == meeting_id), None) if meeting_id else None
    register = body.get("register") or ""
    if m is None:
        m = {"id": 0, "kind": "Committee" if register not in ("", "board") else None, "agenda": []}
        meetings.append(m)
    if body.get("meeting_date"):
        m["date"] = str(body["meeting_date"])[:10]
    if "meeting_number" in body:
        m["number"] = body.get("meeting_number") or ""
    company = ctxmod.company_shape(conn, cid, None)
    committee = m.get("kind") == "Committee" or (register not in ("", "board"))
    board = [x for x in meetings if x.get("kind") != "Committee"]
    return m, board, company, committee


@router.post("/meetings/{meeting_id}/agenda/standard-items")
def standard_items(meeting_id: int, request: Request, body: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    """The firm's standard items added to the agenda being edited (not saved: the form saves). Items already on the
    agenda are not added twice; the disclosure-of-interest item only at the first Board meeting of the year.
    body: {agenda: [...form rows...], company_id, register, meeting_date, meeting_number} (company etc. for an unsaved meeting)."""
    with session(request, ctx, readonly=True) as conn:
        m, board, _, committee = _draft_meeting(conn, ctx, meeting_id, body)
    m["agenda"] = _to_client(body.get("agenda") or [])
    res = rules.add_committee_general_agenda(m) if committee else rules.add_general_agenda(m, board)
    return ok({"agenda": _from_client(m["agenda"]), **res})


@router.post("/meetings/{meeting_id}/agenda/pre-agm-items")
def pre_agm_items(meeting_id: int, request: Request, body: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        m, _, company, committee = _draft_meeting(conn, ctx, meeting_id, body)
    if committee:
        raise bad_request("Pre-AGM items belong to a Board meeting.")
    m["agenda"] = _to_client(body.get("agenda") or [])
    res = rules.add_pre_agm_agenda(m, company.get("csrApplicable", False))
    return ok({"agenda": _from_client(m["agenda"]), **res})


@router.post("/meetings/{meeting_id}/agenda/csr-items")
def csr_items(meeting_id: int, request: Request, body: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    """The CSR Committee business pack (Sec 135 / CSR Rules), from the library's CSR Committee items."""
    with session(request, ctx, readonly=True) as conn:
        m, _, _, committee = _draft_meeting(conn, ctx, meeting_id, body)
        lib = conn.execute("SELECT id, title, kind AS type, notice_preamble, minutes_preamble, body, resolution_tables "
                           "FROM core.model_resolution WHERE category = 'CSR Committee' AND is_builtin AND NOT is_archived "
                           "ORDER BY id").fetchall()
    if not committee:
        raise bad_request("The CSR pack belongs to a CSR Committee meeting.")
    items = [{"id": r["id"], "title": r["title"], "type": r["type"], "noticePreamble": r["notice_preamble"] or "",
              "minutesPreamble": r["minutes_preamble"] or "", "body": r["body"] or "", "tables": r["resolution_tables"] or []}
             for r in lib] or None
    m["agenda"] = _to_client(body.get("agenda") or [])
    res = rules.add_csr_agenda(m, items)
    return ok({"agenda": _from_client(m["agenda"]), **res})


@router.get("/meetings/{meeting_id}/conflicts")
def conflicts_saved(meeting_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        readable_company(ctx, _meeting_company(conn, meeting_id))
        items = ctxmod.agenda_items(conn, meeting_id)
    return ok({"warnings": rules.detect_conflicts(items)})


@router.post("/meetings/{meeting_id}/conflicts")
def conflicts_draft(meeting_id: int, request: Request, body: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    """The same warnings for the agenda being edited (body: {agenda: [...form rows...]})."""
    if meeting_id:
        with session(request, ctx, readonly=True) as conn:
            readable_company(ctx, _meeting_company(conn, meeting_id))
    return ok({"warnings": rules.detect_conflicts(_to_client(body.get("agenda") or []))})


@router.get("/resolutions/{resolution_id}/agenda-item")
def resolution_as_agenda_item(resolution_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """What an agenda row receives when this library resolution is inserted (both preambles, resolution, tables)."""
    if not ctx.is_staff:
        raise forbidden("The resolution library is for BMP staff")
    with session(request, ctx, readonly=True) as conn:
        return ok({"item": to_agenda_item(get_resolution(conn, resolution_id))})


# ---------------------------------------------------------------- search
@router.get("/drafting/search")
def search(q: str, request: Request, ctx: UserCtx = Depends(current_user)):
    """Meetings and agenda text across the companies the user can see (top-bar search)."""
    q = (q or "").strip()
    if len(q) < 2:
        return ok({"results": []})
    like = f"%{q.lower()}%"
    with session(request, ctx, readonly=True) as conn:
        rows = conn.execute(
            """SELECT DISTINCT ON (m.id) m.id AS meeting_id, m.company_id, c.name AS company_name, m.meeting_number, m.meeting_date,
                      lt.code AS type_code, k.name AS committee_name,
                      (SELECT a.text FROM core.meeting_agenda_item a WHERE a.meeting_id = m.id AND NOT a.is_archived
                         AND (lower(a.text) LIKE %(l)s OR lower(coalesce(a.resolution_text, '')) LIKE %(l)s
                              OR lower(coalesce(a.minutes_preamble, '')) LIKE %(l)s) ORDER BY a.item_no LIMIT 1) AS matched_item
               FROM core.meeting m JOIN core.company c ON c.id = m.company_id
               JOIN core.lookup_value lt ON lt.id = m.meeting_type_id LEFT JOIN core.committee k ON k.id = m.committee_id
               WHERE NOT m.is_archived AND m.company_id = ANY(%(ids)s::bigint[])
                 AND (lower(coalesce(m.meeting_number, '')) LIKE %(l)s OR lower(c.name) LIKE %(l)s OR lower(coalesce(m.venue, '')) LIKE %(l)s
                      OR lower(coalesce(m.remarks, '')) LIKE %(l)s
                      OR EXISTS (SELECT 1 FROM core.meeting_agenda_item a WHERE a.meeting_id = m.id AND NOT a.is_archived
                                 AND (lower(a.text) LIKE %(l)s OR lower(coalesce(a.resolution_text, '')) LIKE %(l)s
                                      OR lower(coalesce(a.minutes_preamble, '')) LIKE %(l)s)))
               ORDER BY m.id DESC LIMIT 40""", {"l": like, "ids": ctx.readable}).fetchall()
    from .. import minutes_service as svc
    out = []
    for r in sorted(rows, key=lambda x: x["meeting_date"], reverse=True):
        out.append({**r, "register": svc.register_of(r["type_code"], r["committee_name"]), "fy": svc.fy_of(r["meeting_date"])})
    return ok({"results": [r for r in out if r["register"]]})


@router.get("/drafting/kinds")
def kinds(ctx: UserCtx = Depends(current_user)):
    return ok({"kinds": [{"key": k, "label": render.LABELS[k], "committee_only": k in render.COMMITTEE_ONLY,
                          "letterhead": k in render.LETTERHEAD_KINDS} for k in render.KINDS],
               "statuses": list(render.STATUSES), "today": date.today().isoformat()})

