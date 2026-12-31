"""Private placement: the allottee list as a file (in and out), the company against its MCA page, and posting the allotment to
the official records. The work is in app/placement/importer.py, mca.py and official.py."""
from __future__ import annotations

import json

from fastapi import APIRouter, Body, Depends, File, Form, Query, Request, UploadFile
from starlette.responses import Response

from ..access import UserCtx
from ..deps import current_user, session
from ..drafting import render
from .. import doc_formats
from ..errors import ApiError, bad_request, conflict
from ..placement import importer, mca, minutes, official, service
from ..responses import ok
from .drafting import _read_upload

router = APIRouter(tags=["private placement records"])
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _load(conn, request: Request, ctx: UserCtx, placement_id: int, write: bool = False) -> dict:
    return service.load(conn, request.app.state.engine, ctx, placement_id, write=write)


def _open(row: dict) -> dict:
    if row.get("official_at"):
        raise conflict("This allotment is in the official records, so its list of allottees can no longer be changed here.", "posted")
    return row


# ---- the list of allottees as a file ----------------------------------------------------------------
@router.get("/placements/{placement_id}/allottees/file")
def list_file(placement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        row = _load(conn, request, ctx, placement_id)
        people = conn.execute("SELECT * FROM core.placement_allottee WHERE placement_id = %s AND NOT is_archived ORDER BY id", (placement_id,)).fetchall()
    name = render.safe_name(f"{row['reference']} - Allottees.xlsx")
    return Response(importer.workbook(people), media_type=XLSX, headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/placements/{placement_id}/allottees/import")
def import_list(placement_id: int, request: Request, file: UploadFile = File(...), columns: str | None = Form(None), table: int | None = Form(None),
                mode: str | None = Form(None), skip_problems: bool = Form(False), ctx: UserCtx = Depends(current_user)):
    """Without `mode`: read the file and show what it holds; nothing is saved. With mode add, update or replace: save it.
    columns: JSON list, the field of each column ("" to leave it out), when the user has corrected the matching."""
    if mode not in (None, "add", "update", "replace"):
        raise bad_request("Choose what to do with the list.", {"mode": "add, update or replace"})
    if (file.filename or "").lower().endswith((".xls", ".pdf")):
        raise bad_request("Save the list as an Excel workbook (.xlsx) first; it can then be read exactly.", {"file": "Use .xlsx, .csv or .docx"})
    name, raw = _read_upload(file, 10 * 1024 * 1024, importer.TYPES)
    found = importer.tables(name, raw)
    picked = importer.find([found[table]] if table is not None and 0 <= table < len(found) else found)
    if picked is None:
        raise bad_request("No list was found. It needs a heading row with at least a name and one more column.", {"file": "No list found"})
    if table is not None and 0 <= table < len(found):
        picked["table"] = table
    grid = found[picked["table"]][1]
    if columns:
        try:
            chosen = json.loads(columns)
        except ValueError:
            chosen = None
        single = [c for c in chosen if c and c in importer.FIELDS and importer.FIELDS[c].kind != "join"] if isinstance(chosen, list) and all(isinstance(c, str) for c in chosen) else None
        if single is None or len(chosen) != len(picked["columns"]) or any(c and c not in importer.FIELDS for c in chosen):
            raise bad_request("The columns do not fit this file. Choose the file again.")
        if len(single) != len(set(single)):
            raise bad_request("Two columns are matched to the same field. Leave one of them out.", {"columns": "Matched twice"})
        picked["columns"] = chosen
    if "name" not in picked["columns"]:
        if mode:
            raise bad_request("Choose the column that holds the name.", {"columns": "No name column"})
    with session(request, ctx, readonly=mode is None) as conn:
        row = _open(_load(conn, request, ctx, placement_id, True))
        if mode:
            conn.execute("SELECT 1 FROM core.private_placement WHERE id = %s FOR UPDATE", (placement_id,))
        rows = importer.rows_of(grid, picked["header"], picked["columns"], row, service.today(conn))
        listed = conn.execute("SELECT id, name, pan FROM core.placement_allottee WHERE placement_id = %s AND NOT is_archived ORDER BY id", (placement_id,)).fetchall()
        importer.compare(rows, listed)
        good = [r for r in rows if not r["problems"]]
        if mode is None:
            flagged = [r for r in rows if r["problems"] or r["notes"]]
            return ok({"tables": [t or name for t, _ in found], "table": picked["table"], "headings": grid[picked["header"]], "columns": picked["columns"],
                       "fields": [{"key": k, "label": f.label} for k, f in importer.FIELDS.items()], "total": len(rows), "good": len(good), "listed": len(listed),
                       "matched": sum(bool(r["match"]) for r in good), "missing": len({a["id"] for a in listed} - {r["match"] for r in rows}),
                       "securities": sum(r["values"].get("number_of_securities") or 0 for r in good),
                       "sample": [{"row": r["row"], **r["values"]} for r in good[:8]], "flagged_total": len(flagged),
                       "flagged": [{k: r[k] for k in ("row", "problems", "notes")} | {"name": r["values"].get("name")} for r in flagged[:100]]})
        if not good:
            raise bad_request("No row can be imported.")
        if len(good) < len(rows) and not skip_problems:
            raise bad_request(f"{len(rows) - len(good)} row(s) have problems. Correct the file, or choose to leave them out.")
        if len(good) < len(rows) and mode == "replace":
            raise bad_request("The list cannot be replaced while rows have problems: those people would be removed. Correct the file first.")
        return ok({**importer.save(conn, row, good, mode), "left_out": len(rows) - len(good)}, 201)


# ---- MCA master data -----------------------------------------------------------------------------------
@router.post("/placements/{placement_id}/mca")
def mca_compare(placement_id: int, request: Request, file: UploadFile = File(...), ctx: UserCtx = Depends(current_user)):
    """The company's MCA page beside what is on record. Saves nothing."""
    with session(request, ctx, readonly=True) as conn:
        _load(conn, request, ctx, placement_id, True)
    name, raw = _read_upload(file, 20 * 1024 * 1024, (".pdf", ".docx", ".txt"))
    text, _ = render.text_of(raw, name)
    with session(request, ctx, readonly=True) as conn:
        row = _load(conn, request, ctx, placement_id, True)
        company = conn.execute("SELECT * FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
        dins = {r["din"] for r in conn.execute("SELECT d.din FROM core.directorship s JOIN core.director d ON d.id = s.director_id WHERE s.company_id = %s "
                                               "AND NOT s.is_archived AND (s.end_date IS NULL OR s.end_date >= current_date) AND d.din IS NOT NULL", (row["company_id"],))}
        return ok({**mca.compare(text, company, row, dins), "updated_at": company["updated_at"]})


@router.put("/placements/{placement_id}/mca")
def mca_apply(placement_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {values: {field: value}, updated_at} - the chosen values, written to the company's record."""
    seen, values = service.version_of(payload), payload.get("values")
    if not isinstance(values, dict) or not values or set(values) - set(mca.COMPANY):
        raise bad_request("Choose what to update.")
    with session(request, ctx) as conn:
        row = _load(conn, request, ctx, placement_id, True)
        request.app.state.engine.update(conn, "company", ctx, str(row["company_id"]), {**values, "updated_at": seen})
        return ok({"updated": len(values)})


# ---- the official records ---------------------------------------------------------------------------------
def _screen(conn, request: Request, ctx: UserCtx, placement_id: int, choice=None) -> dict:
    return official.screen(conn, ctx, _load(conn, request, ctx, placement_id), choice)


@router.get("/placements/{placement_id}/official")
def official_state(placement_id: int, request: Request, share_class: str | None = Query(None, pattern=r"^(new|\d{1,18})$"), ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        return ok(_screen(conn, request, ctx, placement_id, int(share_class) if share_class and share_class.isdigit() else share_class))


@router.post("/placements/{placement_id}/minutes")
def upload_minutes(placement_id: int, request: Request, files: list[UploadFile] = File(...), ctx: UserCtx = Depends(current_user)):
    """The minutes of the meetings of this issue, uploaded in the popup: each file becomes a meeting in its own register, and the popup reads the
    terms and the date from it. A file that cannot be used is reported and does not stop the others."""
    if len(files) > 10:
        raise bad_request("Choose up to 10 files at a time.", {"files": "Too many"})
    saved, refused = [], []
    with session(request, ctx) as conn:
        row = _open(_load(conn, request, ctx, placement_id, True))
        official.installed(row)
        if official.pending(conn, row):
            raise conflict("This is waiting to be confirmed. Return it first.", "asked")
        company = conn.execute("SELECT id, name FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
        for f in files:
            try:
                name, raw = _read_upload(f, 10 * 1024 * 1024, doc_formats.UPLOAD_TYPES)
                with conn.transaction():
                    saved.append(minutes.save(conn, request.app.state.engine, ctx, company, name, raw))
            except ApiError as e:
                refused.append({"name": f.filename or "File", "why": " ".join([e.message, *(e.fields or {}).values()]) if e.message.startswith("Some fields") else e.message})
        return ok({"saved": saved, "refused": refused, "screen": _screen(conn, request, ctx, placement_id)}, 201)


@router.post("/placements/{placement_id}/official/{action}")
def official_act(placement_id: int, action: str, request: Request, payload: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    """action: commit {share_class_id?: id or "new", mark} - the popup's one button; ask {share_class_id?}, return {note}, or confirm (by someone
    else, or an administrator: this writes the records)."""
    if action not in ("commit", "ask", "return", "confirm"):
        raise bad_request("There is no such action.")
    with session(request, ctx) as conn:
        row = _load(conn, request, ctx, placement_id, True)
        official.installed(row)
        if action == "commit":
            official.commit(conn, request.app.state.engine, ctx, row, payload.get("share_class_id"), payload.get("mark"))
        elif action == "ask":
            official.ask(conn, request.app.state.engine, ctx, row, payload.get("share_class_id"))
        elif action == "return":
            official.give_back(conn, ctx, row, payload.get("note"))
        else:
            official.confirm(conn, request.app.state.engine, ctx, row)
        return ok(_screen(conn, request, ctx, placement_id))
