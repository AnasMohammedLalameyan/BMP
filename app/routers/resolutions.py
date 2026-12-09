"""The firm's resolution library (Resolution Master) and the import of circular resolutions for a client.

The library belongs to the firm: BMP staff read it; administrators add, edit (a built-in is saved as an editable
copy), archive and import. Circular resolutions belong to a company: importing them needs write access to it.
"""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile

from ..access import UserCtx
from ..deps import admin_user, current_user, session, writable_company
from ..errors import ApiError, bad_request, forbidden
from ..responses import ok
from ..drafting import circular_import, render
from ..drafting import resolutions as lib

router = APIRouter(tags=["resolutions"])
IMPORT_TYPES = (".docx", ".pdf", ".txt", ".md", ".jpg", ".jpeg", ".png", ".tif", ".tiff")
MAX_IMPORT = 20 * 1024 * 1024


def staff(ctx: UserCtx = Depends(current_user)) -> UserCtx:
    if not ctx.is_staff:
        raise forbidden("The resolution library is for BMP staff")
    return ctx


def _text_from(file: UploadFile | None, text: str | None) -> tuple[str, bool, str]:
    if file is not None and file.filename:
        name = file.filename
        if not name.lower().endswith(IMPORT_TYPES):
            raise bad_request("Please upload a Word, PDF, text or scanned picture file.", {"file": "File type not accepted"})
        data = file.file.read(MAX_IMPORT + 1)
        if not data:
            raise bad_request("The file is empty.", {"file": "Empty file"})
        if len(data) > MAX_IMPORT:
            raise ApiError(413, "too_large", "The file is larger than 20 MB.")
        body, used_ocr = render.text_of(data, name)
        return body, used_ocr, name
    if text and text.strip():
        return text, False, "pasted text"
    raise bad_request("Upload a file or paste the text.", {"file": "Required"})


@router.get("/resolutions")
def search(request: Request, q: str = "", category: str | None = None, limit: int = 50, offset: int = 0,
           ctx: UserCtx = Depends(staff)):
    with session(request, ctx, readonly=True) as conn:
        out = lib.search(conn, q, category or None, limit, offset)
        out["categories"] = lib.categories(conn)
    out["can_edit"] = ctx.is_admin
    return ok(out)


@router.get("/resolutions/{resolution_id}")
def one(resolution_id: int, request: Request, ctx: UserCtx = Depends(staff)):
    with session(request, ctx, readonly=True) as conn:
        r = lib.get(conn, resolution_id)
    return ok({"resolution": r, "preamble_suggestion": lib.preamble_of(r["title"], r["body"] or "", r["kind"])})


@router.post("/resolutions")
def create(request: Request, body: dict = Body(...), ctx: UserCtx = Depends(admin_user)):
    with session(request, ctx) as conn:
        return ok({"resolution": lib.create(conn, body)}, 201)


@router.patch("/resolutions/{resolution_id}")
def update(resolution_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(admin_user)):
    with session(request, ctx) as conn:
        return ok(lib.update(conn, resolution_id, body))


@router.post("/resolutions/{resolution_id}/archive")
def archive(resolution_id: int, request: Request, ctx: UserCtx = Depends(admin_user)):
    with session(request, ctx) as conn:
        return ok(lib.archive(conn, resolution_id, ctx.id))


@router.post("/resolutions/import")
def import_read(request: Request, file: UploadFile | None = File(None), text: str | None = Form(None),
                ctx: UserCtx = Depends(admin_user)):
    """Read model resolutions from a Word / PDF / scanned document for review. Saves nothing."""
    body, used_ocr, source = _text_from(file, text)
    with session(request, ctx, readonly=True) as conn:
        items = lib.import_candidates(conn, body)
    return ok({"items": items, "source": source, "ocr": used_ocr,
               "note": "Read by OCR - check the text carefully." if used_ocr else None})


@router.post("/resolutions/import/save")
def import_save(request: Request, body: dict = Body(...), ctx: UserCtx = Depends(admin_user)):
    items = body.get("items")
    if not isinstance(items, list):
        raise bad_request("items must be a list")
    with session(request, ctx) as conn:
        return ok(lib.save_imports(conn, items), 201)


@router.post("/companies/{company_id}/circular-resolutions/import")
def circular_read(company_id: int, request: Request, file: UploadFile | None = File(None), text: str | None = Form(None),
                  ctx: UserCtx = Depends(current_user)):
    """Read circular resolutions from a document for review. Saves nothing."""
    writable_company(ctx, company_id)
    body, used_ocr, source = _text_from(file, text)
    rows = circular_import.parse(body)
    with session(request, ctx, readonly=True) as conn:
        for r in rows:
            r["exists"] = bool(r["ref"] and conn.execute(
                "SELECT 1 FROM core.circular_resolution WHERE company_id = %s AND reference = %s AND NOT is_archived",
                (company_id, r["ref"])).fetchone())
            r["apply"] = not r["exists"]
    return ok({"rows": rows, "source": source, "ocr": used_ocr})


@router.post("/companies/{company_id}/circular-resolutions/import/save")
def circular_save(company_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """Save reviewed rows to the company's circular resolutions and the firm library. Optional meeting_id marks them as
    to be noted at that Board meeting (the 'noting circular resolutions' agenda item)."""
    writable_company(ctx, company_id)
    rows = body.get("rows")
    if not isinstance(rows, list):
        raise bad_request("rows must be a list")
    mid = body.get("meeting_id")
    with session(request, ctx) as conn:
        if mid:
            m = conn.execute("SELECT id FROM core.meeting WHERE id = %s AND company_id = %s AND NOT is_archived",
                             (int(mid), company_id)).fetchone()
            if m is None:
                raise bad_request("That meeting is not one of this company's.", {"meeting_id": "Not found"})
            for r in rows:
                r["noted_in_meeting_id"] = m["id"]
        return ok(circular_import.save(conn, request.app.state.engine, ctx, company_id, rows), 201)
