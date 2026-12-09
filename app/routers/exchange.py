"""BSE / NSE filings for a listed client company (schema `exchange`, collected by the separate refresh worker).

Company access is checked on every route (read for GET, write/admin for changes) and again by row-level security.
The exchange tables are not generic entities: rows here are written with explicit SQL under the signed-in person's
session. The one change to a core table (setting the company's ISIN when it is first linked) goes through the engine.

The rule the whole module turns on, carried over from the previous tool: "we could not check" is never shown as
"they did not file". An obligation's status comes from the checker, which downgrades any verdict asserted from the
ABSENCE of a filing to `unverified` when the feed it depends on failed or has never run.
"""
from __future__ import annotations

import os
from datetime import date, datetime, time

from fastapi import APIRouter, Body, Depends, Request

from ..access import UserCtx
from ..deps import current_user, readable_company, session, writable_company
from ..errors import ApiError, bad_request, conflict, not_found
from ..exchange.api_requests import AI
from ..exchange.models.domain import ORIGIN_AUDITOR, Event
from ..exchange.models.models import STATUS
from ..exchange.pipeline import RefreshPipeline
from ..exchange.refresh import load_config
from ..exchange.store import ExchangeStore
from ..exchange.util import ensure_indian, financial_year_window, get_indian_now
from ..minutes_service import fy_window as minutes_fy_window
from ..responses import ok

router = APIRouter(prefix="/exchange", tags=["exchange"])

EXCHANGES = ("BSE", "NSE")

#: What a person may put on record by hand: occurrences (meetings), never the calendar's quarter / year ends.
CREATABLE_EVENTS = ("board_meeting_financial_results", "board_meeting_no_financial_results", "agm")

STATUS_LABELS = {
    STATUS.FILED: "Filed on time", STATUS.LATE: "Filed late", STATUS.NOT_FILED: "Not filed",
    STATUS.PRESENT: "Present", STATUS.ABSENT: "Absent", STATUS.PENDING: "Not yet due",
    STATUS.UNVERIFIED: "Could not verify", STATUS.NOT_IMPLEMENTED: "Not covered by a feed",
}
#: How each status reads on screen: finding (a breach is alleged), ok, open, unknown.
STATUS_TONE = {
    STATUS.FILED: "ok", STATUS.PRESENT: "ok", STATUS.LATE: "finding", STATUS.NOT_FILED: "finding",
    STATUS.ABSENT: "finding", STATUS.PENDING: "open", STATUS.UNVERIFIED: "unknown", STATUS.NOT_IMPLEMENTED: "unknown",
}
RUN_LABELS = {"ok": "Read", "empty": "Read: nothing filed", "blocked": "Blocked by the exchange",
              "schema_drift": "The exchange changed its format", "error": "Could not be read"}


def config(request: Request):
    cfg = getattr(request.app.state, "exchange_config", None)
    if cfg is None:
        sources, events = load_config()
        cfg = request.app.state.exchange_config = {"sources": sources, "events": events,
                                                   "source_by_id": {s.id: s for s in sources}}
    return cfg


def enabled_exchanges() -> list[str]:
    raw = os.environ.get("EXCHANGE_SOURCES") or "BSE,NSE"
    return [x.strip().upper() for x in raw.split(",") if x.strip().upper() in EXCHANGES]


def _fy_window(fy: str | None):
    """The year's window as India-local datetimes. Validated the same way as the meeting registers (2025-26 only)."""
    if not fy:
        return None, None
    minutes_fy_window(fy)                       # raises the standard 422 for anything but a real "2025-26" year
    start, end = financial_year_window(fy)
    return ensure_indian(start), ensure_indian(end)


def _exchange(value: str | None, required: bool = False) -> str | None:
    if not value:
        if required:
            raise bad_request("Choose an exchange", {"exchange": "Required"})
        return None
    value = value.strip().upper()
    if value not in EXCHANGES:
        raise bad_request("Exchange must be BSE or NSE", {"exchange": "BSE or NSE"})
    return value


def _listing_out(r) -> dict:
    return {"id": r["id"], "exchange": r["exchange"], "identifier": r["identifier"], "symbol": r["symbol"],
            "name": r["name"], "segment": r["segment"], "tracked_from": r["tracked_from"]}


def _latest_job(conn, company_id: int):
    row = conn.execute("""SELECT id, status, requested_at, started_at, finished_at, progress, error
                          FROM exchange.refresh_job WHERE company_id = %s ORDER BY requested_at DESC, id DESC LIMIT 1""",
                       (company_id,)).fetchone()
    return dict(row) if row else None


def _queue_job(conn, company_id: int, user_id: int) -> dict:
    open_job = conn.execute("SELECT id FROM exchange.refresh_job WHERE company_id = %s AND status IN ('queued','running')",
                            (company_id,)).fetchone()
    if open_job:
        raise conflict("A refresh for this company is already queued or running.", "refresh_open")
    conn.execute("INSERT INTO exchange.refresh_job (company_id, requested_by) VALUES (%s, %s)", (company_id, user_id))
    return _latest_job(conn, company_id)


# ------------------------------------------------------------------------------------------------- reference data
@router.get("/meta")
def meta(request: Request, ctx: UserCtx = Depends(current_user)):
    cfg = config(request)
    events = cfg["events"]
    return ok({
        "exchanges": enabled_exchanges(),
        "statuses": [{"key": k, "label": v, "tone": STATUS_TONE[k]} for k, v in STATUS_LABELS.items()],
        "creatable_events": [{"type": t, "name": events[t].name,
                              "exchanges": [x for x in EXCHANGES if (events[t].evidence or {}).get(x) is not None]}
                             for t in CREATABLE_EVENTS if t in events],
        "ai_enabled": AI().enabled,
    })


@router.get("/directory")
def directory(request: Request, q: str = "", exchange: str | None = None, ctx: UserCtx = Depends(current_user)):
    """Search the exchanges' own company lists (public data) by name, scrip code, symbol or ISIN."""
    q = (q or "").strip()
    if len(q) < 2:
        return ok({"results": [], "loaded": None})
    exchange = _exchange(exchange)
    with session(request, ctx, readonly=True) as conn:
        params: dict = {"q": f"%{q.lower()}%", "exact": q.upper()}
        sql = ("SELECT exchange, identifier, isin, symbol, name, segment FROM exchange.listed_company WHERE is_active "
               "AND (lower(name) LIKE %(q)s OR lower(symbol) LIKE %(q)s OR identifier = %(exact)s OR isin = %(exact)s)")
        if exchange:
            sql += " AND exchange = %(ex)s"
            params["ex"] = exchange
        rows = conn.execute(sql + " ORDER BY (isin = %(exact)s) DESC, name LIMIT 20", params).fetchall()
        loaded = conn.execute("SELECT max(refreshed_at) AS at FROM exchange.listed_company").fetchone()["at"]
    return ok({"results": [dict(r) for r in rows], "loaded": loaded})


# ------------------------------------------------------------------------------------------------- one company
@router.get("/companies/{company_id}")
def company_summary(company_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    readable_company(ctx, company_id)
    with session(request, ctx, readonly=True) as conn:
        co = conn.execute("SELECT id, name, isin, is_listed, updated_at FROM core.company WHERE id = %s",
                          (company_id,)).fetchone()
        if co is None:
            raise not_found("Company")
        listings = conn.execute("SELECT * FROM exchange.company_listing WHERE company_id = %s AND NOT is_archived "
                                "ORDER BY exchange", (company_id,)).fetchall()
        last_run = conn.execute("SELECT max(started_at) AS at FROM exchange.collection_run WHERE company_id = %s",
                                (company_id,)).fetchone()["at"]
        job = _latest_job(conn, company_id)
    return ok({"company": dict(co), "listings": [_listing_out(l) for l in listings], "last_run_at": last_run,
               "job": job, "can_write": company_id in ctx.writable, "exchanges": enabled_exchanges()})


@router.post("/companies/{company_id}/listings")
def add_listing(company_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """Link the company to its listing, picked from the exchange's own list. Sets the company's ISIN if it has none,
    refuses a listing whose ISIN differs from the company's, and queues the first collection straight away."""
    writable_company(ctx, company_id)
    exchange = _exchange(body.get("exchange"), required=True)
    identifier = str(body.get("identifier") or "").strip()
    if not identifier:
        raise bad_request("Choose the company from the exchange's list", {"identifier": "Required"})
    try:
        tracked_from = date.fromisoformat(str(body.get("tracked_from") or ""))
    except ValueError:
        raise bad_request("Give the date collection should start from", {"tracked_from": "A date such as 2024-04-01"})
    if tracked_from > get_indian_now().date():
        raise bad_request("The start date cannot be in the future", {"tracked_from": "Not in the future"})
    with session(request, ctx) as conn:
        entry = conn.execute("SELECT * FROM exchange.listed_company WHERE exchange = %s AND identifier = %s AND is_active",
                             (exchange, identifier)).fetchone()
        if entry is None:
            raise bad_request("That company is not on the exchange's current list", {"identifier": "Not found"})
        co = conn.execute("SELECT id, isin, updated_at FROM core.company WHERE id = %s", (company_id,)).fetchone()
        if co is None:
            raise not_found("Company")
        if co["isin"] and co["isin"] != entry["isin"]:
            raise conflict(f"This listing's ISIN ({entry['isin']}) is not the company's ISIN ({co['isin']}).", "isin")
        if conn.execute("SELECT 1 FROM exchange.company_listing WHERE company_id = %s AND exchange = %s "
                        "AND NOT is_archived", (company_id, exchange)).fetchone():
            raise conflict(f"This company already has a {exchange} listing.", "duplicate")
        if not co["isin"]:
            request.app.state.engine.update(conn, "company", ctx, str(company_id),
                                            {"isin": entry["isin"], "updated_at": co["updated_at"]})
        row = conn.execute(
            """INSERT INTO exchange.company_listing (company_id, exchange, identifier, symbol, name, segment, tracked_from)
               VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING *""",
            (company_id, exchange, entry["identifier"], entry["symbol"], entry["name"], entry["segment"],
             tracked_from)).fetchone()
        job = None
        if not conn.execute("SELECT 1 FROM exchange.refresh_job WHERE company_id = %s AND status IN ('queued','running')",
                            (company_id,)).fetchone():
            job = _queue_job(conn, company_id, ctx.id)
    return ok({"listing": _listing_out(row), "job": job}, 201)


@router.post("/companies/{company_id}/listings/{listing_id}/archive")
def archive_listing(company_id: int, listing_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """Stop collecting for this listing. Its filings and verdicts stay on record."""
    writable_company(ctx, company_id)
    with session(request, ctx) as conn:
        cur = conn.execute("UPDATE exchange.company_listing SET is_archived = true, archived_at = now(), archived_by = %s "
                           "WHERE id = %s AND company_id = %s AND NOT is_archived", (ctx.id, listing_id, company_id))
        if cur.rowcount == 0:
            raise not_found("Listing")
    return ok({"archived": True})


@router.post("/companies/{company_id}/refresh")
def queue_refresh(company_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """Ask the worker to collect this company's feeds now (all of them, not only those due)."""
    writable_company(ctx, company_id)
    with session(request, ctx) as conn:
        if not conn.execute("SELECT 1 FROM exchange.company_listing WHERE company_id = %s AND NOT is_archived",
                            (company_id,)).fetchone():
            raise bad_request("Link the company to its BSE or NSE listing first")
        return ok({"job": _queue_job(conn, company_id, ctx.id)}, 202)


@router.get("/companies/{company_id}/refresh")
def refresh_status(company_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    readable_company(ctx, company_id)
    with session(request, ctx, readonly=True) as conn:
        return ok({"job": _latest_job(conn, company_id)})


# ------------------------------------------------------------------------------------------------- what was found
def _filed_at(f):
    return f.filing_submission_datetime or f.filing_dissemination_datetime


@router.get("/companies/{company_id}/compliance")
def compliance(company_id: int, request: Request, fy: str | None = None, exchange: str | None = None,
               ctx: UserCtx = Depends(current_user)):
    """Every event in the year (by the date it is ABOUT) with its obligations: due date, the date it was filed, how
    many days late, and the checker's verdict."""
    readable_company(ctx, company_id)
    exchange = _exchange(exchange)
    start, end = _fy_window(fy)
    cfg = config(request)
    store = ExchangeStore(request.app.state.db, ctx.id)
    out, counts = [], {}
    for e in store.get_events(company_id, start):
        if end is not None and e.event_datetime > end:
            continue
        if exchange and e.exchange != exchange:
            continue
        definition = cfg["events"].get(e.event_type)
        items = []
        for o in e.obligations:
            odef = definition.obligations.get(o.obligation_type) if definition else None
            filed = min((_filed_at(f) for f in o.evidence_filings if _filed_at(f)), default=None)
            days_late = (filed.date() - o.due_at.date()).days if filed and o.due_at and filed > o.due_at else None
            evidence_source = (odef.evidence.get(e.exchange).source_id
                               if odef and odef.evidence.get(e.exchange) else None)
            src = cfg["source_by_id"].get(evidence_source)
            counts[o.status] = counts.get(o.status, 0) + 1
            items.append({"id": o.obligation_id, "type": o.obligation_type,
                          "name": odef.name if odef else o.obligation_type, "regulation": o.regulation_id,
                          "due_at": o.due_at, "status": o.status, "status_label": STATUS_LABELS.get(o.status, o.status),
                          "tone": STATUS_TONE.get(o.status, "unknown"), "filed_at": filed, "days_late": days_late,
                          "source": src.document_name if src else None,
                          "evidence": [{"headline": f.headline, "url": f.document_url, "filed_at": _filed_at(f)}
                                       for f in o.evidence_filings]})
        out.append({"id": e.event_id, "type": e.event_type, "name": definition.name if definition else e.event_type,
                    "exchange": e.exchange, "at": e.event_datetime, "origin": e.origin, "note": e.note,
                    "obligations": items})
    return ok({"events": out, "counts": counts, "statuses": STATUS_LABELS})


@router.get("/companies/{company_id}/filings")
def filings(company_id: int, request: Request, fy: str | None = None, exchange: str | None = None,
            type: str | None = None, page: int = 1, size: int = 50, ctx: UserCtx = Depends(current_user)):
    readable_company(ctx, company_id)
    exchange = _exchange(exchange)
    start, end = _fy_window(fy)
    size = max(1, min(size, 200))
    page = max(1, page)
    cfg = config(request)
    where, params = ["company_id = %(cid)s"], {"cid": company_id}
    if start is not None:
        where.append("coalesce(submitted_at, disseminated_at) BETWEEN %(s)s AND %(e)s")
        params.update(s=start, e=end)
    if exchange:
        where.append("exchange = %(ex)s")
        params["ex"] = exchange
    if type:
        where.append("filing_type = %(t)s")
        params["t"] = type
    sql_where = " AND ".join(where)
    with session(request, ctx, readonly=True) as conn:
        total = conn.execute(f"SELECT count(*) AS n FROM exchange.filing WHERE {sql_where}", params).fetchone()["n"]
        rows = conn.execute(
            f"""SELECT id, exchange, filing_type, headline, document_url, submitted_at, disseminated_at
                FROM exchange.filing WHERE {sql_where}
                ORDER BY coalesce(submitted_at, disseminated_at) DESC, id DESC LIMIT %(lim)s OFFSET %(off)s""",
            {**params, "lim": size, "off": (page - 1) * size}).fetchall()
        types = conn.execute("SELECT filing_type, count(*) AS n FROM exchange.filing WHERE company_id = %s "
                             "GROUP BY filing_type ORDER BY filing_type", (company_id,)).fetchall()
    label = lambda t: cfg["source_by_id"][t].document_name if t in cfg["source_by_id"] else t   # noqa: E731
    return ok({"total": total, "page": page, "size": size,
               "rows": [{**dict(r), "type_label": label(r["filing_type"])} for r in rows],
               "types": [{"type": t["filing_type"], "label": label(t["filing_type"]), "count": t["n"]} for t in types]})


@router.get("/companies/{company_id}/sources")
def sources(company_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """The collection log: for each feed the company's listings use, the latest attempt and when it is tried next.
    This is what explains a grey "could not verify": it names the feed that failed and why."""
    readable_company(ctx, company_id)
    cfg = config(request)
    with session(request, ctx, readonly=True) as conn:
        listings = conn.execute("SELECT id, exchange FROM exchange.company_listing WHERE company_id = %s "
                                "AND NOT is_archived", (company_id,)).fetchall()
        runs = {(r["listing_id"], r["source_id"]): r for r in conn.execute(
            """SELECT DISTINCT ON (listing_id, source_id) listing_id, source_id, started_at, status, record_count, error
               FROM exchange.collection_run WHERE company_id = %s ORDER BY listing_id, source_id, started_at DESC, id DESC""",
            (company_id,)).fetchall()}
        cursors = {(r["listing_id"], r["source_id"]): r for r in conn.execute(
            "SELECT listing_id, source_id, cursor_at, next_attempt_at FROM exchange.source_cursor WHERE company_id = %s",
            (company_id,)).fetchall()}
    out = []
    for l in listings:
        if l["exchange"] not in enabled_exchanges():
            continue
        for s in cfg["sources"]:
            if s.exchange != l["exchange"]:
                continue
            run, cur = runs.get((l["id"], s.id)), cursors.get((l["id"], s.id))
            out.append({"source": s.id, "name": s.document_name, "exchange": s.exchange,
                        "status": run["status"] if run else None,
                        "status_label": RUN_LABELS.get(run["status"], run["status"]) if run else "Not yet read",
                        "verified": bool(run and run["status"] in ("ok", "empty")),
                        "last_attempt": run["started_at"] if run else None,
                        "records": run["record_count"] if run else None, "error": run["error"] if run else None,
                        "next_attempt": cur["next_attempt_at"] if cur else None})
    return ok({"sources": out})


# ------------------------------------------------------------------------------------------------- an occurrence by hand
def _parse_moment(body: dict) -> datetime:
    try:
        d = date.fromisoformat(str(body.get("date") or ""))
    except ValueError:
        raise bad_request("Give the date of the meeting", {"date": "A date such as 2025-08-12"})
    raw = str(body.get("time") or "").strip()
    try:
        t = time.fromisoformat(raw) if raw else time(11, 0)
    except ValueError:
        raise bad_request("Time must look like 14:30", {"time": "Such as 14:30"})
    return ensure_indian(datetime.combine(d, t.replace(second=0, microsecond=0)))


def _metadata(definition, exchange: str, moment: datetime, flags: dict | None) -> dict:
    """The event's metadata built from events.json, never typed (as before): a hand-typed key that missed by a suffix
    would find no evidence and allege a breach that never happened."""
    evidence = (definition.evidence or {}).get(exchange)
    if evidence is None:
        return {}
    flags = flags or {}
    meta: dict = {}
    for key in list(evidence.result_key or ()) + list(evidence.true_keys or ()):
        if not key:
            continue
        if key == evidence.key or key.endswith("_datetime"):
            meta[key] = moment.isoformat()
        elif key.endswith("_date"):
            meta[key] = f"{moment:%Y-%m-%d}"
        else:
            meta[key] = "FALSE" if flags.get(key) is False else "TRUE"
    if evidence.key and evidence.key not in meta:
        meta[evidence.key] = moment.isoformat()
    return meta


@router.post("/companies/{company_id}/events")
def add_event(company_id: int, request: Request, body: dict = Body(...), ctx: UserCtx = Depends(current_user)):
    """Put on record a meeting no filing disclosed, so its obligations are checked (a meeting held and never
    intimated must not read as "nothing due"). Its obligations get a verdict straight away."""
    writable_company(ctx, company_id)
    cfg = config(request)
    event_type = str(body.get("event_type") or "")
    if event_type not in CREATABLE_EVENTS or event_type not in cfg["events"]:
        raise bad_request("Choose the kind of meeting", {"event_type": "Board meeting or AGM"})
    definition = cfg["events"][event_type]
    exchange = _exchange(body.get("exchange"), required=True)
    if (definition.evidence or {}).get(exchange) is None:
        raise bad_request(f"{definition.name} is not tracked on {exchange}", {"exchange": "Not tracked there"})
    moment = _parse_moment(body)
    store = ExchangeStore(request.app.state.db, ctx.id)
    listing = next((l for l in store.listings_for_company(company_id) if l.exchange == exchange), None)
    if listing is None:
        raise bad_request(f"The company has no {exchange} listing", {"exchange": "No listing"})
    if listing.tracked_from and moment.date() < listing.tracked_from:
        raise bad_request(f"That date is before collection starts for this listing ({listing.tracked_from:%d %b %Y})",
                          {"date": "Before the tracked period"})
    if moment > get_indian_now():
        raise bad_request("A meeting can be put on record only once it has been held", {"date": "Not in the future"})
    with session(request, ctx, readonly=True) as conn:
        same_day = conn.execute(
            """SELECT origin FROM exchange.event WHERE company_id = %s AND exchange = %s AND event_type = %s
               AND NOT is_archived AND (event_at AT TIME ZONE 'Asia/Kolkata')::date = %s LIMIT 1""",
            (company_id, exchange, event_type, moment.date())).fetchone()
    if same_day:
        raise conflict(f"A {definition.name} on {moment:%d %b %Y} is already on record for {exchange}"
                       + ("" if same_day["origin"] == ORIGIN_AUDITOR else ": it came from a filing"), "duplicate")
    note = str(body.get("note") or "").strip() or None
    event = store.add_event(Event(company_id=company_id, exchange=exchange, event_type=event_type, event_datetime=moment,
                                  event_metadata=_metadata(definition, exchange, moment, body.get("flags")),
                                  origin=ORIGIN_AUDITOR, created_by=ctx.id, note=note))
    if event is None:
        raise conflict("That meeting is already on record.", "duplicate")
    pipe = RefreshPipeline(store, {}, AI(enabled=False), cfg["events"], cfg["sources"], queue=None)
    pipe.generate_obligations(company_id, moment)
    pipe.check_obligations(company_id)
    return ok({"event_id": event.event_id}, 201)


@router.post("/companies/{company_id}/events/{event_id}/withdraw")
def withdraw_event(company_id: int, event_id: int, request: Request, ctx: UserCtx = Depends(current_user)):
    """Withdraw a meeting a person put on record (archived with its obligations, never deleted). A meeting that came
    from a filing cannot be withdrawn: it is what the exchange published."""
    writable_company(ctx, company_id)
    with session(request, ctx) as conn:
        ev = conn.execute("SELECT origin FROM exchange.event WHERE id = %s AND company_id = %s AND NOT is_archived",
                          (event_id, company_id)).fetchone()
        if ev is None:
            raise not_found("Meeting")
        if ev["origin"] != ORIGIN_AUDITOR:
            raise ApiError(409, "from_feed", "This meeting came from an exchange filing and cannot be withdrawn.")
        conn.execute("UPDATE exchange.event SET is_archived = true, archived_at = now(), archived_by = %s WHERE id = %s",
                     (ctx.id, event_id))
        n = conn.execute("UPDATE exchange.obligation SET is_archived = true, archived_at = now(), archived_by = %s "
                         "WHERE event_id = %s AND NOT is_archived", (ctx.id, event_id)).rowcount
    return ok({"withdrawn": True, "obligations": n})
