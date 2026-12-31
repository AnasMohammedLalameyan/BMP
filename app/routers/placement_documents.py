"""The documents of a private placement: statements to answer, generate, preview, download, upload an edited version,
compare versions, and maker-checker. The work is in app/placement/document_store.py."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, File, Query, Request, UploadFile
from starlette.responses import Response

from ..access import UserCtx
from ..deps import current_user, session, writable_company
from ..drafting import render, versions
from ..errors import bad_request
from ..placement import document_store as store
from ..placement import service
from ..placement.documents import KINDS, TO_ATTACH
from ..responses import ok
from .drafting import DOCX_MIME, PDF_MIME, _read_upload

router = APIRouter(tags=["private placement documents"])


def _storage(request: Request):
    return request.app.state.settings.storage_dir


def _issue(conn, request: Request, ctx: UserCtx, placement_id: int, write: bool = False) -> dict:
    return service.load(conn, request.app.state.engine, ctx, placement_id, write=write)


def _document(conn, request: Request, ctx: UserCtx, document_id: int, write: bool = False) -> tuple[dict, dict]:
    doc = store.load(conn, ctx, document_id)
    if write:
        writable_company(ctx, doc["company_id"])
    return doc, _issue(conn, request, ctx, doc["placement_id"], write)


def _panel(conn, ctx: UserCtx, row: dict) -> dict:
    return {"documents": store.register(conn, row), "statements": store.statements(conn, row), "to_attach": TO_ATTACH, "updated_at": row["updated_at"],
            "can_write": row["company_id"] in ctx.writable and not row["is_archived"]}


@router.get("/placements/{placement_id}/documents")
def documents(placement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        return ok(_panel(conn, ctx, _issue(conn, request, ctx, placement_id)))


@router.put("/placements/{placement_id}/statements")
def answer(placement_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {answers: {key: {standard: true} | {text} | null}, updated_at}"""
    seen = service.version_of(payload)
    with session(request, ctx) as conn:
        row = _issue(conn, request, ctx, placement_id, True)
        store.answer_statements(conn, ctx, row, payload.get("answers"), seen)
        return ok(_panel(conn, ctx, _issue(conn, request, ctx, placement_id)))


@router.post("/placements/{placement_id}/documents/{kind}/generate")
def generate(placement_id: int, kind: str, request: Request, payload: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    """payload: {allottee_ids?: [...]} for a letter to each of those allottees."""
    ids = payload.get("allottee_ids")
    if ids is not None and (not isinstance(ids, list) or not ids or not all(type(i) is int for i in ids)):
        raise bad_request("Choose the allottees.", {"allottee_ids": "A list of allottees"})
    with session(request, ctx) as conn:
        row = _issue(conn, request, ctx, placement_id, True)
        return ok({"documents": store.generate(conn, request.app.state.engine, ctx, _storage(request), row, kind, ids)}, 201)


# ---- the letters, one of each kind per allottee ----------------------------------------------------
@router.get("/placements/{placement_id}/letters")
def letters(placement_id: int, request: Request, q: str | None = None, page: int = Query(1, ge=1), size: int = Query(25, ge=1, le=100),
            ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        return ok(store.letters(conn, ctx, _issue(conn, request, ctx, placement_id), q, page, size))


@router.post("/placements/{placement_id}/letters/{kind}/{action}")
def all_letters(placement_id: int, kind: str, action: str, request: Request, ctx: UserCtx = Depends(current_user)):
    """action: send (every draft, for review) or approve (every one waiting, as the checker)."""
    with session(request, ctx) as conn:
        return ok(store.for_all_letters(conn, ctx, _issue(conn, request, ctx, placement_id, True), kind, action))


@router.get("/placements/{placement_id}/letters/{kind}/zip")
def letters_zip(placement_id: int, kind: str, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        row = _issue(conn, request, ctx, placement_id)
        data = store.zip_letters(conn, _storage(request), row, kind)
    name = render.safe_name(f"{row['reference']} - {KINDS[kind].split(' - ')[0]}.zip")
    return Response(data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ---- one version -----------------------------------------------------------------------------------
@router.get("/placement-documents/{document_id}/download")
def download(document_id: int, request: Request, format: str = "docx", ctx: UserCtx = Depends(current_user)):  # noqa: A002
    if format not in ("docx", "pdf"):
        raise bad_request("format must be docx or pdf")
    with session(request, ctx, readonly=True) as conn:
        doc, _ = _document(conn, request, ctx, document_id)
        file, data = render.document_bytes(conn, _storage(request), doc["document_id"])
    name = file["filename"]
    if format == "pdf":
        data, name = render.pdf_bytes(_storage(request), request.app.state.settings, file, data), name.rsplit(".", 1)[0] + ".pdf"
    return Response(data, media_type=PDF_MIME if format == "pdf" else DOCX_MIME, headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/placement-documents/{document_id}/preview")
def preview(document_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        doc, _ = _document(conn, request, ctx, document_id)
        file, data = render.document_bytes(conn, _storage(request), doc["document_id"])
    return ok({"html": render.preview_html(data), "filename": file["filename"], "version": doc["version"]})


@router.get("/placement-documents/{document_id}/diff")
def diff(document_id: int, request: Request, against: int | None = None, ctx: UserCtx = Depends(current_user)):
    """What changed in this version since `against` (another version of the same document; by default the one before)."""
    with session(request, ctx, readonly=True) as conn:
        doc, _ = _document(conn, request, ctx, document_id)
        same = store.siblings(conn, doc)
        old = next((s for s in same if s["id"] == against), None) if against else next((s for s in reversed(same) if s["version"] < doc["version"]), None)
        if old is None:
            raise bad_request("Choose another version of the same document." if against else "There is no earlier version to compare with.")
        texts = [render.html_docx.docx_bytes_text(render.document_bytes(conn, _storage(request), d["document_id"])[1]) for d in (old, doc)]
    return ok({**versions.line_diff(*texts), "from": old["version"], "to": doc["version"]})


@router.post("/placement-documents/{document_id}/upload-version")
def upload_version(document_id: int, request: Request, file: UploadFile = File(...), ctx: UserCtx = Depends(current_user)):
    _, data = _read_upload(file)
    try:
        render.html_docx.docx_bytes_text(data)
    except Exception:                                                     # noqa: BLE001
        raise bad_request("This is not a Word (.docx) file that can be opened.", {"file": "Not a .docx"})
    with session(request, ctx) as conn:
        doc, row = _document(conn, request, ctx, document_id, True)
        return ok({"document": store.upload(conn, request.app.state.engine, ctx, _storage(request), row, doc, data)}, 201)


@router.post("/placement-documents/{document_id}/{action}")
def act(document_id: int, action: str, request: Request, payload: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    """action: send-for-review, decision {decision: approve | return, note} or signed."""
    if action not in ("send-for-review", "decision", "signed"):
        raise bad_request("There is no such action.")
    with session(request, ctx) as conn:
        doc, row = _document(conn, request, ctx, document_id, True)
        store.lock(conn, row["id"])
        doc = store.load(conn, ctx, document_id)                          # as it is now that nobody else can change it
        if action == "send-for-review":
            store.send(conn, ctx, row, doc)
        elif action == "decision":
            store.decide(conn, ctx, doc, payload.get("decision"), payload.get("note"))
        else:
            store.set_signed(conn, doc)
        return ok({"document": store.load(conn, ctx, document_id)})
