"""IPO Due Diligence (Activities Dashboard): engagements, the requisition tracker, follow-ups and the tracker workbook.
The work is in app/ipo."""
from __future__ import annotations

import json

from fastapi import APIRouter, Body, Depends, File, Form, Query, Request, UploadFile
from starlette.responses import Response

from ..access import UserCtx
from ..deps import current_user, privileged_session, readable_company, session, writable_company
from ..drafting import render
from ..errors import bad_request
from ..ipo import service, workbook
from ..responses import ok
from .drafting import _read_upload
from .placement_records import XLSX

router = APIRouter(tags=["ipo due diligence"])


def _detail(conn, request: Request, ctx: UserCtx, engagement_id: int) -> dict:
    return service.detail(conn, ctx, service.load(conn, request.app.state.engine, ctx, engagement_id))


@router.get("/companies/{company_id}/ipo")
def engagements(company_id: int, request: Request, archived: bool = False, ctx: UserCtx = Depends(current_user)):
    readable_company(ctx, company_id)
    with session(request, ctx, readonly=True) as conn:
        return ok({"engagements": service.listing(conn, company_id, archived), "can_write": company_id in ctx.writable})


@router.post("/companies/{company_id}/ipo")
def start(company_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    writable_company(ctx, company_id)
    with session(request, ctx) as conn:
        return ok(_detail(conn, request, ctx, service.start(conn, request.app.state.engine, ctx, company_id, payload)), 201)


@router.get("/ipo/{engagement_id}")
def engagement(engagement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        return ok(_detail(conn, request, ctx, engagement_id))


@router.patch("/ipo/{engagement_id}")
def edit(engagement_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        service.update(conn, engine, ctx, service.load(conn, engine, ctx, engagement_id, write=True), payload)
        return ok(_detail(conn, request, ctx, engagement_id))


def _archive(engagement_id: int, request: Request, ctx: UserCtx, archived: bool):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        writable_company(ctx, service.load(conn, engine, ctx, engagement_id)["company_id"])
        engine.set_archived(conn, "ipo_engagement", ctx, str(engagement_id), archived)
    return ok({"id": engagement_id, "is_archived": archived})


@router.post("/ipo/{engagement_id}/archive")
def archive(engagement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _archive(engagement_id, request, ctx, True)


@router.post("/ipo/{engagement_id}/restore")
def restore(engagement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _archive(engagement_id, request, ctx, False)


# ---- requisition items ----------------------------------------------------------------------------
@router.post("/ipo/{engagement_id}/items")
def add_item(engagement_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {certificate, description, requested_on?}"""
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        service.add_item(conn, engine, ctx, service.load(conn, engine, ctx, engagement_id, write=True), payload)
        return ok(_detail(conn, request, ctx, engagement_id), 201)


@router.patch("/ipo/{engagement_id}/items/{item_id}")
def edit_item(engagement_id: int, item_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: any of {status, date_received, requested_on, remarks, is_flagged, description}, and updated_at"""
    engine = request.app.state.engine
    service.version_of(payload)
    with session(request, ctx) as conn:
        row = service.load(conn, engine, ctx, engagement_id, write=True)
        service.change_item(conn, engine, ctx, row, service.item_of(conn, engine, ctx, row, item_id), payload)
        return ok(_detail(conn, request, ctx, engagement_id))


def _archive_item(engagement_id: int, item_id: int, request: Request, ctx: UserCtx, archived: bool):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        row = service.load(conn, engine, ctx, engagement_id, write=True)
        service.item_of(conn, engine, ctx, row, item_id)
        engine.set_archived(conn, "ipo_requirement", ctx, str(item_id), archived)
        return ok(_detail(conn, request, ctx, engagement_id))


@router.post("/ipo/{engagement_id}/items/{item_id}/archive")
def remove_item(engagement_id: int, item_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _archive_item(engagement_id, item_id, request, ctx, True)


@router.post("/ipo/{engagement_id}/items/{item_id}/restore")
def restore_item(engagement_id: int, item_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _archive_item(engagement_id, item_id, request, ctx, False)


@router.post("/ipo/{engagement_id}/items/{item_id}/files")
def attach(engagement_id: int, item_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {document_id}, a file already stored for the company"""
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        row = service.load(conn, engine, ctx, engagement_id, write=True)
        service.attach(conn, engine, ctx, row, service.item_of(conn, engine, ctx, row, item_id), payload.get("document_id"))
        return ok(_detail(conn, request, ctx, engagement_id), 201)


@router.post("/ipo/{engagement_id}/items/{item_id}/files/{link_id}/archive")
def detach(engagement_id: int, item_id: int, link_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        row = service.load(conn, engine, ctx, engagement_id, write=True)
        service.detach(conn, engine, ctx, service.item_of(conn, engine, ctx, row, item_id), link_id)
        return ok(_detail(conn, request, ctx, engagement_id))


# ---- follow-up list, workbook, history ----------------------------------------------------------------
@router.get("/ipo/{engagement_id}/request-list")
def request_list(engagement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        return ok({"text": service.request_text(conn, service.load(conn, request.app.state.engine, ctx, engagement_id))})


@router.get("/ipo/{engagement_id}/workbook")
def download(engagement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, engagement_id)
        company = conn.execute("SELECT name, cin FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
        data, now = workbook.write(conn, row, company), service.today(conn)
    name = render.safe_name(f"PCS Certificate DD Tracker - {company['name']} - {now}.xlsx")
    return Response(data, media_type=XLSX, headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/ipo/{engagement_id}/workbook")
def upload(engagement_id: int, request: Request, file: UploadFile = File(...), keys: str | None = Form(None), token: str | None = Form(None),
           ctx: UserCtx = Depends(current_user)):
    """Without `keys`: what the workbook would change; nothing is saved. With `keys` (JSON list) and the `token` of that reading: save those."""
    name, raw = _read_upload(file, 10 * 1024 * 1024, (".xlsx",))
    found, engine = workbook.read(name, raw), request.app.state.engine
    with session(request, ctx, readonly=keys is None) as conn:
        row = service.load(conn, engine, ctx, engagement_id, write=True)
        if keys is not None:
            conn.execute("SELECT 1 FROM core.ipo_engagement WHERE id = %s FOR UPDATE", (engagement_id,))
        plan = workbook.compare(conn, row, found)
        if keys is None:
            return ok({"file": name, **plan})
        try:
            chosen = json.loads(keys)
        except ValueError:
            raise bad_request("Read the file again.", {"keys": "Not valid"})
        done = workbook.apply(conn, engine, ctx, row, plan, chosen, token or "")
        return ok({**done, **_detail(conn, request, ctx, engagement_id)})


@router.get("/ipo/{engagement_id}/history")
def history(engagement_id: int, request: Request, limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0), ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, engagement_id)
    with privileged_session(request, ctx, readonly=True) as conn:
        entries = service.history(conn, row, limit + 1, offset)
    return ok({"entries": entries[:limit], "has_more": len(entries) > limit})
