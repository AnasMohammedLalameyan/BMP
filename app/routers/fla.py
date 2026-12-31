"""FLA Return (Activities Dashboard): RBI's yearly return on foreign liabilities and assets. The work is in app/fla."""
from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, Body, Depends, File, Form, Query, Request, UploadFile
from psycopg.types.json import Jsonb
from starlette.responses import Response

from ..access import UserCtx
from ..deps import current_user, privileged_session, readable_company, session, writable_company
from ..drafting import render
from ..drafting.pdf import PdfUnavailable, docx_to_pdf
from ..errors import ApiError, bad_request, conflict
from ..fla import form, imports, letters, papers, service, statements, workbook
from ..responses import ok
from .drafting import _read_upload
from .placement_records import XLSX

router = APIRouter(tags=["fla return"])
GUIDANCE = json.loads((Path(__file__).parent.parent / "fla" / "guidance.json").read_text(encoding="utf-8"))


def _detail(conn, request: Request, ctx: UserCtx, return_id: int) -> dict:
    row = service.load(conn, request.app.state.engine, ctx, return_id)
    have, out = imports.files(conn, row), service.detail(conn, ctx, row)
    company = conn.execute("SELECT * FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
    return {**out, "letters": letters.view(row, company, service.today(conn)), "papers": papers.of(conn, return_id), "sources": imports.sources(have, row, out["parties"]), "files": [{**{k: v for k, v in f.items() if k != "applied"}, "figures": len(f["applied"])} for f in reversed(have)]}


@router.get("/fla/form")
def the_form(ctx: UserCtx = Depends(current_user)):
    """The fields, the rows and RBI's guidance on them."""
    return ok({**form.describe(), "guidance": GUIDANCE})


@router.get("/companies/{company_id}/fla")
def returns(company_id: int, request: Request, archived: bool = False, ctx: UserCtx = Depends(current_user)):
    readable_company(ctx, company_id)
    with session(request, ctx, readonly=True) as conn:
        return ok({**service.listing(conn, company_id, archived), "can_write": company_id in ctx.writable})


@router.post("/companies/{company_id}/fla")
def start(company_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {year_end, is_provisional?}. Answers with the return and what was filled in."""
    writable_company(ctx, company_id)
    with session(request, ctx) as conn:
        return_id, notes = service.start(conn, ctx, company_id, payload)
        return ok({**_detail(conn, request, ctx, return_id), "filled": notes}, 201)


@router.get("/fla/{return_id}")
def one(return_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        return ok(_detail(conn, request, ctx, return_id))


@router.patch("/fla/{return_id}")
def edit(return_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: any of {particulars, figures, is_provisional, notes} with only what changed, and updated_at"""
    with session(request, ctx) as conn:
        service.update(conn, service.load(conn, request.app.state.engine, ctx, return_id, write=True, draft=True), payload)
        return ok(_detail(conn, request, ctx, return_id))


@router.post("/fla/{return_id}/work-out")
def work_out(return_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """The totals and checks for what is on the screen. Nothing is saved."""
    with session(request, ctx, readonly=True) as conn:
        return ok(service.try_out(conn, service.load(conn, request.app.state.engine, ctx, return_id), payload))


@router.post("/fla/{return_id}/fill")
def fill(return_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """Fill what is still blank from the platform's records."""
    with session(request, ctx) as conn:
        notes = service.fill(conn, service.load(conn, request.app.state.engine, ctx, return_id, write=True, draft=True))
        return ok({**_detail(conn, request, ctx, return_id), "filled": notes})


@router.post("/fla/{return_id}/status")
def status(return_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {status: Draft|Ready|Filed|Not due, filed_on?, updated_at}"""
    with session(request, ctx) as conn:
        service.set_status(conn, service.load(conn, request.app.state.engine, ctx, return_id, write=True), payload)
        return ok(_detail(conn, request, ctx, return_id))


def _archive(return_id: int, request: Request, ctx: UserCtx, archived: bool):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        row = service.load(conn, engine, ctx, return_id)
        writable_company(ctx, row["company_id"])
        if not archived and conn.execute("SELECT 1 FROM core.fla_return WHERE company_id = %s AND year_end = %s AND id <> %s AND NOT is_archived",
                                         (row["company_id"], row["year_end"], return_id)).fetchone():
            raise conflict(f"There is another return for {form.year_text(row['year_end'])}. Archive that one first.", "duplicate")
        engine.set_archived(conn, "fla_return", ctx, str(return_id), archived)
    return ok({"id": return_id, "is_archived": archived})


@router.post("/fla/{return_id}/archive")
def archive(return_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _archive(return_id, request, ctx, True)


@router.post("/fla/{return_id}/restore")
def restore(return_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _archive(return_id, request, ctx, False)


# ---- foreign investors and overseas companies ------------------------------------------------------------
@router.post("/fla/{return_id}/parties")
def add_party(return_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {kind, name, country, pct_prev, pct_cur, figures}"""
    with session(request, ctx) as conn:
        service.save_party(conn, service.load(conn, request.app.state.engine, ctx, return_id, write=True, draft=True), None, payload)
        return ok(_detail(conn, request, ctx, return_id), 201)


@router.patch("/fla/{return_id}/parties/{party_id}")
def edit_party(return_id: int, party_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    with session(request, ctx) as conn:
        service.save_party(conn, service.load(conn, request.app.state.engine, ctx, return_id, write=True, draft=True), party_id, payload)
        return ok(_detail(conn, request, ctx, return_id))


@router.post("/fla/{return_id}/parties/{party_id}/archive")
def remove_party(return_id: int, party_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx) as conn:
        service.archive_party(conn, service.load(conn, request.app.state.engine, ctx, return_id, write=True, draft=True), party_id, ctx)
        return ok(_detail(conn, request, ctx, return_id))


# ---- figures from a file -----------------------------------------------------------------------------------
LIMIT = 15 * 1024 * 1024


@router.post("/fla/{return_id}/import/read")
def read_file(return_id: int, request: Request, file: UploadFile = File(...), kind: str = Form(...), party_id: int | None = Form(None), ctx: UserCtx = Depends(current_user)):
    """kind: financials, overseas (with party_id), fla_file, or any to have it recognised. Answers with what was found, for review. Nothing is kept."""
    name, raw = _read_upload(file, LIMIT, statements.TYPES)
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id)
        if kind == "any":
            kind, party_id = imports.recognise(conn, row, raw)
        return ok({**imports.read(conn, row, kind, imports.party_for(conn, row, kind, party_id, lock=False), name, raw), "party_id": party_id})


@router.post("/fla/{return_id}/import")
def apply_file(return_id: int, request: Request, file: UploadFile = File(...), kind: str = Form(...), choices: str = Form(...), party_id: int | None = Form(None), ctx: UserCtx = Depends(current_user)):
    """The same file again with what was ticked (see imports.apply). The file is kept with the return."""
    name, raw = _read_upload(file, LIMIT, statements.TYPES)
    try:
        given = json.loads(choices)
    except ValueError:
        raise bad_request("The choices could not be read. Read the file again.", {"choices": "Not valid"})
    with session(request, ctx) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id, write=True, draft=True)
        count = imports.apply(conn, request.app.state.engine, ctx, request.app.state.settings.storage_dir, row, kind, imports.party_for(conn, row, kind, party_id), name, raw, given)
        return ok({**_detail(conn, request, ctx, return_id), "imported": count}, 201)


# ---- letters, acknowledgement and e-mails ------------------------------------------------------------------
@router.patch("/fla/{return_id}/letters")
def letter_details(return_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: any of the fields in letters.FIELDS, changes: [{field, from, to}], and updated_at. Allowed at any status: RBI may ask for a letter at any time."""
    with session(request, ctx) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id, write=True)
        service._version(payload, row)
        new = letters.read({k: v for k, v in payload.items() if k != "updated_at"}, row["letters"])
        conn.execute("UPDATE core.fla_return SET letters = %s WHERE id = %s", (Jsonb(new), return_id))
        return ok(_detail(conn, request, ctx, return_id))


@router.get("/fla/{return_id}/letters/{kind}")
def letter(return_id: int, kind: str, request: Request, format: str = "docx", blank: bool = False, ctx: UserCtx = Depends(current_user)):  # noqa: A002
    """One letter filled in, as Word or PDF. blank: RBI's own format, as it is."""
    if kind not in letters.KINDS or format not in ("docx", "pdf") or (blank and (kind == "change" or format == "pdf")):
        raise bad_request("There is no such letter.")
    settings = request.app.state.settings
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id)
        company = conn.execute("SELECT * FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
        details = letters.details(row, company, service.today(conn))
        data = letters.blank(kind) if blank else letters.write(kind, details, render.letterhead(conn, settings.storage_dir, row["company_id"]))
    if format == "pdf":
        try:
            data = docx_to_pdf(data, command=getattr(settings, "libreoffice_cmd", None), timeout_s=getattr(settings, "pdf_timeout_s", 180))
        except PdfUnavailable as e:
            raise ApiError(503, "pdf_unavailable", str(e))
    name = render.safe_name(f"{details['company']} - {letters.KINDS[kind]} - FLAIR{' (blank format)' if blank else ''}")
    return Response(data, media_type=papers.PDF if format == "pdf" else render.DOCX_MIME, headers={"Content-Disposition": f'attachment; filename="{name}.{format}"'})


@router.post("/fla/{return_id}/acknowledgement")
def acknowledgement(return_id: int, request: Request, file: UploadFile = File(...), ctx: UserCtx = Depends(current_user)):
    """RBI's acknowledgement as a PDF; its year and date are read. Replaces the one kept before."""
    name, raw = _read_upload(file, LIMIT, (".pdf",))
    with session(request, ctx) as conn:
        engine = request.app.state.engine
        row = service.load(conn, engine, ctx, return_id, write=True)
        notes = papers.add_acknowledgement(conn, engine, ctx, request.app.state.settings.storage_dir, row, name, raw)
        return ok({**_detail(conn, request, ctx, return_id), "check": notes}, 201)


@router.post("/fla/{return_id}/emails")
def add_email(return_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {dated, subject?, body}: the client's e-mail confirming that no return is due"""
    with session(request, ctx) as conn:
        papers.add_email(conn, ctx, service.load(conn, request.app.state.engine, ctx, return_id, write=True), payload)
        return ok(_detail(conn, request, ctx, return_id), 201)


@router.patch("/fla/{return_id}/papers/{paper_id}")
def edit_paper(return_id: int, paper_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    with session(request, ctx) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id, write=True)
        papers.change(conn, papers.one(conn, row, paper_id), payload)
        return ok(_detail(conn, request, ctx, return_id))


@router.post("/fla/{return_id}/papers/{paper_id}/archive")
def remove_paper(return_id: int, paper_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id, write=True)
        papers.remove(conn, ctx, row, papers.one(conn, row, paper_id))
        return ok(_detail(conn, request, ctx, return_id))


# ---- workbook and history ----------------------------------------------------------------------------------
@router.get("/fla/{return_id}/workbook")
def download(return_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id)
        parties = service.parties_of(conn, return_id)
    data = workbook.write(row, parties, form.work_out(row["particulars"], row["figures"], parties))
    y = row["year_end"]
    name = render.safe_name(f"FLA information - {row['particulars'].get('name') or 'return'} - FY {y - 1}-{y % 100:02d}.xlsx")
    return Response(data, media_type=XLSX, headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/fla/{return_id}/history")
def history(return_id: int, request: Request, limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0), ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id)
    with privileged_session(request, ctx, readonly=True) as conn:
        entries = service.history(conn, row, limit + 1, offset)
    return ok({"entries": entries[:limit], "has_more": len(entries) > limit})
