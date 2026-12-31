"""Private Placement (Activities Dashboard): issues, their allottees, checklist, required documents, compliance check and
history. The work is in app/placement; approvals of a step use the shared /activities/tasks/{id}/confirmations routes."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, Query, Request

from ..access import UserCtx
from ..deps import current_user, privileged_session, readable_company, session, writable_company
from ..errors import bad_request, not_found
from ..placement import service
from ..responses import ok
from .activities import _instance_detail, move_task

router = APIRouter(tags=["private placement"])


def _detail(conn, request: Request, ctx: UserCtx, placement_id: int) -> dict:
    row = service.load(conn, request.app.state.engine, ctx, placement_id)
    # the checklist of an archived issue is archived with it, but can still be read
    return service.detail(conn, ctx, row, _instance_detail(conn, request, ctx, row["activity_instance_id"])["tasks"])


@router.get("/companies/{company_id}/placements")
def placements(company_id: int, request: Request, archived: bool = False, ctx: UserCtx = Depends(current_user)):
    readable_company(ctx, company_id)
    with session(request, ctx, readonly=True) as conn:
        return ok({"placements": service.listing(conn, company_id, archived), "can_write": company_id in ctx.writable})


@router.post("/companies/{company_id}/placements")
def start(company_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {security_type, start_date, ...any field of the issue}"""
    writable_company(ctx, company_id)
    with session(request, ctx) as conn:
        new_id = service.start(conn, request.app.state.engine, ctx, company_id, payload)
        return ok(_detail(conn, request, ctx, new_id), 201)


@router.get("/placements/{placement_id}")
def placement(placement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        return ok(_detail(conn, request, ctx, placement_id))


@router.patch("/placements/{placement_id}")
def edit(placement_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        service.update(conn, engine, ctx, service.load(conn, engine, ctx, placement_id, write=True), payload)
        return ok(_detail(conn, request, ctx, placement_id))


def _set_archived(placement_id: int, request: Request, ctx: UserCtx, archived: bool):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        service.set_archived(conn, engine, ctx, service.load(conn, engine, ctx, placement_id), archived)
    return ok({"id": placement_id, "is_archived": archived})


@router.post("/placements/{placement_id}/archive")
def archive(placement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _set_archived(placement_id, request, ctx, True)


@router.post("/placements/{placement_id}/restore")
def restore(placement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _set_archived(placement_id, request, ctx, False)


# ---- checklist ----------------------------------------------------------------------------
@router.patch("/placements/{placement_id}/steps/{task_id}")
def edit_step(placement_id: int, task_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {due_date?, assigned_to?, notes?, updated_at}"""
    with session(request, ctx) as conn:
        row = service.load(conn, request.app.state.engine, ctx, placement_id, write=True)
        service.edit_task(conn, row, service.task_of(conn, row, task_id), payload)
        return ok(_detail(conn, request, ctx, placement_id))


@router.post("/placements/{placement_id}/steps/{task_id}/status")
def step_status(placement_id: int, task_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """payload: {status, done_on?}. Completing a statutory event records its date in the same transaction."""
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        row = service.load(conn, engine, ctx, placement_id, write=True)
        task = service.task_of(conn, row, task_id)
        move_task(conn, request, ctx, task_id, {"status": payload.get("status")})
        if payload.get("status") == "completed":
            service.record_step_date(conn, engine, ctx, row, task["step_key"], payload.get("done_on"))
        service.after_step(conn, row)
        return ok(_detail(conn, request, ctx, placement_id))


@router.patch("/placements/{placement_id}/required-documents/{document_id}")
def required_document(placement_id: int, document_id: int, request: Request, payload: dict = Body(...),
                      ctx: UserCtx = Depends(current_user)):
    """payload: {status?, prepared_by?, executed_by?, remarks?, document_id?, updated_at}"""
    engine = request.app.state.engine
    service.version_of(payload)
    allowed = {"status", "prepared_by", "executed_by", "remarks", "document_id", "updated_at"}
    if set(payload) - allowed:
        raise bad_request("Some fields cannot be changed.", {f: "Cannot be changed" for f in set(payload) - allowed})
    with session(request, ctx) as conn:
        service.load(conn, engine, ctx, placement_id, write=True)
        _child(conn, engine, ctx, "placement_required_document", document_id, placement_id)
        engine.update(conn, "placement_required_document", ctx, str(document_id), payload)
        return ok(_detail(conn, request, ctx, placement_id))


def _child(conn, engine, ctx: UserCtx, key: str, pk: int, placement_id: int) -> dict:
    row = engine.get(conn, key, ctx, str(pk))
    if row["placement_id"] != placement_id:
        raise not_found()
    return row


# ---- allottees ----------------------------------------------------------------------------
def _clean_allottee(payload: dict) -> dict:
    out = {k: v for k, v in payload.items() if k not in ("placement_id", "company_id", "allotment_id")}
    if out.get("pan"):
        out["pan"] = str(out["pan"]).strip().upper()
    lo, hi = out.get("distinctive_from"), out.get("distinctive_to")
    try:
        if lo not in (None, "") and hi not in (None, "") and int(hi) < int(lo):
            raise bad_request("Please correct the highlighted fields.", {"distinctive_to": "Must not be before the first number"})
    except (TypeError, ValueError):
        pass                                                       # the entity engine reports a value that is not a number
    return out


@router.get("/placements/{placement_id}/allottees")
def allottees(placement_id: int, request: Request, q: str | None = None, page: int = Query(1, ge=1),
              size: int = Query(50, ge=1, le=500), ctx: UserCtx = Depends(current_user)):
    engine = request.app.state.engine
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, engine, ctx, placement_id)
        data = engine.list(conn, "placement_allottee", ctx, q=q, filters={"placement_id": placement_id}, page=page, size=size)
        after = service.capital_position(row)["after_shares"]
        for a in data["rows"]:
            n = a["number_of_securities"]
            a["due"] = a["amount_payable"] if a["amount_payable"] is not None else (
                n * row["issue_price"] if n is not None and row["issue_price"] is not None else None)
            a["percent_after"] = round(100 * n / after, 4) if n and after and row["security_type"] in service.compliance.SHARE_CLASS else None
        return ok({**data, "figures": service.allottee_figures(conn, row)})


@router.post("/placements/{placement_id}/allottees")
def add_allottee(placement_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        row = service.load(conn, engine, ctx, placement_id, write=True)
        new = engine.create(conn, "placement_allottee", ctx, {**_clean_allottee(payload), "placement_id": placement_id,
                                                              "company_id": row["company_id"]})
        return ok({"row": new}, 201)


@router.patch("/placements/{placement_id}/allottees/{allottee_id}")
def edit_allottee(placement_id: int, allottee_id: int, request: Request, payload: dict = Body(...),
                  ctx: UserCtx = Depends(current_user)):
    engine = request.app.state.engine
    service.version_of(payload)
    with session(request, ctx) as conn:
        service.load(conn, engine, ctx, placement_id, write=True)
        old = _child(conn, engine, ctx, "placement_allottee", allottee_id, placement_id)
        merged = {**{k: old[k] for k in ("distinctive_from", "distinctive_to")}, **payload}
        return ok({"row": engine.update(conn, "placement_allottee", ctx, str(allottee_id), _clean_allottee(merged))})


@router.post("/placements/{placement_id}/allottees/{allottee_id}/archive")
def remove_allottee(placement_id: int, allottee_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        service.load(conn, engine, ctx, placement_id, write=True)
        _child(conn, engine, ctx, "placement_allottee", allottee_id, placement_id)
        return ok({"row": engine.set_archived(conn, "placement_allottee", ctx, str(allottee_id), True)})


# ---- compliance check and history ---------------------------------------------------------
@router.get("/placements/{placement_id}/compliance")
def compliance(placement_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        out = service.findings(conn, service.load(conn, request.app.state.engine, ctx, placement_id))
    return ok({"findings": out, "counts": {level: sum(f["level"] == level for f in out) for level in ("fail", "warn", "pass", "note")}})


@router.get("/placements/{placement_id}/history")
def history(placement_id: int, request: Request, limit: int = Query(100, ge=1, le=500), offset: int = Query(0, ge=0),
            ctx: UserCtx = Depends(current_user)):
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, placement_id)
    with privileged_session(request, ctx, readonly=True) as conn:
        entries = service.history(conn, row, limit + 1, offset)
    return ok({"entries": entries[:limit], "has_more": len(entries) > limit})
