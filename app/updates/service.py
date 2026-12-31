"""From an activity to the company's records: propose, ask, return, confirm.

What a meeting decided is read from its agenda and the text under each item (kinds.suggest, reader.py); an FLA return and an IPO engagement
propose what they hold (activities.py). A proposal is not stored: it is worked out each time the popup opens, and stored only when it is
asked for. One person asks and another confirms (ops.confirmation; the table refuses the same person too, unless an administrator, whose
row then says so). A change is worked out again when it is confirmed: if the activity or the records have changed in between, it has to be
looked at again. All the changes of one request are written together or not at all. Private placements keep their own posting
(app/placement/official.py)."""
from __future__ import annotations

import hashlib
import json

from psycopg.types.json import Jsonb

from ..access import UserCtx
from ..drafting.fmt import fmt_date
from ..errors import ApiError, bad_request, conflict, forbidden, not_found
from ..minutes_compliance import BY_KEY
from ..minutes_service import register_of
from . import activities, reader
from .kinds import KINDS, Plan, clean, form_name, known, suggest, write

SUBJECT = {"meeting": "meeting_updates", "fla": "fla_updates", "ipo": "ipo_updates"}


def ready(conn) -> bool:
    return conn.execute("SELECT to_regclass('core.record_update') IS NOT NULL AS t").fetchone()["t"]


def installed(conn) -> None:
    if not ready(conn):
        raise ApiError(501, "not_configured", "Updating the company's records from an activity needs the database update 028, which has not been applied yet.")


def alone(conn, ctx: UserCtx) -> bool:
    """May this user confirm what they asked for themself? An administrator, once migration 029 is in place."""
    return ctx.is_admin and conn.execute("SELECT 1 FROM information_schema.columns WHERE table_schema = 'core' AND table_name = 'record_update' AND column_name = 'confirmed_alone'").fetchone() is not None


def load(conn, engine, ctx: UserCtx, source: str, source_id: int, write: bool = False) -> dict:       # noqa: A002
    """The activity a popup belongs to, with what the plans need to know of it."""
    if source == "meeting":
        return meeting(conn, ctx, source_id, write)
    m = activities.LOAD[source](conn, engine, ctx, source_id, write)
    c = conn.execute("SELECT name, current_date AS today FROM core.company WHERE id = %s", (m["company_id"],)).fetchone()
    return {**m, "source": source, "id": source_id, "company": c["name"], "today": c["today"], "day": None}


def meeting(conn, ctx: UserCtx, meeting_id: int, write: bool = False) -> dict:       # noqa: A002
    row = conn.execute(
        """SELECT m.id, m.company_id, m.meeting_date AS date, m.meeting_number, m.status, t.code AS type_code, c.name AS committee, co.name AS company, current_date AS today
           FROM core.meeting m JOIN core.company co ON co.id = m.company_id JOIN core.lookup_value t ON t.id = m.meeting_type_id LEFT JOIN core.committee c ON c.id = m.committee_id
           WHERE m.id = %s AND NOT m.is_archived""", (meeting_id,)).fetchone()
    if row is None or row["company_id"] not in ctx.access:
        raise not_found("Meeting")
    if write and row["company_id"] not in ctx.writable:
        raise forbidden("You have read-only access to this company")
    row["source"], row["day"] = "meeting", row["date"].isoformat()
    reg = register_of(row["type_code"], row["committee"])
    row["name"] = BY_KEY[reg][1] if reg else row["committee"] or "Meeting"
    row["title"] = f"{row['name']}{', ' + row['meeting_number'] if row['meeting_number'] else ''}, {fmt_date(row['date'])}"
    row["wait"] = ("This meeting was cancelled." if row["status"] == "cancelled" else
                   f"The meeting is on {fmt_date(row['date'])} and has not been held yet." if row["date"] > row["today"] else None)
    return row


def _items(conn, meeting_ids: list[int]) -> list[dict]:
    return conn.execute("SELECT id, meeting_id, item_no, text, forms, minutes_preamble, resolution_text, is_archived FROM core.meeting_agenda_item WHERE meeting_id = ANY(%s::bigint[]) ORDER BY item_no, id", (meeting_ids,)).fetchall()


def _lines(conn, source: str, ids: list[int]) -> list[dict]:
    return conn.execute(
        """SELECT r.*, p.name AS posted_by_name, b.name AS returned_by_name FROM core.record_update r LEFT JOIN core.app_user p ON p.id = r.posted_by
           LEFT JOIN core.app_user b ON b.id = r.returned_by
           WHERE r.source_type = %s AND r.source_id = ANY(%s::bigint[]) AND NOT r.is_archived ORDER BY r.id""", (source, ids)).fetchall()


def _additional(conn, company_ids: list[int]) -> set[int]:
    return {r["company_id"] for r in conn.execute("SELECT DISTINCT company_id FROM core.directorship WHERE company_id = ANY(%s::bigint[]) AND is_additional AND end_date IS NULL AND NOT is_archived", (company_ids,))}


def _who(kind: str, v: dict) -> str:
    """Tells two changes of one kind under one agenda item apart."""
    return form_name(v.get("form_name")) if kind == "filing" else str(v.get("directorship_id") or v.get("share_class_id") or reader.flat(v.get("full_name")) or v.get("member_id") or v.get("who") or "")


def _open(conn, m: dict, items: list[dict], lines: list[dict], additional: bool, have: dict | None) -> list[dict]:
    """What the activity points to and nobody has dealt with yet. `have`: the records names are matched against; without it only the kinds are told."""
    if m["source"] != "meeting":
        return activities.PROPOSE[m["source"]](conn, m)
    dealt: dict[tuple, list[str]] = {}
    old = {i["id"]: reader.flat(i["text"]) for i in items if i["is_archived"]}
    now = {reader.flat(i["text"]): i["id"] for i in items if not i["is_archived"]}
    for x in lines:                                                                  # uploading the minutes again replaces the agenda: the item is then known by its wording
        dealt.setdefault((now.get(old.get(x["agenda_item_id"]), x["agenda_item_id"]), x["kind"]), []).append(_who(x["kind"], x["content"]))
    out, counted = [], {}
    for i in ([] if m["status"] == "cancelled" else items):
        for s in ([] if i["is_archived"] else suggest(i, m, additional)):
            text = reader.Text(i["text"], i["minutes_preamble"], i["resolution_text"])
            found = reader.read(s["kind"], text, s["values"], have) if have is not None else [reader.Found(text, s["values"])]
            done = dealt.get((i["id"], s["kind"]), [])
            n = counted[(i["id"], s["kind"])] = counted.get((i["id"], s["kind"]), 0)
            for f in found:
                who = _who(s["kind"], f.values)
                if who in done or (done and (len(found) == 1 or have is None) and s["kind"] != "filing"):
                    continue
                out.append({"key": f"{i['id']}:{s['kind']}:{who or n}", "kind": s["kind"], "values": f.values, "quotes": f.quotes, "unknown": f.unknown, "agenda_item_id": i["id"], "agenda": i["text"],
                            "has_text": bool(text.body)})
                counted[(i["id"], s["kind"])] += 1
    return out


def _label(x: dict) -> str:
    return x.get("label") or KINDS[x["kind"]].label + (f": {x['values']['form_name']}" if x["values"].get("form_name") else "")


def _complete(conn, m: dict, x: dict, given: dict | None = None) -> dict:
    """A proposal with what the form fills in by itself (the date of the meeting, the financial year), and what is still missing."""
    fields = KINDS[x["kind"]].fields(conn, m)
    if not fields:
        return {**x, "content": x["values"], "missing": []}
    raw = {f["name"]: x["values"].get(f["name"], f["default"]) for f in fields} | (given or {})
    values, errors = clean(fields, {k: v for k, v in raw.items() if k in {f["name"] for f in fields}})
    if given and any(e != "Required" for e in errors.values()):
        raise bad_request("Please correct the highlighted fields.", errors)
    missing = [f["label"] for f in fields if f["name"] in errors or (x["kind"] == "committee_formed" and f["name"] == "members" and not values.get("members"))]
    return {**x, "content": values, "missing": missing}                              # a committee without members is not proposed as ready


# ---- the plan of one line ------------------------------------------------------------------------------------
def _basis(m: dict, item: dict | None) -> dict:
    return {"date": m["day"], "agenda": item["text"] if item and not item["is_archived"] else None}


def _plan(conn, m: dict, line: dict, item: dict | None) -> tuple[Plan, str]:
    p = Plan()
    if m["wait"]:
        p.problems.append(m["wait"])
    if line.get("missing"):                                                          # nothing is worked out from half a decision
        return p, ""
    KINDS[line["kind"]].plan(conn, m, line["content"], p)
    if line["agenda_item_id"] and (item is None or item["is_archived"]):
        p.warnings.append("The agenda item this came from has been removed from the meeting.")
    facts = [line["kind"], line["content"], _basis(m, item), p.changes, [{k: v for k, v in s.items() if k != "version"} for s in p.steps]]
    return p, hashlib.sha256(json.dumps(facts, default=str, sort_keys=True).encode()).hexdigest()


def _plans(conn, m: dict, lines: list[dict], items: dict[int, dict]) -> dict[int, tuple[Plan, str]]:
    """The plan of every line. Two lines that touch the same record cannot go together: the second was worked out without the first."""
    out, taken = {}, {}
    for x in lines:
        p, mark = _plan(conn, m, x, items.get(x["agenda_item_id"]))
        for k in p.keys:
            if k in taken and not p.problems:
                p.problems.append(f"“{_label({'values': taken[k]['content'], **taken[k]})}” in this list changes the same record. Post that one first, then ask for this one.")
                break
        else:
            if not p.problems:
                taken.update({k: x for k in p.keys})
        out[x["id"]] = (p, mark)
    return out


# ---- the screen ------------------------------------------------------------------------------------------------
def _pending(conn, lines: list[dict]) -> dict | None:
    ids = [x["confirmation_id"] for x in lines if x["status"] == "asked"]
    return conn.execute("SELECT c.id, c.requested_by, c.created_at, u.name AS requested_by_name FROM ops.confirmation c JOIN core.app_user u ON u.id = c.requested_by "
                        "WHERE c.id = ANY(%s::bigint[]) AND c.status = 'pending' AND NOT c.is_archived ORDER BY c.id DESC LIMIT 1", (ids,)).fetchone()


def _since(m: dict, line: dict, items: dict) -> list[str]:
    """What was edited in the meeting after a change was posted."""
    was, item, out = line["basis"] or {}, items.get(line["agenda_item_id"]), []
    if was.get("date") and was["date"] != m["day"]:
        out.append(f"The meeting date was {fmt_date(was['date'])} and is now {fmt_date(m['day'])}.")
    if line["agenda_item_id"] and was.get("agenda") is not None:
        if item is None or item["is_archived"]:
            out.append("The agenda item has been removed.")
        elif item["text"] != was["agenda"]:
            out.append(f"The agenda item now reads “{item['text']}”.")
    return out


def screen(conn, ctx: UserCtx, m: dict, given: dict | None = None) -> dict:
    """given: values another reader found, by the key of the proposal (see app/routers/ai.py); they are shown and checked like the rest."""
    rows = _items(conn, [m["id"]]) if m["source"] == "meeting" else []
    lines = _lines(conn, m["source"], [m["id"]])
    items = {i["id"]: i for i in rows}
    asked = [x for x in lines if x["status"] == "asked"]
    ask, can = _pending(conn, asked), m["company_id"] in ctx.writable
    plans = _plans(conn, m, asked, items)
    changed = any(plans[x["id"]][1] != x["fingerprint"] or plans[x["id"]][0].problems for x in asked)
    drafts = [x for x in lines if x["status"] == "draft"]
    open_ = [_complete(conn, m, x, (given or {}).get(x["key"])) | {"id": x["key"], "agenda_item_id": x.get("agenda_item_id")}
             for x in _open(conn, m, rows, lines, bool(_additional(conn, [m["company_id"]])), known(conn, m["company_id"]) if m["source"] == "meeting" else None)]
    plans.update(_plans(conn, m, drafts + open_, items))

    def shown(x: dict) -> dict:
        item = items.get(x["agenda_item_id"])
        out = {"id": x["id"], "kind": x["kind"], "label": KINDS[x["kind"]].label, "agenda_item_id": x["agenda_item_id"], "agenda": item["text"] if item else None, "values": x["content"], "status": x["status"]}
        if x["status"] == "posted":
            return {**out, "changes": x["result"]["changes"], "posted_by": x["posted_by_name"], "posted_at": x["posted_at"], "since": _since(m, x, items)}
        if x["status"] == "set_aside":
            return out
        p, mark = plans[x["id"]]
        return {**out, "mark": mark, "changes": p.changes, "problems": p.problems, "warnings": p.warnings,
                "returned": {"by": x["returned_by_name"], "note": x["review_note"]} if x["returned_by"] else None}

    def proposed(x: dict) -> dict:
        p, mark = plans[x["key"]]
        lost = [f"“{n}” is not in the company's records as a director or KMP in office." for n in x.get("unknown") or []]
        return {"key": x["key"], "kind": x["kind"], "label": _label(x), "agenda_item_id": x["agenda_item_id"], "agenda": x.get("agenda"), "values": x["content"], "quotes": x.get("quotes") or [], "from": x.get("from"),
                "read": x.get("has_text"), "missing": x["missing"], "mark": mark, "changes": p.changes, "problems": lost + p.problems, "warnings": p.warnings}

    all_ = [shown(x) for x in lines]
    new = [proposed(x) for x in open_]
    if m["source"] != "meeting":
        new = [x for x in new if x["changes"] or x["problems"]]                     # nothing differs from the records: nothing to propose
        for x in new:
            x["problems"] = list(dict.fromkeys(x["problems"]))
    by_hand = m["source"] == "meeting"
    good = lambda x: not x["problems"] and not x["missing"]                                       # noqa: E731
    return {"source_type": m["source"], "source_id": m["id"], "company_id": m["company_id"], "company": m["company"], "title": m["title"], "wait": m["wait"], "can_write": can, "alone": alone(conn, ctx),
            "asked": ask, "changed": bool(ask) and changed, "can_confirm": can and bool(ask) and not changed and (ask["requested_by"] != ctx.id or alone(conn, ctx)), "mine": bool(ask) and ask["requested_by"] == ctx.id,
            "waiting": [x for x in all_ if x["status"] == "asked"], "ready": [x for x in all_ if x["status"] == "draft" and not x["problems"]],
            "not_ready": [x for x in all_ if x["status"] == "draft" and x["problems"]], "posted": [x for x in all_ if x["status"] == "posted"],
            "set_aside": [x for x in all_ if x["status"] == "set_aside"], "proposed": [x for x in new if good(x)], "incomplete": [x for x in new if not good(x)],
            "kinds": [{"key": k, "label": kind.label, "fields": f} for k, kind in KINDS.items() if (f := kind.fields(conn, m))] if can and by_hand else [],
            "agenda": [{"id": i["id"], "text": i["text"]} for i in rows if not i["is_archived"]],
            "nothing": None if by_hand or new or lines else activities.NOTHING[m["source"]], "note": activities.NOTES.get(m["source"])}


def states(conn, company_id: int) -> dict:
    """For the badges: {meeting id: asked | returned | open | changed | posted}. A meeting with nothing to say is left out."""
    ms = conn.execute(
        """SELECT m.id, m.company_id, m.meeting_date AS date, m.status, t.code AS type_code, current_date AS today FROM core.meeting m
           JOIN core.lookup_value t ON t.id = m.meeting_type_id WHERE m.company_id = %s AND NOT m.is_archived""", (company_id,)).fetchall()
    ids = [m["id"] for m in ms]
    by_item, by_line, out = {}, {}, {}
    for i in _items(conn, ids):
        by_item.setdefault(i["meeting_id"], []).append(i)
    for x in _lines(conn, "meeting", ids):
        by_line.setdefault(x["source_id"], []).append(x)
    additional = bool(_additional(conn, [company_id]))
    for m in ms:
        m["source"], m["day"] = "meeting", m["date"].isoformat()
        items, lines = by_item.get(m["id"], []), by_line.get(m["id"], [])
        have = {x["status"] for x in lines}
        look = {i["id"]: i for i in items}
        held = m["date"] <= m["today"] and m["status"] != "cancelled"
        out[m["id"]] = ("asked" if "asked" in have else "returned" if any(x["status"] == "draft" and x["returned_by"] for x in lines) else
                        "open" if held and ("draft" in have or _open(conn, m, items, lines, additional, None)) else
                        "changed" if any(x["status"] == "posted" and _since(m, x, look) for x in lines) else "posted" if "posted" in have else None)
    return {k: v for k, v in out.items() if v}


def wanted(conn, ctx: UserCtx, m: dict) -> list[dict]:
    """The details of a meeting's changes that its text has not given yet, for another reader to look for: [{key, label, text, fields, content}]."""
    items = {i["id"]: i for i in _items(conn, [m["id"]])}
    out = []
    for x in screen(conn, ctx, m)["incomplete"]:
        i = items.get(x["agenda_item_id"])
        fields = [f for f in KINDS[x["kind"]].fields(conn, m) if f["label"] in x["missing"]]
        if i and x["read"] and fields:
            out.append({"key": x["key"], "label": x["label"], "fields": fields, "content": {k: v for k, v in x["values"].items() if v is not None and k not in {f["name"] for f in fields}},
                        "text": reader.Text(i["text"], i["minutes_preamble"], i["resolution_text"]).all})
    return out


def other_states(conn, engine, ctx: UserCtx, source: str, company_id: int) -> dict:
    """The same for the FLA returns or the IPO engagements of a company, which are few."""
    table = {"fla": "fla_return", "ipo": "ipo_engagement"}[source]
    out = {}
    for r in conn.execute(f"SELECT id FROM core.{table} WHERE company_id = %s AND NOT is_archived", (company_id,)).fetchall():
        s = screen(conn, ctx, load(conn, engine, ctx, source, r["id"]))
        out[r["id"]] = "asked" if s["asked"] else "returned" if any(x["returned"] for x in s["ready"] + s["not_ready"]) else "open" if s["proposed"] or s["incomplete"] or s["ready"] else "posted" if s["posted"] else None
    return {k: v for k, v in out.items() if v}


def queue(conn, engine, ctx: UserCtx) -> list[dict]:
    """Requests waiting for a second person, in the companies this user can write to."""
    if not ready(conn):
        return []
    rows = conn.execute(
        """SELECT r.source_type, r.source_id, r.company_id, c.name AS company_name, conf.requested_by, u.name AS requested_by_name, conf.created_at AS sent_at, count(*) AS changes
           FROM core.record_update r JOIN ops.confirmation conf ON conf.id = r.confirmation_id AND conf.status = 'pending' AND NOT conf.is_archived
           JOIN core.company c ON c.id = r.company_id LEFT JOIN core.app_user u ON u.id = conf.requested_by
           WHERE r.status = 'asked' AND NOT r.is_archived AND r.company_id = ANY(%s::bigint[])
             AND NOT (r.source_type = 'meeting' AND EXISTS (SELECT 1 FROM core.meeting m WHERE m.id = r.source_id AND m.is_archived))
           GROUP BY r.source_type, r.source_id, r.company_id, c.name, conf.id, u.name ORDER BY conf.created_at""", (ctx.writable,)).fetchall()
    return [dict(r, meeting_id=r["source_id"] if r["source_type"] == "meeting" else None, title=load(conn, engine, ctx, r["source_type"], r["source_id"])["title"], mine=r["requested_by"] == ctx.id) for r in rows]


# ---- proposing ---------------------------------------------------------------------------------------------------
def _lock(conn, m: dict) -> None:
    """One change at a time in a company; the same lock as the posting of allotments."""
    conn.execute("SELECT pg_advisory_xact_lock(hashtext('official_records'), %s::int)", (m["company_id"],))


def _read(conn, m: dict, kind: str, given) -> dict:
    if kind not in KINDS or m["source"] != "meeting" or not KINDS[kind].fields(conn, m):
        raise bad_request("Choose what changed.", {"kind": "Choose from the list"})
    values, errors = clean(KINDS[kind].fields(conn, m), given if isinstance(given, dict) else {})
    if errors:
        raise bad_request("Please correct the highlighted fields.", errors)
    return values


def _item_id(conn, m: dict, given) -> int | None:
    if given in (None, ""):
        return None
    if type(given) is not int or not any(i["id"] == given and not i["is_archived"] for i in _items(conn, [m["id"]])):
        raise bad_request("That agenda item is not in this meeting.", {"agenda_item_id": "Choose from the agenda"})
    return given


def add(conn, ctx: UserCtx, m: dict, body: dict) -> None:
    """A change to propose, or - with set_aside - a note that this agenda item changes nothing in the records."""
    _lock(conn, m)
    kind, item = body.get("kind"), _item_id(conn, m, body.get("agenda_item_id"))
    if body.get("set_aside"):
        if item is None or kind not in KINDS:
            raise bad_request("Choose the agenda item.")
        values, status = ({"form_name": form_name(body.get("form_name"))[:40]} if kind == "filing" else {"who": str(body["who"])[:200]} if body.get("who") else {}), "set_aside"
    else:
        values, status = _read(conn, m, kind, body.get("values")), "draft"
    _insert(conn, ctx, m, item, kind, values, status)


def _insert(conn, ctx: UserCtx, m: dict, item: int | None, kind: str, values: dict, status: str) -> int:
    return conn.execute("INSERT INTO core.record_update (company_id, source_type, source_id, agenda_item_id, kind, content, status, created_by) VALUES (%s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
                        (m["company_id"], m["source"], m["id"], item, kind, Jsonb(values), status, ctx.id)).fetchone()["id"]


def _line(conn, m: dict, line_id: int, allowed: tuple) -> dict:
    _lock(conn, m)
    x = next((x for x in _lines(conn, m["source"], [m["id"]]) if x["id"] == line_id), None)
    if x is None:
        raise not_found("Change")
    if x["status"] not in allowed:
        raise conflict("This change is already in the company's records." if x["status"] == "posted" else "This change is waiting to be confirmed. Withdraw the request first.", x["status"])
    return x


def change(conn, m: dict, line_id: int, body: dict) -> None:
    x = _line(conn, m, line_id, ("draft",))
    conn.execute("UPDATE core.record_update SET content = %s WHERE id = %s", (Jsonb(_read(conn, m, x["kind"], body.get("values"))), line_id))


def remove(conn, ctx: UserCtx, m: dict, line_id: int) -> None:
    _line(conn, m, line_id, ("draft", "set_aside"))
    conn.execute("UPDATE core.record_update SET is_archived = true, archived_at = now(), archived_by = %s WHERE id = %s", (ctx.id, line_id))


# ---- ask, return, confirm ------------------------------------------------------------------------------------------
def _now(conn, m: dict, status: str, only: set[int] | None = None) -> tuple[list[dict], dict, dict]:
    lines = [x for x in _lines(conn, m["source"], [m["id"]]) if x["status"] == status and (only is None or x["id"] in only)]
    items = {i["id"]: i for i in _items(conn, [m["id"]])} if m["source"] == "meeting" else {}
    return lines, items, _plans(conn, m, lines, items)


def ask(conn, ctx: UserCtx, m: dict, only: set[int] | None = None) -> None:
    """Everything that is ready goes into one request, or just the lines given; what is not ready stays where it is."""
    _lock(conn, m)
    if _pending(conn, _lines(conn, m["source"], [m["id"]])):
        raise conflict("Changes from this activity are already waiting to be confirmed.", "asked")
    lines, items, plans = _now(conn, m, "draft", only)
    good = [x for x in lines if not plans[x["id"]][0].problems]
    if not good or (only is not None and len(good) < len(only)):
        first = next((plans[x["id"]][0].problems[0] for x in lines if plans[x["id"]][0].problems), None)
        raise conflict(first if only is not None and first else "Nothing is ready to be posted yet.", "not_ready")
    c = conn.execute("INSERT INTO ops.confirmation (subject_type, subject_id, requested_by) VALUES (%s, %s, %s) RETURNING id", (SUBJECT[m["source"]], m["id"], ctx.id)).fetchone()["id"]
    for x in good:
        conn.execute("UPDATE core.record_update SET status = 'asked', asked_by = %s, confirmation_id = %s, fingerprint = %s, basis = %s, review_note = NULL, returned_by = NULL WHERE id = %s",
                     (ctx.id, c, plans[x["id"]][1], Jsonb(_basis(m, items.get(x["agenda_item_id"]))), x["id"]))


def commit(conn, engine, ctx: UserCtx, m: dict, body: dict) -> None:
    """The one button of the popup. body: {picks: [{key, mark, values?}], lines: [{id, mark}]}: the changes that were ticked, each as it was shown.
    An administrator's are written at once; anyone else's are asked for. What no longer is as it was shown is refused, never written."""
    picks, chosen = body.get("picks") or [], body.get("lines") or []
    if not isinstance(picks, list) or not isinstance(chosen, list) or not all(isinstance(x, dict) for x in picks + chosen) or not picks + chosen:
        raise bad_request("Tick at least one change.")
    _lock(conn, m)
    stale = conflict("The activity or the company's records have changed since this was shown. Check the list again.", "changed")
    given = {x["key"]: x["values"] for x in picks if isinstance(x.get("values"), dict) and isinstance(x.get("key"), str)} if m["source"] == "meeting" else {}
    now = screen(conn, ctx, m, given)
    shown = {x["key"]: x for x in now["proposed"]}
    kept = {x["id"]: x for x in now["ready"]}
    if any(x.get("key") not in shown or shown[x["key"]]["mark"] != x.get("mark") for x in picks) or any(x.get("id") not in kept or kept[x["id"]]["mark"] != x.get("mark") for x in chosen):
        raise stale
    ids = {x["id"] for x in chosen}
    for key in dict.fromkeys(x["key"] for x in picks):
        x = shown[key]
        ids.add(_insert(conn, ctx, m, x["agenda_item_id"], x["kind"], x["values"], "draft"))
    ask(conn, ctx, m, ids)
    if now["alone"]:
        confirm(conn, engine, ctx, m)


def _asked(conn, m: dict) -> dict:
    _lock(conn, m)
    c = _pending(conn, _lines(conn, m["source"], [m["id"]]))
    if c is None:
        raise conflict("Nothing from this activity is waiting to be confirmed.", "not_asked")
    return c


def give_back(conn, ctx: UserCtx, m: dict, note) -> None:
    """The second person returns it with a note, or the person who asked withdraws it."""
    c, note = _asked(conn, m), str(note or "").strip()[:2000]
    own = c["requested_by"] == ctx.id
    if not note and not own:
        raise bad_request("Say what needs to change.", {"note": "Required when returning"})
    conn.execute("UPDATE ops.confirmation SET status = 'rejected', confirmed_by = %s, confirmed_at = now() WHERE id = %s", (ctx.id, c["id"]))
    conn.execute("UPDATE core.record_update SET status = 'draft', review_note = %s, returned_by = %s, confirmation_id = NULL, fingerprint = NULL, basis = NULL, asked_by = NULL "
                 "WHERE confirmation_id = %s AND status = 'asked' AND NOT is_archived", (None if own else note, None if own else ctx.id, c["id"]))


def confirm(conn, engine, ctx: UserCtx, m: dict) -> None:
    c = _asked(conn, m)
    own = c["requested_by"] == ctx.id
    if own and not alone(conn, ctx):
        raise forbidden("Someone other than the person who asked must confirm this.")
    lines, _, plans = _now(conn, m, "asked")
    for x in lines:
        p, mark = plans[x["id"]]
        if mark != x["fingerprint"] or p.problems:
            raise conflict("The activity or the company's records have changed since this was asked for. Return it, so that it is asked for again.", "changed")
    made, by = {}, ", confirmed_alone = true" if own else ""
    for x in lines:
        p = plans[x["id"]][0]
        conn.execute(f"UPDATE core.record_update SET status = 'posted', posted_by = %s, posted_at = now(), result = %s{by} WHERE id = %s",
                     (ctx.id, Jsonb({"changes": p.changes, "records": write(conn, engine, ctx, p, made)}), x["id"]))
    conn.execute("UPDATE ops.confirmation SET status = 'confirmed', confirmed_by = %s, confirmed_at = now() WHERE id = %s", (ctx.id, c["id"]))
