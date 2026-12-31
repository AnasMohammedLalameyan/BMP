"""AI for the FLA return. Everything here suggests or drafts; nothing is saved or sent. Each call belongs to one return the person may
see, and the database connection is closed before the (slow) model is called."""
from __future__ import annotations

import json

from fastapi import APIRouter, Body, Depends, File, Form, Request, UploadFile

from ..access import UserCtx
from ..ai import fla as ai
from ..deps import current_user, session
from ..errors import bad_request, conflict
from ..fla import imports, service, statements
from ..responses import ok
from .ai import require_ai
from .drafting import _read_upload
from .fla import LIMIT, _detail
from .placement_ai import _text

router = APIRouter(prefix="/ai", tags=["ai for the fla return"])


@router.post("/fla/{return_id}/ask")
def ask(return_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """From what is recorded about this return, and the guidance on the form."""
    s = require_ai(request)
    question = _text(body, "question", 500, "Please type a question.")
    with session(request, ctx, readonly=True) as conn:
        d = _detail(conn, request, ctx, return_id)
    return ok(ai.ask(s, question, ai.facts(d, d["letters"], d["papers"], d["files"], d["sources"]), d["parties"], meta={"fla": return_id}))


@router.post("/fla/{return_id}/lines")
def lines(return_id: int, request: Request, file: UploadFile = File(...), kind: str = Form(...), picks: str = Form(...), party_id: int | None = Form(None), ctx: UserCtx = Depends(current_user)):
    """Lines for what was not found in a file that is open for review. picks: {input: [line ids]} as they stand there; the empty ones are looked for."""
    s = require_ai(request)
    name, raw = _read_upload(file, LIMIT, statements.TYPES)
    try:
        chosen = json.loads(picks)
    except ValueError:
        chosen = None
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id, write=True, draft=True, lock=False)
        if kind == "fla_file":
            raise bad_request("An FLA return in Excel is read without AI.", {"kind": "Not valid"})
        party = imports.party_for(conn, row, kind, party_id, lock=False)
        st, parties = imports._statements(conn, row, kind, party, raw), service.parties_of(conn, row["id"])
    inputs = {i for _, _, parts in imports._rows(st.overseas) for _, i in parts}
    if not any(p["kind"] == "fdi_10" for p in parties):
        inputs -= {"payable", "receivable"}
    if not isinstance(chosen, dict) or any(k not in imports.INPUTS or not isinstance(v, list) or any(not isinstance(x, str) or x not in st.lines for x in v) for k, v in chosen.items()):
        raise bad_request("The choices do not match this file. Read it again.")
    wanted = [k for k in imports.INPUTS if k in inputs and not chosen.get(k)]
    if not wanted:
        raise conflict("A line is already chosen for every item.")
    return ok(ai.lines(s, st, chosen, wanted, parties, meta={"fla": return_id}))


@router.post("/fla/{return_id}/message")
def message(return_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    s, kind = require_ai(request), body.get("kind")
    if kind not in ai.MESSAGES:
        raise bad_request("Choose the kind of message.", {"kind": "Choose one"})
    with session(request, ctx, readonly=True) as conn:
        row = service.load(conn, request.app.state.engine, ctx, return_id, write=True, lock=False)
        d = _detail(conn, request, ctx, return_id)
    if row["status"] in (service.FILED, service.NOT_DUE):
        raise conflict(f"This return is marked {row['status'].lower()}, so there is nothing to ask for.")
    need = []
    if kind == "nil":
        if service.outstanding(row, d["parties"]):
            raise conflict("This return shows foreign investment at 31 March, so it is due. Correct Sections 2 to 4 first if that is wrong.")
    else:
        need = ai.awaited(d, d["letters"])
        if not need:
            raise conflict("Nothing is missing that the client has to give. See Checks for what is left to do here.")
    return ok(ai.message(s, kind, d, need, meta={"fla": return_id}))


@router.get("/fla-messages")
def messages(ctx: UserCtx = Depends(current_user)):
    return ok({"kinds": [{"key": k, "label": m[0]} for k, m in ai.MESSAGES.items()]})
