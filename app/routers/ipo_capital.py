"""The share capital certificate of an IPO engagement: workbooks, promoters, annexures B, C and D, and the filled certificate. The work is in app/ipo."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile

from ..access import UserCtx
from ..deps import current_user, session
from ..ipo import capital, capital_store as store, service
from ..responses import ok
from .drafting import _read_upload

router = APIRouter(tags=["ipo share capital"])
LIMIT = 15 * 1024 * 1024


def _panel(conn, request: Request, ctx: UserCtx, engagement_id: int, related_only: bool = False) -> dict:
    row = service.load(conn, request.app.state.engine, ctx, engagement_id)
    return store.detail(conn, row, row["company_id"] in ctx.writable, related_only)


def _engagement(conn, request: Request, ctx: UserCtx, engagement_id: int) -> dict:
    """For a change; one at a time per engagement."""
    row = service.load(conn, request.app.state.engine, ctx, engagement_id, write=True)
    conn.execute("SELECT 1 FROM core.ipo_engagement WHERE id = %s FOR UPDATE", (engagement_id,))
    return row


@router.get("/ipo/{engagement_id}/capital")
def panel(engagement_id: int, request: Request, related_only: bool = False, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        return ok(_panel(conn, request, ctx, engagement_id, related_only))


@router.post("/ipo/{engagement_id}/capital/workbook")
def workbook(engagement_id: int, request: Request, file: UploadFile = File(...), ctx: UserCtx = Depends(current_user)):
    name, raw = _read_upload(file, LIMIT, capital.TYPES)
    with session(request, ctx) as conn:
        store.add_workbook(conn, request.app.state.engine, ctx, request.app.state.settings.storage_dir, _engagement(conn, request, ctx, engagement_id), name, raw)
        return ok(_panel(conn, request, ctx, engagement_id), 201)


@router.post("/ipo/{engagement_id}/capital/matrix")
def matrix(engagement_id: int, request: Request, file: UploadFile = File(...), ctx: UserCtx = Depends(current_user)):
    name, raw = _read_upload(file, LIMIT)
    with session(request, ctx) as conn:
        store.add_matrix(conn, request.app.state.engine, ctx, request.app.state.settings.storage_dir, _engagement(conn, request, ctx, engagement_id), name, raw)
        return ok(_panel(conn, request, ctx, engagement_id), 201)


@router.post("/ipo/{engagement_id}/capital/files/{file_id}/{action}")
def use(engagement_id: int, file_id: int, action: str, request: Request, ctx: UserCtx = Depends(current_user)):
    """action: use or stop. A file that is set aside is kept."""
    if action not in ("use", "stop"):
        raise service.not_found("Action")
    with session(request, ctx) as conn:
        store.use(conn, _engagement(conn, request, ctx, engagement_id), file_id, action == "use")
        return ok(_panel(conn, request, ctx, engagement_id))


@router.patch("/ipo/{engagement_id}/capital")
def decide(engagement_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: any of {holders, allottees, pre_offer_shares}; see capital_store.decide"""
    with session(request, ctx) as conn:
        store.decide(conn, _engagement(conn, request, ctx, engagement_id), payload)
        return ok(_panel(conn, request, ctx, engagement_id))


@router.post("/ipo/{engagement_id}/capital/certificate")
def certificate(engagement_id: int, request: Request, file: UploadFile | None = File(None), related_only: bool = Form(False), ctx: UserCtx = Depends(current_user)):
    """Without a file, the firm's certificate used last is filled again."""
    upload = _read_upload(file, LIMIT) if file is not None else None
    with session(request, ctx) as conn:
        made = store.make_certificate(conn, request.app.state.engine, ctx, request.app.state.settings.storage_dir, _engagement(conn, request, ctx, engagement_id), related_only, upload)
        return ok({"certificate": {k: made[k] for k in ("id", "document_id", "filename")}, **_panel(conn, request, ctx, engagement_id, related_only)}, 201)
