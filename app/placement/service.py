"""Private placements: loading, starting, rescheduling and the figures the screens show.

Every function takes the request's connection (one transaction, app.current_user_id set). Reads and writes of the records
themselves go through the entity engine, which applies access scope, field checks and the stale-edit rule."""
from __future__ import annotations

import re
from datetime import date, timedelta

from psycopg.types.json import Jsonb

from ..access import UserCtx
from ..deps import writable_company
from ..errors import ApiError, bad_request, conflict
from . import compliance
from .compliance import PAN_PATTERN, Allottees, Event, Facts, capital_position
from .documents import KINDS
from .steps import DATE_FIELDS, REQUIRED_DOCUMENTS, SECTIONS, STEPS

TEMPLATE = "PRIVATE_PLACEMENT"
DEFAULT_LENGTH = timedelta(days=80)                 # the client's default due date
FIXED = {"company_id", "reference", "activity_instance_id", "created_by", "disclosures", "disclosures_confirmed_by", "disclosures_confirmed_at",
         "official_request", "official_by", "official_at"}
MEETING_FIELDS = {"board_meeting_id": ("BOARD",), "allotment_meeting_id": ("BOARD", "COMMITTEE"),
                  "general_meeting_id": ("EGM", "AGM", "REQUISITIONED", "POSTAL_BALLOT")}
DONE = ("completed", "skipped")


def today(conn) -> date:
    return conn.execute("SELECT current_date AS d").fetchone()["d"]


def load(conn, engine, ctx: UserCtx, placement_id: int, *, write: bool = False) -> dict:
    """The issue, if the user may see it (404 otherwise); with write=True, only if they may change it now."""
    row = engine.get(conn, "private_placement", ctx, str(placement_id))
    if write:
        writable_company(ctx, row["company_id"])
        if row["is_archived"]:
            raise conflict("This private placement is archived. Restore it first.")
    return row


# ---- list ---------------------------------------------------------------------------------
def listing(conn, company_id: int, archived: bool) -> list[dict]:
    return conn.execute(
        """SELECT p.id, p.reference, p.security_type, p.status, p.start_date, p.due_date, p.number_of_securities, p.total_amount,
                  p.is_archived, p.identified_persons,
                  (SELECT count(*) FROM core.placement_allottee a WHERE a.placement_id = p.id AND NOT a.is_archived) AS allottees,
                  k.steps, k.done, k.overdue, k.next_due,
                  CASE WHEN k.steps = 0 THEN 0 ELSE round(100.0 * k.done / k.steps)::int END AS progress
           FROM core.private_placement p
           CROSS JOIN LATERAL (
               SELECT count(*) FILTER (WHERE status <> 'skipped') AS steps, count(*) FILTER (WHERE status = 'completed') AS done,
                      count(*) FILTER (WHERE status NOT IN ('completed', 'skipped') AND due_date < current_date
                                       AND p.status <> 'Cancelled') AS overdue,
                      min(due_date) FILTER (WHERE status NOT IN ('completed', 'skipped') AND p.status <> 'Cancelled') AS next_due
               FROM ops.task_instance t WHERE t.instance_id = p.activity_instance_id AND NOT t.is_archived) k
           WHERE p.company_id = %s AND (%s OR NOT p.is_archived)
           ORDER BY p.start_date DESC, p.id DESC""", (company_id, archived)).fetchall()


# ---- start --------------------------------------------------------------------------------
def _existing_capital(conn, company_id: int) -> dict:
    """The company's latest recorded share capital, by class, with the shares allotted since. Several classes of one kind (two preference series, say)
    cannot be put in one line, so that kind is left for the user."""
    rows = conn.execute(
        """SELECT DISTINCT ON (sc.id) lv.code, sc.nominal_value, s.authorised_shares,
                  s.paid_up_shares + (SELECT coalesce(sum(a.number_of_shares), 0)::bigint FROM core.allotment a WHERE a.share_class_id = sc.id
                                      AND a.allotment_date > s.as_of_date AND NOT a.is_archived) AS paid_up_shares
           FROM core.share_class sc JOIN core.lookup_value lv ON lv.id = sc.class_id
           JOIN core.capital_snapshot s ON s.share_class_id = sc.id AND NOT s.is_archived
           WHERE sc.company_id = %s AND NOT sc.is_archived AND lv.code IN ('EQUITY', 'PREFERENCE')
           ORDER BY sc.id, s.as_of_date DESC, s.id DESC""", (company_id,)).fetchall()
    out: dict = {}
    for code, cls in (("EQUITY", "equity"), ("PREFERENCE", "preference")):
        mine = [r for r in rows if r["code"] == code]
        if len(mine) == 1:
            r = mine[0]
            out.update({f"authorised_{cls}_shares": r["authorised_shares"], f"authorised_{cls}_value": r["nominal_value"],
                        f"existing_{cls}_shares": r["paid_up_shares"], f"existing_{cls}_value": r["nominal_value"]})
    return out


def start(conn, engine, ctx: UserCtx, company_id: int, payload: dict) -> int:
    """A new issue with its checklist and its register of required documents."""
    unknown = sorted(set(payload) & (FIXED | {"status"}))
    if unknown:
        raise bad_request("Some fields are set by the system.", {f: "Set by the system" for f in unknown})
    try:
        starts = date.fromisoformat(str(payload.get("start_date") or "")[:10])
    except ValueError:
        raise bad_request("Please correct the highlighted fields.", {"start_date": "Enter the start date"})
    _check_dates(conn, payload)
    # one at a time per company, so two people starting an issue together do not get the same number
    conn.execute("SELECT pg_advisory_xact_lock(hashtext('private_placement'), %s::int)", (company_id,))
    prefix = f"PP-{starts.year}-"
    used = [int(m[1]) for r in conn.execute("SELECT reference FROM core.private_placement WHERE company_id = %s AND reference LIKE %s",
                                            (company_id, prefix + "%")) if (m := re.fullmatch(re.escape(prefix) + r"(\d+)", r["reference"]))]
    if not conn.execute("SELECT 1 FROM activity.activity_template WHERE code = %s AND status IN ('active', 'draft') AND NOT is_archived",
                        (TEMPLATE,)).fetchone():
        raise conflict("The private placement checklist template has been retired. An administrator must reactivate it.")
    instance = conn.execute("SELECT ops.instantiate_activity(%s, %s, %s, %s) AS id",
                            (TEMPLATE, company_id, Jsonb({"start_date": starts.isoformat()}), ctx.id)).fetchone()["id"]
    values = {**_existing_capital(conn, company_id), "due_date": (starts + DEFAULT_LENGTH).isoformat(),
              **{k: v for k, v in payload.items() if v not in (None, "")}}
    row = engine.create(conn, "private_placement", ctx, {
        **values, "company_id": company_id, "reference": f"{prefix}{max(used, default=0) + 1:03d}",
        "activity_instance_id": instance, "created_by": ctx.id})
    _check_meetings(conn, payload)
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO core.placement_required_document (placement_id, company_id, sr_no, description, prepared_by, executed_by) "
                        "VALUES (%s, %s, %s, %s, %s, %s)",
                        [(row["id"], company_id, i, *doc) for i, doc in enumerate(REQUIRED_DOCUMENTS, 1)])
    return row["id"]


# ---- change -------------------------------------------------------------------------------
def _check_dates(conn, payload: dict) -> None:
    """An event date records something that has happened, so it cannot be in the future."""
    now, errors = today(conn), {}
    for name in DATE_FIELDS:
        try:
            if payload.get(name) and date.fromisoformat(str(payload[name])[:10]) > now:
                errors[name] = "This date is in the future. Record it once it has happened."
        except ValueError:
            pass                                                   # the entity engine reports a malformed date
    if errors:
        raise bad_request("Please correct the highlighted fields.", errors)


def _check_meetings(conn, payload: dict) -> None:
    """The company is checked by the entity engine; here, that the meeting is of the right type."""
    errors = {}
    for name, codes in MEETING_FIELDS.items():
        if payload.get(name) and not conn.execute(
                "SELECT 1 FROM core.meeting m JOIN core.lookup_value v ON v.id = m.meeting_type_id WHERE m.id = %s AND v.code = ANY(%s)",
                (int(payload[name]), list(codes))).fetchone():
            errors[name] = "Choose a general meeting" if name == "general_meeting_id" else "Choose a Board Meeting"
    if errors:
        raise bad_request("Please correct the highlighted fields.", errors)


def version_of(payload: dict) -> str:
    v = payload.get("updated_at")
    if not v:
        raise bad_request("Reload the page and try again (the version you were editing is missing).", {"updated_at": "Required"})
    return v


def update(conn, engine, ctx: UserCtx, row: dict, payload: dict) -> None:
    version_of(payload)
    fixed = sorted(f for f in FIXED if f in payload)
    if fixed:
        raise bad_request("Some fields cannot be changed.", {f: "Cannot be changed" for f in fixed})
    for required in ("start_date", "security_type"):
        if required in payload and not payload[required]:
            raise bad_request("Please correct the highlighted fields.", {required: "Required"})
    _check_dates(conn, payload)
    payload = dict(payload)
    old_start, new_start = row["start_date"], None
    if payload.get("start_date"):
        try:
            new_start = date.fromisoformat(str(payload["start_date"])[:10])
        except ValueError:
            raise bad_request("Please correct the highlighted fields.", {"start_date": "Enter a valid date"})
    if new_start and new_start != old_start and row["due_date"] == old_start + DEFAULT_LENGTH \
            and str(payload.get("due_date") or row["due_date"])[:10] == row["due_date"].isoformat():
        payload["due_date"] = (new_start + DEFAULT_LENGTH).isoformat()          # it was never set by hand: move it along
    status = payload.get("status")
    if status == "Completed" and row["status"] != "Completed":
        left = conn.execute("SELECT count(*) AS n FROM ops.task_instance WHERE instance_id = %s AND NOT is_archived "
                            "AND status <> ALL(%s)", (row["activity_instance_id"], list(DONE))).fetchone()["n"]
        if left:
            raise conflict(f"{left} checklist step(s) are still open. Complete them, or mark them not applicable, first.", "steps_open")
    new = engine.update(conn, "private_placement", ctx, str(row["id"]), payload)
    _check_meetings(conn, payload)
    if new["start_date"] != old_start:
        _reschedule(conn, row["activity_instance_id"], old_start, new["start_date"])
    if new["status"] != row["status"]:
        _follow_status(conn, row["activity_instance_id"], new["status"])


def _reschedule(conn, instance_id: int, old: date, new: date) -> None:
    """Move the due dates of open steps with the start date, except the ones somebody set by hand."""
    conn.execute(
        """UPDATE ops.task_instance t SET due_date = %(new)s::date + s.deadline_offset_days
           FROM activity.step_template s
           WHERE s.id = t.step_id AND t.instance_id = %(inst)s AND NOT t.is_archived AND t.status <> ALL(%(done)s)
             AND s.deadline_anchor = 'start_date' AND t.due_date = %(old)s::date + s.deadline_offset_days""",
        {"new": new, "old": old, "inst": instance_id, "done": list(DONE)})
    conn.execute("UPDATE ops.activity_instance SET params = params || %s WHERE id = %s",
                 (Jsonb({"start_date": new.isoformat()}), instance_id))


def _follow_status(conn, instance_id: int, status: str) -> None:
    """A cancelled issue stops its checklist (no more reminders); reopening it starts the checklist again."""
    conn.execute(
        """UPDATE ops.activity_instance i SET status = w.status
           FROM (SELECT CASE WHEN %(cancelled)s THEN 'cancelled'
                             WHEN EXISTS (SELECT 1 FROM ops.task_instance t WHERE t.instance_id = %(id)s AND NOT t.is_archived
                                          AND t.status <> ALL(%(done)s)) THEN 'active' ELSE 'completed' END AS status) w
           WHERE i.id = %(id)s AND i.status <> w.status""",
        {"cancelled": status == "Cancelled", "id": instance_id, "done": list(DONE)})


def set_archived(conn, engine, ctx: UserCtx, row: dict, archived: bool) -> None:
    writable_company(ctx, row["company_id"])
    engine.set_archived(conn, "private_placement", ctx, str(row["id"]), archived)
    engine.set_archived(conn, "activity_instance", ctx, str(row["activity_instance_id"]), archived)


# ---- checklist ----------------------------------------------------------------------------
def assignable(conn, company_id: int) -> list[dict]:
    """People who can work on this company."""
    return conn.execute(
        """SELECT u.id, u.name FROM core.app_user u JOIN core.user_company_access a ON a.user_id = u.id
           WHERE a.company_id = %s AND a.access_level IN ('write', 'admin') AND NOT a.is_archived
             AND u.is_active AND NOT u.is_archived ORDER BY u.name""", (company_id,)).fetchall()


def task_of(conn, row: dict, task_id: int) -> dict:
    task = conn.execute("SELECT t.*, s.step_key FROM ops.task_instance t JOIN activity.step_template s ON s.id = t.step_id "
                        "WHERE t.id = %s AND t.instance_id = %s AND NOT t.is_archived", (task_id, row["activity_instance_id"])).fetchone()
    if task is None:
        raise ApiError(404, "not_found", "Step not found")
    return task


def edit_task(conn, row: dict, task: dict, payload: dict) -> None:
    """Due date, person responsible and remarks. (Status moves through the task engine.)"""
    version, sets, params = version_of(payload), [], {"id": task["id"]}
    if "due_date" in payload:
        try:
            params["due_date"] = date.fromisoformat(str(payload["due_date"])[:10]) if payload["due_date"] else None
        except ValueError:
            raise bad_request("Please correct the highlighted fields.", {"due_date": "Enter a valid date"})
        sets.append("due_date = %(due_date)s")
    if "assigned_to" in payload:
        who = payload["assigned_to"] or None
        if who is not None and who != task["assigned_to"] and who not in {u["id"] for u in assignable(conn, row["company_id"])}:
            raise bad_request("Please correct the highlighted fields.", {"assigned_to": "Choose someone who can work on this company"})
        params["assigned_to"] = who
        sets.append("assigned_to = %(assigned_to)s")
    if "notes" in payload:
        params["notes"] = str(payload["notes"] or "").strip() or None
        sets.append("notes = %(notes)s")
    if not sets:
        return
    params["ver"] = version
    if conn.execute(f"UPDATE ops.task_instance SET {', '.join(sets)} WHERE id = %(id)s AND updated_at = %(ver)s::timestamptz",
                    params).rowcount == 0:
        raise conflict("This step was changed by someone else. Reload it and try again.", "stale")


def record_step_date(conn, engine, ctx: UserCtx, row: dict, step_key: str, done_on) -> None:
    """Completing a step that is a statutory event records when it happened (the compliance check runs on these dates)."""
    step = STEPS.get(step_key)
    if step is None or not step.date_field:
        return
    if done_on:
        payload = {step.date_field: done_on}
        try:
            _check_dates(conn, payload)
            engine.update(conn, "private_placement", ctx, str(row["id"]), payload)
        except ApiError as e:
            raise bad_request(e.fields.get(step.date_field, e.message), {"done_on": e.fields.get(step.date_field, e.message)})
        return
    linked = _linked_meetings(conn, row).get(step.meeting_field)
    if not row[step.date_field] and not (linked and linked["status"] == "held"):
        raise bad_request(f"Enter the date: {step.date_label}.", {"done_on": "Enter the date"})


def after_step(conn, row: dict) -> None:
    """The first step worked on opens the issue; reopening a step reopens a completed one."""
    left, begun = conn.execute(
        "SELECT count(*) FILTER (WHERE status <> ALL(%s)) AS a, count(*) FILTER (WHERE status IN ('in_progress', 'completed')) AS b "
        "FROM ops.task_instance WHERE instance_id = %s AND NOT is_archived", (list(DONE), row["activity_instance_id"])).fetchone().values()
    if (row["status"] == "Open" and begun) or (row["status"] == "Completed" and left):
        conn.execute("UPDATE core.private_placement SET status = 'In Progress' WHERE id = %s", (row["id"],))


def checklist(row: dict, tasks: list[dict], linked: dict) -> list[dict]:
    out = []
    for t in tasks:
        s = t["step"]
        ref = STEPS.get(s["step_key"])
        entry = {k: t[k] for k in ("id", "status", "due_date", "assigned_to", "completed_by_name", "completed_at", "notes",
                                   "updated_at", "blocked_by", "is_overdue", "confirmed", "confirmations")}
        entry.update(step_key=s["step_key"], seq=s["seq"], title=s["title"], instructions=s["instructions"], role=s["responsible_role"],
                     requires_confirmation=s["requires_confirmation"], number="", section="Other steps", law="", timeline="",
                     date_label=None, date=None)
        if ref:
            event = event_of(row, ref, linked, t["due_date"])
            entry.update(number=ref.number, section=SECTIONS[ref.section], law=ref.law, timeline=ref.timeline,
                         date_label=ref.date_label, date=event.actual)
        out.append(entry)
    return out


# ---- compliance ---------------------------------------------------------------------------
def _linked_meetings(conn, row: dict) -> dict[str, dict]:
    ids = {f: row[f] for f in MEETING_FIELDS if row.get(f)}
    found = {m["id"]: m for m in conn.execute("SELECT id, meeting_date, status FROM core.meeting WHERE id = ANY(%s::bigint[]) AND NOT is_archived",
                                              (list(ids.values()),))} if ids else {}
    return {f: found[i] for f, i in ids.items() if i in found}


def event_of(row: dict, step, linked: dict, due: date | None, skipped: bool = False) -> Event:
    """The date entered; failing that, the linked meeting's date once it is held. Planned: a meeting still to be held, or the due date."""
    actual = row.get(step.date_field) if step.date_field else None
    meeting = linked.get(step.meeting_field)
    if meeting and meeting["status"] == "held":
        actual = actual or meeting["meeting_date"]
    if skipped:
        return Event(actual, None, True)
    return Event(actual, meeting["meeting_date"] if meeting and meeting["status"] == "planned" else due)


def allottee_figures(conn, row: dict) -> dict:
    """Counted in the database: a list can run to many thousands of names."""
    return conn.execute(
        """SELECT count(*) AS listed, count(*) FILTER (WHERE NOT a.is_excluded_from_limit) AS counted,
                  coalesce(sum(a.number_of_securities), 0)::bigint AS securities,
                  coalesce(sum(coalesce(a.amount_payable, a.number_of_securities * %(price)s)), 0) AS payable,
                  coalesce(sum(a.amount_received), 0) AS received,
                  count(*) FILTER (WHERE btrim(coalesce(a.pan, '')) = '') AS without_pan,
                  count(*) FILTER (WHERE btrim(coalesce(a.pan, '')) <> '' AND upper(btrim(a.pan)) !~ %(pan)s) AS bad_pan,
                  count(*) FILTER (WHERE a.is_non_resident) AS non_resident
           FROM core.placement_allottee a WHERE a.placement_id = %(id)s AND NOT a.is_archived""",
        {"id": row["id"], "price": row["issue_price"], "pan": PAN_PATTERN}).fetchone()


def _persons_elsewhere(conn, row: dict) -> int:
    on = row["offer_letter_date"] or row["start_date"]
    year = on.year if on.month >= 4 else on.year - 1
    return conn.execute(
        """SELECT coalesce(sum(CASE WHEN n.listed > 0 THEN n.counted ELSE coalesce(p.identified_persons, 0) END), 0)::int AS n
           FROM core.private_placement p
           CROSS JOIN LATERAL (SELECT count(*) AS listed, count(*) FILTER (WHERE NOT a.is_excluded_from_limit) AS counted
                               FROM core.placement_allottee a WHERE a.placement_id = p.id AND NOT a.is_archived) n
           WHERE p.company_id = %s AND p.id <> %s AND p.security_type = %s AND p.status <> 'Cancelled' AND NOT p.is_archived
             AND coalesce(p.offer_letter_date, p.start_date) BETWEEN %s AND %s""",
        (row["company_id"], row["id"], row["security_type"], date(year, 4, 1), date(year + 1, 3, 31))).fetchone()["n"]


def findings(conn, row: dict) -> list[dict]:
    tasks = {r["step_key"]: r for r in conn.execute(
        "SELECT s.step_key, t.due_date, t.status FROM ops.task_instance t JOIN activity.step_template s ON s.id = t.step_id "
        "WHERE t.instance_id = %s AND NOT t.is_archived ", (row["activity_instance_id"],))}
    linked = _linked_meetings(conn, row)
    events = {key: event_of(row, STEPS[key], linked, t["due_date"], t["status"] == "skipped") for key, t in tasks.items() if key in STEPS}
    figures = allottee_figures(conn, row)
    people = Allottees(**{k: figures[k] for k in ("listed", "counted", "securities", "without_pan", "bad_pan", "non_resident")},
                       elsewhere=_persons_elsewhere(conn, row))
    mismatched = [(s.date_label, row[s.date_field], linked[s.meeting_field]["meeting_date"]) for s in STEPS.values()
                  if s.meeting_field in linked and row[s.date_field] and linked[s.meeting_field]["status"] == "held"
                  and row[s.date_field] != linked[s.meeting_field]["meeting_date"]]
    return compliance.check(Facts(row, events, people, mismatched), today(conn))


# ---- the whole screen ---------------------------------------------------------------------
def meeting_choices(conn, row: dict) -> dict[str, list[dict]]:
    rows = conn.execute(
        """SELECT m.id, m.meeting_number, m.meeting_date, m.status, v.code, v.label FROM core.meeting m
           JOIN core.lookup_value v ON v.id = m.meeting_type_id
           WHERE m.company_id = %s AND NOT m.is_archived AND m.status <> 'cancelled' ORDER BY m.meeting_date DESC, m.id DESC""",
        (row["company_id"],)).fetchall()
    return {f: [m for m in rows if m["code"] in codes] for f, codes in MEETING_FIELDS.items()}


def detail(conn, ctx: UserCtx, row: dict, tasks: list[dict]) -> dict:
    company = conn.execute("SELECT id, name, cin FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
    steps = checklist(row, tasks, _linked_meetings(conn, row))
    names = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM core.app_user WHERE id = ANY(%s::bigint[])",
                                                      ([s["assigned_to"] for s in steps if s["assigned_to"]],))}
    for s in steps:
        s["assigned_name"] = names.get(s["assigned_to"])
    can_write = row["company_id"] in ctx.writable and not row["is_archived"]
    counted = [s for s in steps if s["status"] != "skipped"]
    done = sum(s["status"] == "completed" for s in counted)
    return {
        "placement": row, "company": company, "can_write": can_write,
        "can_restore": row["company_id"] in ctx.writable and row["is_archived"],
        "steps": steps, "progress": round(100 * done / len(counted)) if counted else 0, "done": done, "counted": len(counted),
        "capital": capital_position(row), "allottees": allottee_figures(conn, row),
        "required_documents": conn.execute(
            """SELECT r.*, d.filename FROM core.placement_required_document r LEFT JOIN core.document d ON d.id = r.document_id
               WHERE r.placement_id = %s AND NOT r.is_archived ORDER BY r.sr_no""", (row["id"],)).fetchall(),
        "people": assignable(conn, row["company_id"]) if can_write else [], "meetings": meeting_choices(conn, row),
    }


# ---- history ------------------------------------------------------------------------------
def history(conn, row: dict, limit: int, offset: int) -> list[dict]:
    """Everything the audit log holds about the issue, its people, documents, steps and confirmations. `conn` is the privileged,
    read-only connection (the application login cannot read audit.log); the caller has already checked access to `row`."""
    rows = conn.execute(
        """SELECT l.id, l.table_name, l.record_id, l.operation, l.changed_at, l.old_row, l.new_row,
                  coalesce(u.name, 'User #' || l.actor) AS actor
           FROM audit.log l LEFT JOIN core.app_user u ON u.id = l.actor
           WHERE (l.table_schema = 'core' AND l.table_name = 'private_placement' AND l.record_id = %(id)s)
              OR (l.table_schema = 'core' AND l.table_name = ANY(%(children)s) AND l.new_row->>'placement_id' = %(id)s::text)
              OR (l.table_schema = 'ops' AND l.table_name = 'task_instance' AND l.operation <> 'INSERT'
                  AND l.new_row->>'instance_id' = %(inst)s::text)
              OR (l.table_schema = 'ops' AND l.table_name = 'confirmation' AND l.new_row->>'subject_type' = 'placement_document'
                  AND (l.new_row->>'subject_id')::bigint IN (SELECT id FROM core.placement_document WHERE placement_id = %(id)s))
              OR (l.table_schema = 'ops' AND l.table_name = 'confirmation' AND l.new_row->>'subject_type' = 'placement_allotment'
                  AND l.new_row->>'subject_id' = %(id)s::text)
              OR (l.table_schema = 'ops' AND l.table_name = 'confirmation' AND l.new_row->>'subject_type' = 'task_instance'
                  AND (l.new_row->>'subject_id')::bigint IN (SELECT id FROM ops.task_instance WHERE instance_id = %(inst)s))
           ORDER BY l.id DESC LIMIT %(limit)s OFFSET %(offset)s""",
        {"id": row["id"], "inst": row["activity_instance_id"], "limit": limit, "offset": offset,
         "children": ["placement_allottee", "placement_required_document", "placement_document"]}).fetchall()
    steps = {r["id"]: r["title"] for r in conn.execute(
        "SELECT t.id, s.title FROM ops.task_instance t JOIN activity.step_template s ON s.id = t.step_id WHERE t.instance_id = %s",
        (row["activity_instance_id"],))}
    names = {r["id"]: r["name"] for r in conn.execute("SELECT id, name FROM core.app_user")}
    papers = {r["id"]: f"{KINDS[r['doc_kind']]}{' for ' + r['name'] if r['name'] else ''} v{r['version']}" for r in conn.execute(
        "SELECT v.id, v.doc_kind, v.version, a.name FROM core.placement_document v LEFT JOIN core.placement_allottee a ON a.id = v.allottee_id "
        "WHERE v.placement_id = %s", (row["id"],))}
    out = []
    for r in rows:
        old, new, table = r["old_row"] or {}, r["new_row"] or {}, r["table_name"]
        what = {"private_placement": lambda: "Private placement", "placement_allottee": lambda: f"Allottee: {new.get('name')}",
                "placement_required_document": lambda: f"Required document {new.get('sr_no')}",
                "placement_document": lambda: f"Document: {papers.get(r['record_id'], '')}",
                "task_instance": lambda: f"Step: {steps.get(r['record_id'], '')}",
                "confirmation": lambda: "Approval: posting to the official records" if new.get("subject_type") == "placement_allotment" else f"Approval: {(papers if new.get('subject_type') == 'placement_document' else steps).get(new.get('subject_id'), '')}"}[table]()
        changes = {}
        if r["operation"] != "INSERT":
            for k in sorted(set(old) | set(new)):
                if old.get(k) != new.get(k) and k not in ("updated_at", "archived_at", "archived_by", "disclosures_confirmed_at", "official_request"):
                    person = k == "assigned_to" or k.endswith("_by") and k not in ("prepared_by", "executed_by")
                    changes[k] = {"from": names.get(old.get(k), old.get(k)) if person else old.get(k),
                                  "to": names.get(new.get(k), new.get(k)) if person else new.get(k)}
        out.append({"id": r["id"], "at": r["changed_at"], "actor": r["actor"], "operation": r["operation"], "what": what, "changes": changes})
    return out
