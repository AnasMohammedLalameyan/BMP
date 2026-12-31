"""Updating the company's records from an activity: the popup after a save. The work is in app/updates/."""
from __future__ import annotations

from fastapi import APIRouter, Body, Depends, Request

from ..access import UserCtx
from ..deps import current_user, readable_company, session
from ..errors import bad_request
from ..responses import ok
from ..updates import service

router = APIRouter(tags=["record updates"])

SOURCES = ("meeting", "fla", "ipo")


@router.get("/companies/{company_id}/record-updates")
def states(company_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """For the badges on the lists: {meetings: {id: state}, placements: ..., fla: ..., ipo: ...}."""
    readable_company(ctx, company_id)
    with session(request, ctx, readonly=True) as conn:
        placements = conn.execute(
            """SELECT p.id, CASE WHEN p.official_at IS NOT NULL THEN 'posted' WHEN c.id IS NOT NULL THEN 'asked' WHEN p.official_request ? 'returned' THEN 'returned' ELSE 'open' END AS state
               FROM core.private_placement p LEFT JOIN ops.confirmation c ON c.id = (p.official_request ->> 'confirmation')::bigint AND c.status = 'pending' AND NOT c.is_archived
               WHERE p.company_id = %s AND NOT p.is_archived AND p.status <> 'Cancelled'""", (company_id,)).fetchall()
        there, engine = service.ready(conn), request.app.state.engine
        return ok({"meetings": service.states(conn, company_id) if there else {}, "placements": {r["id"]: r["state"] for r in placements},
                   **{k: service.other_states(conn, engine, ctx, k, company_id) if there else {} for k in ("fla", "ipo")}})


@router.get("/record-updates/{source}/{source_id}")
def screen(source: str, source_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    _known(source)
    with session(request, ctx, readonly=True) as conn:
        service.installed(conn)
        return ok(service.screen(conn, ctx, service.load(conn, request.app.state.engine, ctx, source, source_id)))


def _known(source: str) -> None:
    if source not in SOURCES:
        raise bad_request("There is no such activity.")


def _change(source: str, source_id: int, request: Request, ctx: UserCtx, run, status: int = 200):
    _known(source)
    engine = request.app.state.engine
    with session(request, ctx) as conn:
        service.installed(conn)
        m = service.load(conn, engine, ctx, source, source_id, write=True)
        run(conn, m)
        return ok(service.screen(conn, ctx, service.load(conn, engine, ctx, source, source_id)), status)


@router.post("/record-updates/{source}/{source_id}/lines")
def add_line(source: str, source_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """{kind, values, agenda_item_id?}, or {kind, agenda_item_id, set_aside: true} when an agenda item changes nothing."""
    return _change(source, source_id, request, ctx, lambda conn, m: service.add(conn, ctx, m, payload), 201)


@router.patch("/record-updates/{source}/{source_id}/lines/{line_id}")
def change_line(source: str, source_id: int, line_id: int, request: Request, payload: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    return _change(source, source_id, request, ctx, lambda conn, m: service.change(conn, m, line_id, payload))


@router.post("/record-updates/{source}/{source_id}/lines/{line_id}/archive")
def remove_line(source: str, source_id: int, line_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    return _change(source, source_id, request, ctx, lambda conn, m: service.remove(conn, ctx, m, line_id))


@router.post("/record-updates/{source}/{source_id}/{action}")
def act(source: str, source_id: int, action: str, request: Request, payload: dict = Body(default={}), ctx: UserCtx = Depends(current_user)):
    """action: commit {picks, lines} - the popup's one button; ask, return {note}, or confirm (by someone else, or an administrator: this writes the records)."""
    engine = request.app.state.engine
    run = {"commit": lambda conn, m: service.commit(conn, engine, ctx, m, payload), "ask": lambda conn, m: service.ask(conn, ctx, m), "return": lambda conn, m: service.give_back(conn, ctx, m, payload.get("note")),
           "confirm": lambda conn, m: service.confirm(conn, engine, ctx, m)}.get(action)
    if run is None:
        raise bad_request("There is no such action.")
    return _change(source, source_id, request, ctx, run)
