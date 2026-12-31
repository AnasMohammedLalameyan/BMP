"""IPO due diligence: engagements, the documents requisitioned for the five PCS certificates, and what is still outstanding.

Every function takes the request's connection (one transaction, app.current_user_id set). Records are read and written through
the entity engine, which applies access scope, field checks and the stale-edit rule."""
from __future__ import annotations

import re
import textwrap
from datetime import date

from ..access import UserCtx
from ..deps import writable_company
from ..errors import bad_request, conflict, not_found
from .requirements import CERTIFICATES

PENDING, PARTIAL, RECEIVED, NOT_APPLICABLE = "Pending", "Partially Received", "Received", "Not Applicable"
ITEM_STATUSES = (PENDING, PARTIAL, RECEIVED, NOT_APPLICABLE)
OUTSTANDING = (PENDING, PARTIAL)
RUNNING = ("Active", "On Hold")                                        # ageing is counted
ENGAGEMENT_FIELDS = {"status", "requested_on", "target_date", "merchant_banker", "contact_name", "contact_email", "notes"}
ITEM_FIELDS = {"status", "date_received", "requested_on", "remarks", "is_flagged", "description"}
FIX = "Please correct the highlighted fields."


def today(conn) -> date:
    return conn.execute("SELECT current_date AS d").fetchone()["d"]


def only(payload: dict, allowed: set) -> dict:
    extra = sorted(set(payload) - allowed - {"updated_at"})
    if extra:
        raise bad_request("Some fields cannot be changed.", {f: "Cannot be changed" for f in extra})
    return {k: (v.strip() or None) if isinstance(v, str) else v for k, v in payload.items()}


def version_of(payload: dict) -> None:
    if not payload.get("updated_at"):
        raise bad_request("Reload the page and try again (the version you were editing is missing).", {"updated_at": "Required"})


def day(payload: dict, name: str) -> date | None:
    if payload.get(name) in (None, ""):
        return None
    try:
        return date.fromisoformat(str(payload[name]))
    except ValueError:
        raise bad_request(FIX, {name: "Enter a valid date"})


# ---- engagements ----------------------------------------------------------------------------------------
def load(conn, engine, ctx: UserCtx, engagement_id: int, *, write: bool = False) -> dict:
    row = engine.get(conn, "ipo_engagement", ctx, str(engagement_id))
    if write:
        writable_company(ctx, row["company_id"])
        if row["is_archived"]:
            raise conflict("This engagement is archived. Restore it first.")
    return row


def _check_engagement(values: dict) -> None:
    asked, target = day(values, "requested_on"), day(values, "target_date")
    if asked and target and target < asked:
        raise bad_request(FIX, {"target_date": "The filing target is before the requisition date"})
    if values.get("contact_email") and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[A-Za-z]{2,}", values["contact_email"]):
        raise bad_request(FIX, {"contact_email": "This does not look like an e-mail address"})


def start(conn, engine, ctx: UserCtx, company_id: int, payload: dict) -> int:
    """A new engagement with the firm's standard requisition list."""
    values = only(payload, ENGAGEMENT_FIELDS - {"status"})
    values.pop("updated_at", None)
    _check_engagement(values)
    # one at a time per company, so two people starting together do not get the same number
    conn.execute("SELECT pg_advisory_xact_lock(hashtext('ipo_engagement'), %s::int)", (company_id,))
    prefix = f"IPO-{today(conn).year}-"
    used = [int(m[1]) for r in conn.execute("SELECT reference FROM core.ipo_engagement WHERE company_id = %s AND reference LIKE %s", (company_id, prefix + "%"))
            if (m := re.fullmatch(re.escape(prefix) + r"(\d+)", r["reference"]))]
    row = engine.create(conn, "ipo_engagement", ctx, {**values, "company_id": company_id, "reference": f"{prefix}{max(used, default=0) + 1:03d}", "created_by": ctx.id})
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO core.ipo_requirement (engagement_id, company_id, certificate, item_no, description) VALUES (%s, %s, %s, %s, %s)",
                        [(row["id"], company_id, code, n, text) for code, (_, items) in CERTIFICATES.items() for n, text in enumerate(items, 1)])
    return row["id"]


def update(conn, engine, ctx: UserCtx, row: dict, payload: dict) -> None:
    version_of(payload)
    values = only(payload, ENGAGEMENT_FIELDS)
    _check_engagement({**{k: row[k] for k in ("requested_on", "target_date")}, **values})
    if "status" in values and not values["status"]:
        raise bad_request(FIX, {"status": "Required"})
    if values.get("status") == "Completed" and row["status"] != "Completed":
        left = conn.execute("SELECT count(*) AS n FROM core.ipo_requirement WHERE engagement_id = %s AND NOT is_archived AND status = ANY(%s)",
                            (row["id"], list(OUTSTANDING))).fetchone()["n"]
        if left:
            raise conflict(f"{left} document(s) are still outstanding. Mark them received or not applicable first.", "items_open")
    engine.update(conn, "ipo_engagement", ctx, str(row["id"]), values)


# ---- the figures ------------------------------------------------------------------------------------------
def count(items: list[dict]) -> dict:
    by = {s: sum(i["status"] == s for i in items) for s in ITEM_STATUSES}
    live = len(items) - by[NOT_APPLICABLE]
    return {"total": len(items), "pending": by[PENDING], "partial": by[PARTIAL], "received": by[RECEIVED], "not_applicable": by[NOT_APPLICABLE], "applicable": live,
            "outstanding": by[PENDING] + by[PARTIAL], "percent": by[RECEIVED] * 100 // live if live else 0}      # 100 only when all are in


def readiness(c: dict) -> str:
    """A certificate can be issued once every document that applies has been received."""
    return "na" if not c["applicable"] else "ready" if not c["outstanding"] else "near" if c["percent"] >= 60 else "blocked"


def age(engagement: dict, item: dict, now: date) -> int | None:
    """Days an outstanding item has been waiting; none before a request is due to have reached the company."""
    asked = item["requested_on"] or engagement["requested_on"]
    if not asked or item["status"] not in OUTSTANDING or engagement["status"] not in RUNNING or asked > now:
        return None
    return (now - asked).days


def ref(item: dict) -> str:
    return f"{item['certificate']}{item['item_no']}"


def items_of(conn, engagement: dict, archived: bool = False) -> list[dict]:
    rows = conn.execute(
        """SELECT r.id, r.certificate, r.item_no, r.description, r.status, r.date_received, r.requested_on, r.first_requested_on, r.remarks, r.is_flagged, r.updated_at,
                  coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'document_id', d.id, 'filename', d.filename) ORDER BY l.id)
                            FROM core.ipo_requirement_document l JOIN core.document d ON d.id = l.document_id
                            WHERE l.requirement_id = r.id AND NOT l.is_archived AND NOT d.is_archived), '[]'::jsonb) AS files
           FROM core.ipo_requirement r WHERE r.engagement_id = %s AND r.is_archived = %s ORDER BY r.certificate, r.item_no""",
        (engagement["id"], archived)).fetchall()
    now = today(conn)
    for r in rows:
        r["ref"], r["age"] = ref(r), age(engagement, r, now)
        asked = r["requested_on"] or engagement["requested_on"]
        r["note"] = "Received before it was asked for: please check the date." if r["date_received"] and asked and r["date_received"] < asked else None
    return rows


def _notes(engagement: dict, company: dict, now: date) -> list[str]:
    out = []
    if not engagement["requested_on"]:
        out.append("The requisition date is not set, so ageing cannot be counted.")
    elif engagement["requested_on"] > now:
        out.append("The requisition date is in the future: ageing starts from that day.")
    if str(company["cin"]).startswith("L"):
        out.append("This company's CIN begins with L, which means it is already listed. Check that this is the right company.")
    if engagement["target_date"] and engagement["target_date"] < now and engagement["status"] in RUNNING:
        out.append("The DRHP target date has passed.")
    return out


def detail(conn, ctx: UserCtx, row: dict) -> dict:
    company = conn.execute("SELECT id, name, cin FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
    items, can = items_of(conn, row), row["company_id"] in ctx.writable
    certificates = []
    for code, (title, _) in CERTIFICATES.items():
        mine = [i for i in items if i["certificate"] == code]
        c = count(mine)
        certificates.append({"code": code, "title": title, "counts": c, "state": readiness(c), "items": mine})
    return {"engagement": row, "company": company, "certificates": certificates, "counts": count(items), "removed": items_of(conn, row, True),
            "notes": _notes(row, company, today(conn)), "can_write": can and not row["is_archived"], "can_restore": can and row["is_archived"]}


def listing(conn, company_id: int, archived: bool) -> list[dict]:
    rows = conn.execute("SELECT * FROM core.ipo_engagement WHERE company_id = %s AND (%s OR NOT is_archived) ORDER BY id DESC", (company_id, archived)).fetchall()
    out = []
    for r in rows:
        items = items_of(conn, r)
        out.append({**{k: r[k] for k in ("id", "reference", "status", "requested_on", "target_date", "merchant_banker", "is_archived")}, "counts": count(items),
                    "ready": sum(readiness(count([i for i in items if i["certificate"] == code])) == "ready" for code in CERTIFICATES),
                    "oldest": max((i["age"] for i in items if i["age"] is not None), default=None)})
    return out


# ---- one item ----------------------------------------------------------------------------------------------
def item_of(conn, engine, ctx: UserCtx, engagement: dict, item_id: int) -> dict:
    row = engine.get(conn, "ipo_requirement", ctx, str(item_id))
    if row["engagement_id"] != engagement["id"]:
        raise not_found("Item")
    return row


def change_item(conn, engine, ctx: UserCtx, engagement: dict, item: dict, payload: dict, *, imported: bool = False) -> None:
    """Status, dates, remarks, flag or wording. A receipt date makes a pending item received; receiving an item dates it today
    unless a date is given (not for an imported workbook: there the date is simply not known)."""
    values = only(payload, ITEM_FIELDS)
    if item["is_archived"]:
        raise conflict("This item has been removed. Restore it first.")
    if "description" in values and not values["description"]:
        raise bad_request(FIX, {"description": "Describe the document"})
    if "status" in values and values["status"] not in ITEM_STATUSES:
        raise bad_request(FIX, {"status": "Choose a status"})
    now, received = today(conn), day(values, "date_received")
    if received and received > now:
        raise bad_request(FIX, {"date_received": "This date is in the future"})
    status = values.get("status", item["status"])
    if received and "status" not in values:
        if status == NOT_APPLICABLE:
            raise bad_request("This item is marked not applicable. Change its status first.", {"date_received": "Not applicable"})
        if status == PENDING:
            status = values["status"] = RECEIVED
    if status not in (RECEIVED, PARTIAL):
        values["date_received"] = None
    elif values.get("status") == RECEIVED and not received and ("date_received" in values or not item["date_received"]) and not imported:
        values["date_received"] = now.isoformat()
    if values.get("status") == RECEIVED:
        values["is_flagged"] = False
    if "requested_on" in values:
        was, new = item["requested_on"] or engagement["requested_on"], day(values, "requested_on") or engagement["requested_on"]
        first = item["first_requested_on"] or was
        values["first_requested_on"] = first if first and new and first < new else None       # asked again; a date set back is a correction
    engine.update(conn, "ipo_requirement", ctx, str(item["id"]), values)


def add_item(conn, engine, ctx: UserCtx, engagement: dict, payload: dict, extra: dict | None = None) -> dict:
    values = only(payload, {"certificate", "description", "requested_on"})
    values.pop("updated_at", None)
    errors = {}
    if values.get("certificate") not in CERTIFICATES:
        errors["certificate"] = "Choose the certificate"
    if not values.get("description"):
        errors["description"] = "Describe the document"
    if errors:
        raise bad_request(FIX, errors)
    day(values, "requested_on")
    conn.execute("SELECT 1 FROM core.ipo_engagement WHERE id = %s FOR UPDATE", (engagement["id"],))      # one number at a time
    n = conn.execute("SELECT coalesce(max(item_no), 0) + 1 AS n FROM core.ipo_requirement WHERE engagement_id = %s AND certificate = %s",
                     (engagement["id"], values["certificate"])).fetchone()["n"]
    return engine.create(conn, "ipo_requirement", ctx, {**values, **(extra or {}), "engagement_id": engagement["id"], "company_id": engagement["company_id"], "item_no": n})


def attach(conn, engine, ctx: UserCtx, engagement: dict, item: dict, document_id) -> None:
    doc = engine.get(conn, "document", ctx, str(document_id)) if type(document_id) is int else None
    if doc is None or doc["company_id"] != engagement["company_id"] or doc["is_archived"]:
        raise bad_request("Choose a file stored for this company.", {"document_id": "Not available"})
    if conn.execute("SELECT 1 FROM core.ipo_requirement_document WHERE requirement_id = %s AND document_id = %s AND NOT is_archived", (item["id"], document_id)).fetchone():
        raise conflict("This file is already attached to this item.")
    engine.create(conn, "ipo_requirement_document", ctx, {"requirement_id": item["id"], "company_id": engagement["company_id"], "document_id": document_id})


def detach(conn, engine, ctx: UserCtx, item: dict, link_id: int) -> None:
    link = engine.get(conn, "ipo_requirement_document", ctx, str(link_id))
    if link["requirement_id"] != item["id"]:
        raise not_found("File")
    engine.set_archived(conn, "ipo_requirement_document", ctx, str(link_id), True)


# ---- the list sent to the client ------------------------------------------------------------------------------
def _long(d: date) -> str:
    return f"{d.day} {d:%B %Y}"


def request_text(conn, row: dict) -> str:
    """Only what is outstanding, grouped by certificate, in the firm's wording."""
    now, company = today(conn), conn.execute("SELECT name, cin FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()
    out = ["PENDING DOCUMENT REQUISITION - PCS CERTIFICATES (IPO)", f"Company : {company['name']}  ({company['cin']})", f"As on   : {_long(now)}"]
    if row["requested_on"] and row["requested_on"] <= now:
        out.append(f"Requisition originally issued on {_long(row['requested_on'])}.")
    items = [i for i in items_of(conn, row) if i["status"] in OUTSTANDING]
    if items:
        out += ["", "We are yet to receive the following documents / information. Items marked",
                '"part received" are those where some, but not all, of the papers have come in.', ""]
    else:
        out += ["", "Nothing is outstanding at present.", ""]
    wrap = lambda text, first, rest: textwrap.fill(" ".join(text.split()), 79, initial_indent=first, subsequent_indent=" " * rest, break_long_words=False, break_on_hyphens=False)      # noqa: E731
    for code, (title, _) in CERTIFICATES.items():
        mine = [i for i in items if i["certificate"] == code]
        if not mine:
            continue
        out += [f"{code}. {title.upper()}", "-" * min(len(title) + 3, 78)]
        for i in mine:
            out.append(wrap(i["description"] + (" [part received]" if i["status"] == PARTIAL else ""), f"  {i['item_no']}. ", 5))
            if i["first_requested_on"]:
                out.append(f"     (first requested on {_long(i['first_requested_on'])})")
            if i["remarks"]:
                out.append(wrap(i["remarks"], "     Note: ", 11))
        out.append("")
    if items:
        out += [f"Total outstanding items: {len(items)}", "", "We request you to provide the above at the earliest to enable us to issue",
                "the certificates. Please write to us if any item is not applicable to the", "Company, and we will mark it accordingly.", ""]
    return "\n".join(out + ["For BMP & Co. LLP", "Company Secretaries"])


# ---- history -----------------------------------------------------------------------------------------------------
def _capital_lines(row: dict) -> dict:
    """The decisions about the share capital, one line each."""
    out = {"pre_offer_shares": row.get("pre_offer_shares")}
    for key, h in (row.get("holders") or {}).items():
        out |= {f"{key}: role": h.get("role"), f"{key}: printed as": h.get("print_as")}
    for key, people in (row.get("allottees") or {}).items():
        out[f"allottees of {key.split('|')[1]}"] = "; ".join(f"{a['name']} {a['shares']:,}" for a in people)
    return out


def history(conn, row: dict, limit: int, offset: int) -> list[dict]:
    """What the audit log holds. `conn` is the privileged, read-only connection; the caller has checked access to `row`."""
    rows = conn.execute(
        """SELECT l.id, l.table_name, l.operation, l.changed_at, l.old_row, l.new_row, coalesce(u.name, 'User #' || l.actor) AS actor,
                  r.certificate || r.item_no AS ref, d.filename
           FROM audit.log l LEFT JOIN core.app_user u ON u.id = l.actor
           LEFT JOIN core.ipo_requirement r ON l.table_name = ANY(ARRAY['ipo_requirement','ipo_requirement_document'])
                AND r.id = CASE l.table_name WHEN 'ipo_requirement' THEN l.record_id WHEN 'ipo_requirement_document' THEN (l.new_row->>'requirement_id')::bigint END
           LEFT JOIN core.document d ON l.table_name = 'ipo_requirement_document' AND d.id = (l.new_row->>'document_id')::bigint
           WHERE l.table_schema = 'core' AND ((l.table_name = 'ipo_engagement' AND l.record_id = %(id)s)
              OR (l.table_name = 'ipo_requirement' AND l.new_row->>'engagement_id' = %(id)s::text AND (l.operation <> 'INSERT' OR l.changed_at > %(made)s))
              OR (l.table_name = 'ipo_requirement_document' AND r.engagement_id = %(id)s)
              OR (l.table_name = ANY(ARRAY['ipo_capital','ipo_capital_file']) AND l.new_row->>'engagement_id' = %(id)s::text
                  AND (l.table_name = 'ipo_capital_file' OR l.operation <> 'INSERT')))
           ORDER BY l.id DESC LIMIT %(limit)s OFFSET %(offset)s""",
        {"id": row["id"], "made": row["created_at"], "limit": limit, "offset": offset}).fetchall()              # the standard list is not 35 separate entries
    out = []
    for r in rows:
        old, new = r["old_row"] or {}, r["new_row"] or {}
        what = {"ipo_engagement": "Engagement", "ipo_requirement": f"Item {r['ref']}", "ipo_requirement_document": f"Item {r['ref']}, file {r['filename']}",
                "ipo_capital": "Share capital", "ipo_capital_file": f"Share capital {new.get('kind')} {new.get('filename')}"}[r["table_name"]]
        if r["table_name"] == "ipo_capital":
            old, new = _capital_lines(old), _capital_lines(new)
        changes = {} if r["operation"] == "INSERT" else {k: {"from": old.get(k), "to": new.get(k)} for k in sorted(set(old) | set(new))
                                                        if old.get(k) != new.get(k) and k not in ("updated_at", "archived_at", "archived_by")}
        out.append({"id": r["id"], "at": r["changed_at"], "actor": r["actor"], "operation": r["operation"], "what": what, "changes": changes})
    return out
