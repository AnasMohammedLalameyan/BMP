"""AI for private placements. Everything here suggests or drafts; nothing is saved or sent. Each call belongs to one issue or
one company the person may work on, and the database connection is closed before the (slow) model is called."""
from __future__ import annotations

import logging

from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile

from .. import doc_formats
from ..access import UserCtx
from ..ai import index, placement as ai
from ..ai.reader import read_document, read_document_from_bytes
from ..deps import current_user, session, writable_company
from ..errors import ApiError, bad_request, not_found
from ..placement import service
from ..responses import ok
from .ai import _company_documents, _stored_path, require_ai
from .drafting import _read_upload
from .placements import _detail

log = logging.getLogger("bmp.ai")
router = APIRouter(prefix="/ai", tags=["ai for private placements"])


def _text(body: dict, name: str, limit: int, what: str) -> str:
    text = str(body.get(name) or "").strip()
    if not text:
        raise bad_request(what, {name: "Required"})
    if len(text) > limit:
        raise bad_request(f"Please keep it under {limit} characters.", {name: "Too long"})
    return text


@router.post("/placements/describe")
def describe(request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """body: {company_id, text} -> values for the form."""
    s = require_ai(request)
    if type(body.get("company_id")) is not int:
        raise bad_request("company_id is required")
    writable_company(ctx, body["company_id"])
    return ok({"fields": ai.describe(s, _text(body, "text", 2000, "Please describe the issue."), meta={"company": body["company_id"]})})


@router.post("/placements/{placement_id}/suggest")
def suggest(placement_id: int, request: Request, document_id: int | None = Form(None), file: UploadFile | None = File(None), ctx: UserCtx = Depends(current_user)):
    """A stored document of the company (document_id) or a file read in memory and not kept."""
    s = require_ai(request)
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, placement_id, write=True)
        doc = next((d for d in _company_documents(conn, row["company_id"]) if d["id"] == document_id), None) if document_id else None
    if document_id and doc is None:
        raise not_found("Document")
    if doc:
        name, read = doc["filename"], read_document(_stored_path(request, doc["storage_path"]), doc["filename"])
    elif file is not None:
        name, raw = _read_upload(file, 20 * 1024 * 1024, doc_formats.UPLOAD_TYPES)
        read = read_document_from_bytes(raw, name)
    else:
        raise bad_request("Choose a document.", {"file": "Required"})
    return ok({"document": name, **ai.suggest(s, read.pages, row, ocr_pages=read.ocr_pages, meta={"placement": placement_id})})


@router.post("/placements/{placement_id}/ask")
def ask(placement_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    s = require_ai(request)
    question = _text(body, "question", 500, "Please type a question.")
    with session(request, ctx, readonly=True) as conn:
        d = _detail(conn, request, ctx, placement_id)
        passages = ai.facts(d, service.findings(conn, d["placement"]))
    library = []
    try:
        if index.ensure_library(s):
            library = [p for p in index.query(s, 0, question) if p["meta"].get("source") == "library"][:4]
    except ApiError:                                                                     # the search model is not available: the facts alone
        log.info("ai ask: statute library not available")
    return ok({**ai.ask(s, question, passages, library, meta={"placement": placement_id}), "library": bool(library)})


@router.post("/placements/{placement_id}/message")
def message(placement_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    s = require_ai(request)
    if body.get("kind") not in ai.MESSAGES:
        raise bad_request("Choose who the message is for.", {"kind": "Choose one"})
    with session(request, ctx, readonly=True) as conn:
        service.load(conn, request.app.state.engine, ctx, placement_id, write=True)
        d = _detail(conn, request, ctx, placement_id)
    return ok(ai.message(s, body["kind"], d, meta={"placement": placement_id}))


@router.get("/placement-messages")
def messages(ctx: UserCtx = Depends(current_user)):
    return ok({"kinds": [{"key": k, "label": m[0]} for k, m in ai.MESSAGES.items()]})
