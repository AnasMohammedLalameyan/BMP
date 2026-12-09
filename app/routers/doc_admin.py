"""Drafting set-up for the Activities Dashboard: Word templates and typography / standard wording (firm-wide: staff
read, administrators change), a client's letterhead and saved venues, Import from MCA, the Compliance Calendar and the
standalone Document Reviewer."""
from __future__ import annotations

import io
from dataclasses import replace
from datetime import date, timedelta

from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile
from psycopg.types.json import Jsonb
from starlette.responses import Response

from .. import mca_import
from ..access import UserCtx
from ..deps import admin_user, current_user, privileged_session, readable_company, session, writable_company
from ..errors import ApiError, bad_request, forbidden, not_found
from ..responses import ok
from ..drafting import context as ctxmod
from ..drafting import docx_merge, render, reviewer
from ..drafting.generators import venue_list, venue_worth_saving
from ..drafting.tokens import BLOCK_TOKENS, DESCRIPTIONS
from ..drafting.wording import DEFAULT_WORDING, FONTS, SIZES, SPACINGS, WORDING_FIELDS, clean_overrides, load_settings
from .drafting import run_review

router = APIRouter(tags=["drafting-admin"])
IMAGE_TYPES = (".png", ".jpg", ".jpeg", ".gif")
IMG_MIME = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif"}
MAX_FILE = 10 * 1024 * 1024


def staff(ctx: UserCtx = Depends(current_user)) -> UserCtx:
    if not ctx.is_staff:
        raise forbidden("This is for BMP staff")
    return ctx


def _read(file: UploadFile, kinds: tuple, limit: int = MAX_FILE) -> tuple[str, bytes]:
    name = (file.filename or "").strip()
    if not name.lower().endswith(kinds):
        raise bad_request("Please upload a " + " / ".join(kinds) + " file.", {"file": "File type not accepted"})
    data = file.file.read(limit + 1)
    if not data:
        raise bad_request("The file is empty.", {"file": "Empty file"})
    if len(data) > limit:
        raise ApiError(413, "too_large", f"The file is larger than {limit // (1024 * 1024)} MB.")
    return name, data


# ---------------------------------------------------------------- Word templates
TEMPLATE_KINDS = [k for k in render.KINDS if k != "pack"]


@router.get("/doc-templates")
def templates(request: Request, ctx: UserCtx = Depends(staff)):
    with session(request, ctx, readonly=True) as conn:
        rows = conn.execute("SELECT t.*, u.name AS uploaded_by_name FROM core.doc_template t LEFT JOIN core.app_user u ON u.id = t.uploaded_by "
                            "WHERE NOT t.is_archived ORDER BY t.doc_kind, t.applies_to, t.version DESC").fetchall()
    out = []
    for applies in ("board", "committee"):
        for kind in TEMPLATE_KINDS:
            if applies == "board" and kind in render.COMMITTEE_ONLY:
                continue
            vs = [dict(r) for r in rows if r["doc_kind"] == kind and r["applies_to"] == applies]
            out.append({"doc_kind": kind, "applies_to": applies, "label": render.LABELS[kind],
                        "active": next((v for v in vs if v["is_active"]), None), "versions": vs})
    tokens = [{"token": k, "description": v, "block": k in BLOCK_TOKENS} for k, v in DESCRIPTIONS.items()]
    return ok({"templates": out, "tokens": tokens, "can_edit": ctx.is_admin})


@router.get("/doc-templates/default/{applies_to}/{kind}/download")
def default_template(applies_to: str, kind: str, ctx: UserCtx = Depends(staff)):
    if applies_to not in ("board", "committee") or kind not in TEMPLATE_KINDS:
        raise not_found("Template")
    data = render.default_template_bytes(kind, applies_to == "committee")
    name = f"Default template - {render.LABELS[kind]} ({applies_to}).docx"
    return Response(data, media_type=render.DOCX_MIME, headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/doc-templates/{template_id}/download")
def template_download(template_id: int, request: Request, ctx: UserCtx = Depends(staff)):
    with session(request, ctx, readonly=True) as conn:
        t = conn.execute("SELECT * FROM core.doc_template WHERE id = %s AND NOT is_archived", (template_id,)).fetchone()
    if t is None:
        raise not_found("Template")
    data = render.read_file(request.app.state.settings.storage_dir, t["storage_path"], t["sha256"])
    return Response(data, media_type=render.DOCX_MIME, headers={"Content-Disposition": f'attachment; filename="{t["filename"]}"'})


@router.post("/doc-templates")
def template_upload(request: Request, doc_kind: str = Form(...), applies_to: str = Form("board"), note: str | None = Form(None),
                    file: UploadFile = File(...), ctx: UserCtx = Depends(admin_user)):
    """A new version of the firm template for a document kind; it becomes the active one at once."""
    if doc_kind not in TEMPLATE_KINDS or applies_to not in ("board", "committee"):
        raise bad_request("Unknown document kind", {"doc_kind": "Unknown"})
    if applies_to == "board" and doc_kind in render.COMMITTEE_ONLY:
        raise bad_request("Acknowledgements are committee documents.", {"applies_to": "Use committee"})
    name, data = _read(file, (".docx",))
    used = render.check_template(data)
    relative, sha = render.store_file(request.app.state.settings.storage_dir, "_firm/templates", name, data)
    with session(request, ctx) as conn:
        version = conn.execute("SELECT coalesce(max(version), 0) + 1 AS v FROM core.doc_template WHERE doc_kind = %s AND applies_to = %s",
                               (doc_kind, applies_to)).fetchone()["v"]
        conn.execute("UPDATE core.doc_template SET is_active = false WHERE doc_kind = %s AND applies_to = %s AND is_active",
                     (doc_kind, applies_to))
        row = conn.execute("""INSERT INTO core.doc_template (doc_kind, applies_to, version, is_active, filename, storage_path, sha256,
                                                               note, uploaded_by)
                              VALUES (%s, %s, %s, true, %s, %s, %s, %s, %s) RETURNING *""",
                           (doc_kind, applies_to, version, name, relative, sha, (note or "").strip() or None, ctx.id)).fetchone()
    return ok({"template": row, "tokens_used": used}, 201)


@router.post("/doc-templates/{template_id}/activate")
def template_activate(template_id: int, request: Request, ctx: UserCtx = Depends(admin_user)):
    with session(request, ctx) as conn:
        t = conn.execute("SELECT * FROM core.doc_template WHERE id = %s AND NOT is_archived", (template_id,)).fetchone()
        if t is None:
            raise not_found("Template")
        conn.execute("UPDATE core.doc_template SET is_active = false WHERE doc_kind = %s AND applies_to = %s AND is_active AND id <> %s",
                     (t["doc_kind"], t["applies_to"], template_id))
        row = conn.execute("UPDATE core.doc_template SET is_active = true WHERE id = %s RETURNING *", (template_id,)).fetchone()
    return ok({"template": row})


@router.post("/doc-templates/{applies_to}/{kind}/use-default")
def template_use_default(applies_to: str, kind: str, request: Request, ctx: UserCtx = Depends(admin_user)):
    """Stop using an uploaded template: the built-in default is used on the next Generate (versions are kept)."""
    with session(request, ctx) as conn:
        conn.execute("UPDATE core.doc_template SET is_active = false WHERE doc_kind = %s AND applies_to = %s AND is_active",
                     (kind, applies_to))
    return ok({"doc_kind": kind, "applies_to": applies_to, "active": None})


# ---------------------------------------------------------------- typography and standard wording
@router.get("/doc-settings")
def settings_get(request: Request, ctx: UserCtx = Depends(staff)):
    with session(request, ctx, readonly=True) as conn:
        s = load_settings(conn)
    wording = [{"key": k, "label": label, "default": DEFAULT_WORDING[k], "value": s["wording"].get(k) or DEFAULT_WORDING[k],
                "customised": k in s["wording"]} for k, label in WORDING_FIELDS]
    return ok({"settings": {k: v for k, v in s.items() if k != "wording"}, "wording": wording,
               "choices": {"fonts": FONTS, "sizes": SIZES, "spacings": SPACINGS}, "can_edit": ctx.is_admin})


@router.put("/doc-settings")
def settings_put(request: Request, body: dict = Body(...), ctx: UserCtx = Depends(admin_user)):
    errors = {}
    vals = {}
    if "font" in body:
        if body["font"] not in FONTS:
            errors["font"] = "Choose a listed font"
        vals["font"] = body["font"]
    for k, lo, hi in (("font_size", 8, 16), ("line_spacing", 1, 3), ("margin_mm", 5, 40)):
        if k in body:
            try:
                v = float(body[k])
                if not lo <= v <= hi:
                    raise ValueError
                vals[k] = v
            except (TypeError, ValueError):
                errors[k] = f"Between {lo} and {hi}"
    if "signing_place" in body:
        place = str(body["signing_place"] or "").strip()
        if not place or len(place) > 100:
            errors["signing_place"] = "Required (up to 100 characters)"
        vals["signing_place"] = place
    if "wording" in body:
        if not isinstance(body["wording"], dict):
            errors["wording"] = "An object of clauses"
        else:
            vals["wording"] = Jsonb(clean_overrides(body["wording"]))
    if errors:
        raise bad_request("Please correct the highlighted fields.", errors)
    if not vals:
        raise bad_request("Nothing to change")
    with session(request, ctx) as conn:
        if conn.execute("SELECT 1 FROM core.doc_settings WHERE NOT is_archived").fetchone() is None:
            conn.execute("INSERT INTO core.doc_settings (singleton) VALUES (true) ON CONFLICT (singleton) DO NOTHING")
        sets = ", ".join(f"{k} = %({k})s" for k in vals)
        conn.execute(f"UPDATE core.doc_settings SET {sets} WHERE singleton", vals)
    return settings_get(request, ctx)


# ---------------------------------------------------------------- letterhead
def _letterhead_row(conn, company_id: int):
    return conn.execute("SELECT * FROM core.company_letterhead WHERE company_id = %s AND NOT is_archived", (company_id,)).fetchone()


@router.get("/companies/{company_id}/letterhead")
def letterhead_get(company_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    readable_company(ctx, company_id)
    with session(request, ctx, readonly=True) as conn:
        row = _letterhead_row(conn, company_id)
        docs = {}
        for col in ("header_document_id", "footer_document_id", "docx_document_id"):
            if row and row[col]:
                docs[col] = conn.execute("SELECT id, filename, created_at FROM core.document WHERE id = %s", (row[col],)).fetchone()
    return ok({"letterhead": row, "documents": docs, "applies_to": sorted(render.LETTERHEAD_KINDS),
               "can_edit": company_id in ctx.writable})


@router.get("/companies/{company_id}/letterhead/{which}")
def letterhead_image(company_id: int, which: str, request: Request, ctx: UserCtx = Depends(current_user)):
    if which not in ("header", "footer"):
        raise not_found("Image")
    readable_company(ctx, company_id)
    storage = request.app.state.settings.storage_dir
    with session(request, ctx, readonly=True) as conn:
        lh = render.letterhead(conn, storage, company_id)
    data = lh.get(which)
    if not data and lh.get("docx"):
        header, footer = docx_merge.letterhead_from_docx(lh["docx"])
        data = header if which == "header" else footer
    if not data:
        raise not_found("Image")
    kind = "png" if data[:4] == b"\x89PNG" else "gif" if data[:3] == b"GIF" else "jpeg"
    return Response(data, media_type=IMG_MIME[kind])


@router.put("/companies/{company_id}/letterhead")
def letterhead_put(company_id: int, request: Request, header: UploadFile | None = File(None), footer: UploadFile | None = File(None),
                   docx: UploadFile | None = File(None), clear: str | None = Form(None), ctx: UserCtx = Depends(current_user)):
    """Header / footer images, or a Word file whose header and footer are copied into generated documents.
    clear=header|footer|docx|all removes that part (the files stay on record)."""
    writable_company(ctx, company_id)
    storage = request.app.state.settings.storage_dir
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        row = _letterhead_row(conn, company_id)
        vals = {}
        for field, upload, kinds, code in (("header_document_id", header, IMAGE_TYPES, "LETTERHEAD_HEADER"),
                                           ("footer_document_id", footer, IMAGE_TYPES, "LETTERHEAD_FOOTER"),
                                           ("docx_document_id", docx, (".docx",), "LETTERHEAD_DOCX")):
            if upload is not None and upload.filename:
                name, data = _read(upload, kinds)
                if field == "docx_document_id":
                    from docx import Document
                    try:
                        d = Document(io.BytesIO(data))
                    except Exception:                                       # noqa: BLE001
                        raise bad_request("This Word file could not be opened.", {"docx": "Not a .docx"})
                    s0 = d.sections[0]
                    if s0.header.is_linked_to_previous and s0.footer.is_linked_to_previous:
                        raise bad_request("This Word file has no header or footer to use as a letterhead.", {"docx": "No header/footer"})
                mime = "application/octet-stream" if field != "docx_document_id" else render.DOCX_MIME
                doc = render.save_company_document(conn, engine, ctx, storage, company_id, name, data, code, mime)
                vals[field] = doc["id"]
        for part in ("header", "footer", "docx"):
            if clear in (part, "all"):
                vals[f"{part}_document_id"] = None
        if not vals:
            raise bad_request("Upload a header or footer image, a Word letterhead, or say what to clear.")
        if row is None:
            row = engine.create(conn, "company_letterhead", ctx, {"company_id": company_id, **vals})
        else:
            row = engine.update(conn, "company_letterhead", ctx, str(row["id"]), vals)
    return letterhead_get(company_id, request, ctx)


# ---------------------------------------------------------------- saved venues
@router.get("/companies/{company_id}/venues")
def venues(company_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    readable_company(ctx, company_id)
    with session(request, ctx, readonly=True) as conn:
        regd = (conn.execute("SELECT registered_address FROM core.company WHERE id = %s", (company_id,)).fetchone() or {}).get("registered_address") or ""
        rows = conn.execute("SELECT venue FROM core.company_venue WHERE company_id = %s AND NOT is_archived ORDER BY id",
                            (company_id,)).fetchall()
        used = conn.execute("SELECT DISTINCT venue FROM core.meeting WHERE company_id = %s AND NOT is_archived AND venue IS NOT NULL",
                            (company_id,)).fetchall()
    return ok({"registered_office": regd, "venues": venue_list(regd, [r["venue"] for r in rows] + [r["venue"] for r in used])})


@router.post("/companies/{company_id}/venues")
def venue_add(company_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    writable_company(ctx, company_id)
    with session(request, ctx) as conn:
        regd = (conn.execute("SELECT registered_address FROM core.company WHERE id = %s", (company_id,)).fetchone() or {}).get("registered_address") or ""
        known = [r["venue"] for r in conn.execute("SELECT venue FROM core.company_venue WHERE company_id = %s AND NOT is_archived",
                                                  (company_id,)).fetchall()]
        v = venue_worth_saving(regd, known, body.get("venue"))
        if v:
            request.app.state.engine.create(conn, "company_venue", ctx, {"company_id": company_id, "venue": v[:500]})
    return venues(company_id, request, ctx)


# ---------------------------------------------------------------- Import from MCA
@router.post("/companies/import-mca")
def mca_read(request: Request, file: UploadFile | None = File(None), text: str | None = Form(None), ctx: UserCtx = Depends(admin_user)):
    """Read an MCA 'View Company Master Data' PDF / Word / text for review. Saves nothing."""
    if file is not None and file.filename:
        name, data = _read(file, (".pdf", ".docx", ".txt"), 20 * 1024 * 1024)
        body, _ = render.text_of(data, name)
    elif text and text.strip():
        body = text
    else:
        raise bad_request("Upload the MCA master data (PDF) or paste its text.", {"file": "Required"})
    parsed = mca_import.parse(body)
    with session(request, ctx, readonly=True) as conn:
        cin = parsed["company"].get("cin")
        existing = conn.execute("SELECT id, name FROM core.company WHERE cin = %s", (cin,)).fetchone() if cin else None
    missing = [k for k in ("cin", "name", "date_of_incorporation", "registered_address", "email") if not parsed["company"].get(k)]
    return ok({**parsed, "missing": missing, "existing_company": existing})


@router.post("/companies/import-mca/save")
def mca_save(request: Request, body: dict = Body(...), ctx: UserCtx = Depends(admin_user)):
    """Onboard the reviewed company and its directors (as POST /companies does, on the privileged connection), and
    give the importing administrator access to it."""
    c = body.get("company") or {}
    errors = {}
    if not str(c.get("cin") or "").strip() or len(str(c.get("cin")).strip()) != 21:
        errors["company.cin"] = "A 21-character CIN"
    if not str(c.get("name") or "").strip():
        errors["company.name"] = "Required"
    if not str(c.get("date_of_incorporation") or "").strip():
        errors["company.date_of_incorporation"] = "Required"
    if errors:
        raise bad_request("Please correct the highlighted fields.", errors)
    engine = request.app.state.engine
    with privileged_session(request, ctx) as conn:
        priv = replace(ctx, privileged=True)
        payload = {"cin": c["cin"].strip().upper(), "name": c["name"].strip(), "date_of_incorporation": c["date_of_incorporation"],
                   "registered_address": c.get("registered_address") or None, "email": c.get("email") or None,
                   "roc": c.get("roc") or None, "is_listed": bool(c.get("is_listed"))}
        if c.get("category"):
            cat = conn.execute("SELECT lv.id FROM core.lookup_value lv JOIN core.lookup_list ll ON ll.id = lv.list_id "
                               "WHERE ll.code = 'COMPANY_CATEGORY' AND lower(lv.label) LIKE %s LIMIT 1",
                               (str(c["category"]).lower() + "%",)).fetchone()
            if cat:
                payload["category_id"] = cat["id"]
        company = engine.create(conn, "company", priv, payload)
        conn.execute("INSERT INTO core.user_company_access (user_id, company_id, access_level) VALUES (%s, %s, 'admin')",
                     (ctx.id, company["id"]))
        added = []
        for d in body.get("directors") or []:
            if not d.get("apply", True) or not str(d.get("name") or "").strip():
                continue
            din = str(d.get("din") or "").strip() or None
            person = conn.execute("SELECT id FROM core.director WHERE din = %s", (din,)).fetchone() if din else None
            if person is None:
                person = engine.create(conn, "director", priv, {"full_name": d["name"].strip(), "din": din,
                                                                 "pan": (str(d.get("pan") or "").strip() or None)})
            start = d.get("appointed_on") or c["date_of_incorporation"]
            ds = engine.create(conn, "directorship", priv, {"company_id": company["id"], "director_id": person["id"], "start_date": start})
            desig = conn.execute("SELECT lv.id FROM core.lookup_value lv JOIN core.lookup_list ll ON ll.id = lv.list_id "
                                 "WHERE ll.code = 'DESIGNATION' AND lower(lv.label) = lower(%s) LIMIT 1",
                                 (d.get("designation") or "Director",)).fetchone()
            if desig:
                engine.create(conn, "directorship_role", priv, {"directorship_id": ds["id"], "designation_id": desig["id"], "start_date": start})
            added.append({"name": d["name"], "directorship_id": ds["id"]})
    return ok({"company": company, "directors": added}, 201)


# ---------------------------------------------------------------- Compliance Calendar
@router.get("/calendar")
def calendar(request: Request, ctx: UserCtx = Depends(current_user), company_id: int | None = None):
    """Meetings and their notice, draft-minutes, signing and next-meeting dates (v_meeting_deadlines), across the
    companies the user can see (or one company). ?from=YYYY-MM-DD&to=YYYY-MM-DD, default this month +/- one."""
    q = request.query_params
    today = date.today()
    try:
        start = date.fromisoformat(q.get("from")) if q.get("from") else (today.replace(day=1) - timedelta(days=31))
        end = date.fromisoformat(q.get("to")) if q.get("to") else (today.replace(day=1) + timedelta(days=62))
    except ValueError:
        raise bad_request("Dates as YYYY-MM-DD", {"from": "YYYY-MM-DD"})
    ids = ctx.readable
    if company_id is not None:
        readable_company(ctx, company_id)
        ids = [company_id]
    from .. import minutes_service as svc
    with session(request, ctx, readonly=True) as conn:
        rows = conn.execute(
            """SELECT * FROM core.v_meeting_deadlines WHERE company_id = ANY(%(ids)s::bigint[]) AND status <> 'cancelled'
                 AND (meeting_date BETWEEN %(s)s AND %(e)s OR notice_due BETWEEN %(s)s AND %(e)s
                      OR draft_minutes_due BETWEEN %(s)s AND %(e)s OR signing_due BETWEEN %(s)s AND %(e)s
                      OR next_meeting_due BETWEEN %(s)s AND %(e)s)
               ORDER BY meeting_date""", {"ids": ids, "s": start, "e": end}).fetchall()
        last_board = {r["company_id"]: r["meeting_date"] for r in conn.execute(
            "SELECT company_id, max(meeting_date) AS meeting_date FROM core.v_meeting_deadlines WHERE company_id = ANY(%s::bigint[]) "
            "AND meeting_type_code = 'BOARD' AND status <> 'cancelled' GROUP BY company_id", (ids,)).fetchall()}
    events = []
    for r in rows:
        reg = svc.register_of(r["meeting_type_code"], r["committee_name"])
        label = r["committee_name"] or "Board meeting"
        base = {"meeting_id": r["meeting_id"], "company_id": r["company_id"], "company": r["company_name"], "register": reg,
                "fy": svc.fy_of(r["meeting_date"]), "number": r["meeting_number"], "meeting_date": r["meeting_date"]}
        events.append({**base, "kind": "meeting", "date": r["meeting_date"], "label": f"{label} {r['meeting_number'] or ''}".strip()})
        if not r["notice_date"] and r["meeting_date"] >= today:
            events.append({**base, "kind": "notice_due", "date": r["notice_due"], "label": f"Issue notice: {label}"})
        if not r["draft_circulated_on"]:
            events.append({**base, "kind": "draft_minutes_due", "date": r["draft_minutes_due"], "label": f"Circulate draft minutes: {label}"})
        if not r["signing_date"]:
            events.append({**base, "kind": "signing_due", "date": r["signing_due"], "label": f"Sign minutes: {label}"})
        if r["next_meeting_due"] and last_board.get(r["company_id"]) == r["meeting_date"]:
            events.append({**base, "kind": "next_meeting_due", "date": r["next_meeting_due"], "label": "Next Board meeting due"})
    events = [e for e in events if start <= e["date"] <= end]
    events.sort(key=lambda e: (e["date"], e["company"] or ""))
    return ok({"from": start, "to": end, "events": events})


# ---------------------------------------------------------------- standalone Document Reviewer
@router.post("/review")
def review_upload(request: Request, file: UploadFile = File(...), company_id: int | None = Form(None),
                  meeting_id: int | None = Form(None), ctx: UserCtx = Depends(current_user)):
    """Review any uploaded document (read in memory, never stored), optionally against a company and meeting."""
    name, data = _read(file, (".docx", ".pdf", ".txt", ".jpg", ".jpeg", ".png", ".tif", ".tiff"), 20 * 1024 * 1024)
    text, used_ocr = render.text_of(data, name)
    with session(request, ctx, readonly=True) as conn:
        mc = None
        if meeting_id:
            row = conn.execute("SELECT company_id FROM core.meeting WHERE id = %s AND NOT is_archived", (meeting_id,)).fetchone()
            if row is None:
                raise not_found("Meeting")
            readable_company(ctx, row["company_id"])
            mc = ctxmod.load(conn, meeting_id)
        findings = run_review(conn, mc, text)
        if mc is None and company_id:
            readable_company(ctx, company_id)
            comp = conn.execute("SELECT name, cin FROM core.company WHERE id = %s", (company_id,)).fetchone()
            findings = reviewer.review(text, dict(comp) if comp else None, None)
    return ok({"findings": findings, "summary": reviewer.summary(findings), "filename": name, "ocr": used_ocr})
