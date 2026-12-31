"""AI for IPO due diligence. Everything here suggests or drafts; nothing is saved or sent. Each call belongs to one engagement the
person may work on, and the database connection is closed before the (slow) model is called."""
from __future__ import annotations

import logging

from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile

from .. import doc_formats
from ..access import UserCtx
from ..ai import index, ipo as ai
from ..ai.reader import read_document, read_document_from_bytes
from ..deps import current_user, session
from ..errors import ApiError, bad_request, conflict, not_found
from ..ipo import capital_store, service
from ..responses import ok
from .ai import _company_documents, _stored_path, require_ai
from .drafting import _read_upload
from .placement_ai import _text

log = logging.getLogger("bmp.ai")
router = APIRouter(prefix="/ai", tags=["ai for ipo due diligence"])


@router.post("/ipo/{engagement_id}/match")
def match(engagement_id: int, request: Request, document_id: int | None = Form(None), file: UploadFile | None = File(None), ctx: UserCtx = Depends(current_user)):
    """Which items a file answers: a stored document of the company (document_id), or a file read in memory and not kept."""
    s = require_ai(request)
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, engagement_id, write=True)
        items = service.items_of(conn, row)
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
    out = ai.match(s, name, read.pages, items, ocr_pages=read.ocr_pages, meta={"ipo": engagement_id})
    on = {i["id"] for i in items if document_id and any(f["document_id"] == document_id for f in i["files"])}
    return ok({"document": name, "document_id": document_id, **out, "matches": [{**m, "attached": m["item_id"] in on} for m in out["matches"]]})


@router.post("/ipo/{engagement_id}/ask")
def ask(engagement_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """From what is recorded, and the files attached to the items of this engagement (no other document of the company)."""
    s = require_ai(request)
    question = _text(body, "question", 500, "Please type a question.")
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, engagement_id)
        d = service.detail(conn, ctx, row)
        passages = ai.facts(d, capital_store.detail(conn, row, False))
        attached = {f["document_id"] for c in d["certificates"] for i in c["items"] for f in i["files"]}
        docs = [x for x in _company_documents(conn, row["company_id"]) if x["id"] in attached]
    found, unread, searched, own = [], 0, True, f"ipo_{engagement_id}"
    try:
        if docs:
            unread = index.ensure_company(s, row["company_id"], docs, request.app.state.settings.storage_dir, name=own)
        library = index.ensure_library(s)
        if docs or library:
            found = [p for p in index.query(s, row["company_id"], question, 12, name=own) if docs or p["meta"].get("source") == "library"]
    except ApiError:                                                                     # the search model is not available: the facts alone
        log.info("ai ask: search not available")
        searched = False
    out = ai.ask(s, question, passages, [p for p in found if p["meta"].get("source") == "company"][:6], [p for p in found if p["meta"].get("source") == "library"][:3], meta={"ipo": engagement_id})
    notes = [out["note"], docs and not searched and "The attached files could not be searched just now, so this comes from the tracker alone.",
             unread and f"{unread} attached file(s) could not be read."]
    return ok({**out, "note": " ".join(n for n in notes if n) or None})


@router.post("/ipo/{engagement_id}/message")
def message(engagement_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    s = require_ai(request)
    if body.get("kind") not in ai.MESSAGES:
        raise bad_request("Choose the kind of message.", {"kind": "Choose one"})
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, engagement_id, write=True)
        d, text = service.detail(conn, ctx, row), service.request_text(conn, row)
    if not d["counts"]["outstanding"]:
        raise conflict("Nothing is outstanding, so there is nothing to ask for.")
    if body["kind"] == "part" and not (d["counts"]["received"] or d["counts"]["partial"]):
        raise conflict("Nothing has been received yet, so there is nothing to thank for. Choose a reminder.")
    return ok(ai.message(s, body["kind"], d, text, meta={"ipo": engagement_id}))


@router.get("/ipo-messages")
def messages(ctx: UserCtx = Depends(current_user)):
    return ok({"kinds": [{"key": k, "label": m[0]} for k, m in ai.MESSAGES.items()]})
