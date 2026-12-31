"""Posting an allotment to the company's official records: shareholders, share allotments, holdings, the capital event, the capital summary of
the year, and the forms MGT-14 and PAS-3.

One person asks and another confirms (ops.confirmation, subject_type 'placement_allotment'); an administrator may do both. What will be written is worked out the
same way both times and compared, so a change made in between has to be asked for again. Nothing is written before that.
Shares only: debentures and warrants do not make a member, and the system has no register for them yet."""
from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from datetime import timedelta
from decimal import Decimal

from psycopg.types.json import Jsonb

from ..access import UserCtx
from ..drafting.fmt import fmt_date, fy_of
from ..errors import ApiError, bad_request, conflict, forbidden
from ..updates.kinds import Plan, form_filed, write
from . import minutes, service
from .compliance import SHARE_CLASS, inr
from .steps import STEPS

SUBJECT = "placement_allotment"
CATEGORIES = {"individual": "PUB_IND", "body corporate": "PUB_CORP", "company": "PUB_CORP", "mutual fund": "PUB_MF", "bank": "PUB_BANK",
              "promoter": "PROMOTER_IND", "insurance company": "PUB_INS", "venture capital fund": "PUB_VC", "fii": "PUB_FII"}


def _flat(s) -> str:
    return " ".join(str(s or "").lower().split())


def demat(folio: str | None) -> tuple[str, str] | None:
    """(DP ID, client ID) when it is a demat account: NSDL 'IN' + 6 digits and 8 more, CDSL 16 digits."""
    s = re.sub(r"[\s\-/]", "", folio or "").upper()
    return (s[:8], s[8:]) if re.fullmatch(r"IN\d{14}|\d{16}", s) else None


# ---- what would be written -------------------------------------------------------------------------------
def _share_class(conn, row: dict, choice) -> tuple[list[dict], dict | None, str | None]:
    """(the company's classes of this kind, the one to use or None for a new one, what has to be settled first)"""
    code = {"equity": "EQUITY", "preference": "PREFERENCE"}[SHARE_CLASS[row["security_type"]]]
    have = conn.execute(
        """SELECT sc.id, sc.nominal_value, sc.description, lv.label FROM core.share_class sc JOIN core.lookup_value lv ON lv.id = sc.class_id
           WHERE sc.company_id = %s AND lv.code = %s AND NOT sc.is_archived ORDER BY sc.id""", (row["company_id"], code)).fetchall()
    fits = [c for c in have if row["face_value"] is None or c["nominal_value"] == row["face_value"]]
    if choice == "new":
        return have, None, None
    if choice:
        one = next((c for c in fits if c["id"] == choice), None)
        return have, one, None if one else "Choose a share class with the face value of this issue."
    held = {r["id"] for r in conn.execute("SELECT DISTINCT share_class_id AS id FROM core.shareholding WHERE share_class_id = ANY(%s::bigint[]) AND valid_to IS NULL AND NOT is_archived", ([c["id"] for c in fits],))} if len(fits) > 1 else set()
    if len(held) == 1:                                                  # only one of them has shares in issue
        return have, next(c for c in fits if c["id"] in held), None
    if len(fits) > 1:
        return have, None, "The company has several share classes of this kind. Choose the one these shares belong to."
    return have, fits[0] if fits else None, None


def plan(conn, row: dict, choice=None) -> dict:
    problems, warnings = [], []
    if row["security_type"] not in SHARE_CLASS:
        return {"supported": False, "problems": ["Only equity and preference shares are posted to the official records. "
                f"There is no register for {row['security_type']} yet."], "warnings": [], "people": []}
    filled, read, unsure = minutes.fill(conn, row)                                       # what is blank and the saved meetings say
    row = {**row, **filled}
    warnings += unsure
    linked = service._linked_meetings(conn, row)
    on = service.event_of(row, STEPS["ALLOTMENT_MEETING"], linked, None).actual
    step = conn.execute("SELECT t.status FROM ops.task_instance t JOIN activity.step_template s ON s.id = t.step_id WHERE t.instance_id = %s "
                        "AND s.step_key = 'ALLOTMENT_MEETING' AND NOT t.is_archived", (row["activity_instance_id"],)).fetchone()
    if row["status"] == "Cancelled":
        problems.append("This issue is cancelled.")
    minuted = on and linked.get("allotment_meeting_id", {}).get("status") == "held"       # the saved minutes record the allotment: the checklist can follow
    if not on:
        problems.append("The Board Meeting that allotted these shares is not saved yet. Upload its minutes above: the date and terms are read from them. "
                        "Or complete checklist step 9 with the date of allotment.")
    elif not minuted and (not step or step["status"] != "completed"):
        problems.append("Complete checklist step 9 (Board Meeting for allotment) first, with the date of allotment.")
    elif minuted:
        left = conn.execute("SELECT count(*) AS n FROM ops.task_instance t JOIN activity.step_template s ON s.id = t.step_id WHERE t.instance_id = %s AND NOT t.is_archived AND t.status NOT IN ('completed', 'skipped') "
                            "AND s.seq <= (SELECT seq FROM activity.step_template WHERE step_key = 'ALLOTMENT_MEETING' AND template_id = s.template_id LIMIT 1)", (row["activity_instance_id"],)).fetchone()["n"]
        if left:
            warnings.append(f"{left} checklist step(s) up to the allotment are still open. Posting does not mark them complete.")
    missing = [label for k, label in (("number_of_securities", "number of securities"), ("face_value", "face value"), ("premium", "premium"),
                                      ("issue_price", "issue price")) if row[k] is None]
    if missing:
        problems.append(f"Not found in the saved meetings: {', '.join(missing)}. Upload the minutes of the meeting that approved or allotted the issue above, or enter them under Details.")
    elif row["issue_price"] != row["face_value"] + row["premium"]:
        problems.append(f"The issue price {inr(row['issue_price'])} is not the face value and premium together ({inr(row['face_value'] + row['premium'])}).")
    people = conn.execute("SELECT * FROM core.placement_allottee WHERE placement_id = %s AND NOT is_archived ORDER BY id", (row["id"],)).fetchall()
    if not people:
        problems.append("No allottee is listed.")
    elif not missing:
        listed = sum(a["number_of_securities"] or 0 for a in people)
        if listed != row["number_of_securities"]:
            problems.append(f"The allottees' securities add up to {listed:,}, but the issue is for {row['number_of_securities']:,}.")
    classes, cls, unsettled = _share_class(conn, row, choice)
    if unsettled:
        problems.append(unsettled)

    pans = [a["pan"].strip().upper() for a in people if a["pan"] and a["pan"].strip()]
    known: dict[str, list[dict]] = {}
    for s in conn.execute("SELECT id, name, upper(btrim(pan)) AS pan FROM core.shareholder WHERE upper(btrim(pan)) = ANY(%s) AND NOT is_archived ORDER BY id", (pans,)):
        known.setdefault(s["pan"], []).append(s)
    held = conn.execute(
        """SELECT h.*, s.name, upper(btrim(s.pan)) AS pan FROM core.shareholding h JOIN core.shareholder s ON s.id = h.shareholder_id
           WHERE h.company_id = %s AND NOT h.is_archived AND (h.valid_to IS NULL OR h.valid_to >= %s) ORDER BY h.id""", (row["company_id"], on or service.today(conn))).fetchall()
    members: dict[int, dict] = {}
    for h in held:
        if h["valid_to"] is None:
            members[h["shareholder_id"]] = {"id": h["shareholder_id"], "name": h["name"], "pan": h["pan"]}
    owner = {_flat(h["folio_number"]): h["shareholder_id"] for h in held if h["folio_number"] and h["valid_to"] is None}

    out, holdings, folios, blank = [], {}, {}, Counter()
    for a in people:
        name, pan, n = a["name"], (a["pan"] or "").strip().upper(), a["number_of_securities"]
        if not n:
            problems.append(f"{name}: enter the number of securities.")
            continue
        who, same = None, known.get(pan, []) if pan else []
        if len(same) > 1:
            same = [s for s in same if s["id"] in members] or same
        if len(same) > 1:
            problems.append(f"{name}: {len(same)} shareholders on record have the PAN {pan}. Correct those records first.")
        elif same:
            who = same[0]
            if _flat(who["name"]) != _flat(name):
                warnings.append(f"{name}: the PAN belongs to “{who['name']}” in the shareholder records, who will be used.")
        else:
            named = [m for m in members.values() if _flat(m["name"]) == _flat(name) and not (pan and m["pan"])]
            if a["is_existing_member"] and len(named) == 1:
                who = named[0]
                warnings.append(f"{name}: matched to the present shareholder by name only.")
            elif a["is_existing_member"]:
                problems.append(f"{name}: marked as already a member, but no such shareholder was found. Check the PAN and name, or clear the mark.")
            elif named:
                warnings.append(f"{name}: a present shareholder has the same name. This will be a separate person unless you mark the allottee as already a member.")
        key = who["id"] if who else (pan or f"new-{a['id']}")
        folio = (a["folio_no"] or "").strip() or None
        mine = [h for h in held if cls and h["shareholder_id"] == key and h["share_class_id"] == cls["id"]]
        current = [h for h in mine if h["valid_to"] is None]
        if folio is None and len(current) > 1:
            problems.append(f"{name}: holds shares under several folios. Enter the folio these shares go to.")
        base = (next((h for h in current if _flat(h["folio_number"]) == _flat(folio)), None) if folio else current[0] if len(current) == 1 else None)
        folio = base["folio_number"] if base else folio
        if folio:
            taken = folios.setdefault(_flat(folio), owner.get(_flat(folio), key))
            if taken != key:
                problems.append(f"{name}: folio {folio} belongs to someone else.")
        else:
            blank["folio"] += 1
        if on and any(h["valid_from"] >= on or h["valid_to"] for h in mine if _flat(h["folio_number"]) == _flat(folio)):
            problems.append(f"{name}: a holding on record already begins on or after the allotment ({fmt_date(on)}). Enter this one by hand.")
        lo, hi = a["distinctive_from"], a["distinctive_to"]
        if (lo is None) != (hi is None) or (lo is not None and hi - lo + 1 != n):
            problems.append(f"{name}: the distinctive numbers do not cover {n:,} securities.")
        blank["distinctive"] += lo is None and not demat(folio)
        blank["pan"] += not pan
        blank["category"] += bool(a["category"]) and not who and not _category(conn, a["category"])
        due = a["amount_payable"] if a["amount_payable"] is not None else (n * row["issue_price"] if row["issue_price"] is not None else None)
        blank["unpaid"] += (a["amount_received"] or 0) < (due or 0)
        entry = {"allottee_id": a["id"], "name": name, "pan": pan or None, "folio": folio, "securities": n, "from": lo, "to": hi, "key": key,
                 "shareholder_id": who["id"] if who else None, "holding_id": base["id"] if base else None, "held_before": base["number_of_shares"] if base else 0,
                 "total": _money(n * row["issue_price"]) if row["issue_price"] is not None else None}
        out.append(entry)
        holdings.setdefault((key, _flat(folio)), []).append(entry)
    for group in holdings.values():
        after = group[0]["held_before"] + sum(e["securities"] for e in group)
        for e in group:
            e["held_after"] = after
    ranges = sorted((e["from"], e["to"], e["name"]) for e in out if e["from"] is not None and e["to"] is not None)
    for (_, hi, a), (lo, _, b) in zip(ranges, ranges[1:]):
        if lo <= hi:
            problems.append(f"{a} and {b} have overlapping distinctive numbers.")
    for key, text in (("unpaid", "have not paid the full amount, by the figures under Allottees"), ("pan", "have no PAN"), ("folio", "have no folio or demat account"),
                      ("distinctive", "have no distinctive numbers"), ("category", "have a category the shareholder records do not know; it will be left blank")):
        if blank[key]:
            warnings.append(f"{blank[key]} allottee(s) {text}.")
    if on and cls:
        n = conn.execute("SELECT count(*) AS n FROM core.allotment WHERE company_id = %s AND share_class_id = %s AND allotment_date = %s AND NOT is_archived",
                         (row["company_id"], cls["id"], on)).fetchone()["n"]
        if n:
            warnings.append(f"{n} allotment(s) of this class are already recorded for {fmt_date(on)}. Make sure this issue was not entered by hand.")
    failed = [f["title"] for f in service.findings(conn, row) if f["level"] == "fail"]
    if failed:
        warnings.append(f"The compliance check fails: {'; '.join(failed)}.")
    more = forms(conn, row)
    if on and cls and out and row["face_value"] is not None:
        _capital(conn, row, cls["id"], on, sum(e["securities"] for e in out), more)
    warnings += more.warnings
    facts = [on, cls["id"] if cls else "new", [row[k] for k in ("security_type", "face_value", "premium", "issue_price", "allotment_meeting_id")], out,
             [[a[k] for k in ("id", "father_or_spouse_name", "email", "address", "category", "is_non_resident")] for a in people],
             more.changes, [{k: v for k, v in x.items() if k != "version"} for x in more.steps]]
    return {"supported": True, "date": on, "problems": problems, "warnings": warnings, "people": out, "classes": classes, "also": more.changes, "more": more, "read": read, "filled": filled, "needs_minutes": bool(missing or not on or (minuted and not (row["board_meeting_id"] and row["general_meeting_id"]))),
            "share_class_id": cls["id"] if cls else None, "new_class": cls is None and not unsettled, "choice": choice,
            "new_shareholders": len({e["key"] for e in out if e["shareholder_id"] is None}), "securities": sum(e["securities"] for e in out),
            "total": sum((e["total"] or Decimal(0) for e in out), Decimal(0)),
            "hash": hashlib.sha256(json.dumps(facts, default=str).encode()).hexdigest()}


def _capital(conn, row: dict, cls: int, on, n: int, p: Plan) -> None:
    """The capital summary of the year of allotment, with these shares added to the issued, subscribed and paid-up capital."""
    face, fy = Decimal(row["face_value"]), fy_of(on)
    rows = conn.execute("SELECT * FROM core.capital_snapshot WHERE company_id = %s AND share_class_id = %s AND NOT is_archived ORDER BY as_of_date DESC, id DESC", (row["company_id"], cls)).fetchall()
    year = [r for r in rows if r["financial_year"] == fy and r["snapshot_type"] == "closing"]
    last = year[0] if year else rows[0] if rows else None
    label = f"Capital summary {fy}"
    if last is None:
        p.warnings.append("The company has no capital summary to add these shares to. Enter one in Master Data.")
    elif len(year) > 1:
        p.warnings.append(f"The capital summary for {fy} is recorded {len(year)} times, so it is not changed. Correct that in Master Data.")
    elif last["as_of_date"] >= on:
        p.warnings.append(f"The capital summary is already recorded as on {fmt_date(last['as_of_date'])}, on or after the allotment, so it is not changed. Check that it includes these shares.")
    else:
        since = conn.execute("SELECT coalesce(sum(number_of_shares), 0)::bigint AS n FROM core.allotment WHERE share_class_id = %s AND allotment_date > %s AND allotment_date <= %s AND NOT is_archived",
                             (cls, last["as_of_date"], on)).fetchone()["n"]
        values = {"as_of_date": on.isoformat()}
        for k in ("issued", "subscribed", "paid_up"):
            if last[f"{k}_shares"] is not None:
                values[f"{k}_shares"] = last[f"{k}_shares"] + since + n
            if last[f"{k}_amount"] is not None:
                values[f"{k}_amount"] = str(_money(last[f"{k}_amount"] + (since + n) * face))
        if values.get("paid_up_shares") is not None:
            p.show(f"{label}: paid-up shares", last["paid_up_shares"], values["paid_up_shares"])
        if last["authorised_shares"] is not None and (values.get("issued_shares") or 0) > last["authorised_shares"]:
            p.warnings.append(f"The issued capital ({values['issued_shares']:,} shares) is more than the authorised capital in the records ({last['authorised_shares']:,}). Post the general meeting that increased it first.")
        if year:
            p.update("capital_snapshot", last, values)
        else:
            p.create("capital_snapshot", {"company_id": row["company_id"], "share_class_id": cls, "financial_year": fy, "snapshot_type": "closing",
                                          **{k: last[k] if k == "authorised_shares" or last[k] is None else str(last[k]) for k in ("authorised_shares", "authorised_amount")}, **values})


def forms(conn, row: dict) -> Plan:
    """MGT-14 and PAS-3, as the checklist has them: due, and filed once their dates are in."""
    p, linked = Plan(), service._linked_meetings(conn, row)
    passed = service.event_of(row, STEPS["EGM"], linked, None).actual
    allotted = row["allotment_date"] or service.event_of(row, STEPS["ALLOTMENT_MEETING"], linked, None).actual
    for form, base, days, filed, what in (("MGT-14", passed, 30, row["mgt14_filed_date"], "Special resolution for the private placement"), ("PAS-3", allotted, 15, row["pas3_filed_date"], "Return of allotment")):
        if base:
            form_filed(conn, {"company_id": row["company_id"]}, {"form_name": form, "issue": row["reference"], "description": f"{what}, {row['reference']}", "financial_year": fy_of(base),
                                                                 "due_date": (base + timedelta(days=days)).isoformat(), "filing_date": filed.isoformat() if filed else None}, p)
    return p


def _money(v) -> Decimal:
    return Decimal(v).quantize(Decimal("0.01"))


def _category(conn, text: str | None) -> int | None:
    t = _flat(text)
    r = conn.execute("SELECT lv.id FROM core.lookup_value lv JOIN core.lookup_list l ON l.id = lv.list_id WHERE l.code = 'SHAREHOLDER_CATEGORY' "
                     "AND (lower(lv.label) = %s OR lv.code = %s)", (t, CATEGORIES.get(t))).fetchone() if t else None
    return r["id"] if r else None


# ---- the screen ----------------------------------------------------------------------------------------
def pending(conn, row: dict) -> dict | None:
    """The request this issue is waiting on: the one ask() noted on the issue, so no other confirmation record can stand in for it."""
    return conn.execute("SELECT c.id, c.requested_by, c.created_at, u.name AS requested_by_name FROM ops.confirmation c JOIN core.app_user u ON u.id = c.requested_by "
                        "WHERE c.id = %s AND c.subject_type = %s AND c.subject_id = %s AND c.status = 'pending' AND NOT c.is_archived",
                        ((row["official_request"] or {}).get("confirmation"), SUBJECT, row["id"])).fetchone()


def installed(row: dict) -> None:
    if "official_at" not in row:                                                      # migration 022 has not been applied yet
        raise ApiError(501, "not_configured", "Posting to the official records needs the database update 022, which has not been applied yet.")


def screen(conn, ctx: UserCtx, row: dict, choice=None) -> dict:
    installed(row)
    can = row["company_id"] in ctx.writable and not row["is_archived"]
    if row["official_at"]:
        name = conn.execute("SELECT name FROM core.app_user WHERE id = %s", (row["official_by"],)).fetchone()["name"]
        people = conn.execute(
            """SELECT a.name, a.pan, a.folio_no AS folio, t.id AS allotment_id, t.number_of_shares AS securities, t.total_amount AS total, t.shareholder_id
               FROM core.placement_allottee a JOIN core.allotment t ON t.id = a.allotment_id WHERE a.placement_id = %s ORDER BY a.id""", (row["id"],)).fetchall()
        return {"state": "posted", "posted_by": name, "posted_at": row["official_at"], "date": row["allotment_date"], "people": people, "can_write": can,
                "also": forms(conn, row).changes, "alone": ctx.is_admin}
    ask, last = pending(conn, row), row["official_request"] or {}
    p = plan(conn, row, last.get("choice") if ask else choice)
    changed = bool(ask) and p.get("hash") != last.get("hash")
    p.pop("more", None)
    p.pop("filled", None)
    return {**p, "mark": p.pop("hash", None), "alone": ctx.is_admin, "state": "asked" if ask else "open", "asked": ask, "changed": changed, "returned": None if ask else last.get("returned"), "can_write": can,
            "can_confirm": can and bool(ask) and ctx.may_confirm(ask["requested_by"]) and not changed and not p["problems"]}


# ---- ask, return, confirm ----------------------------------------------------------------------------------
def _locked(conn, row: dict) -> None:
    """One posting at a time in a company: two issues may add to the same holding."""
    conn.execute("SELECT pg_advisory_xact_lock(hashtext('official_records'), %s::int)", (row["company_id"],))
    fresh = conn.execute("SELECT * FROM core.private_placement WHERE id = %s FOR UPDATE", (row["id"],)).fetchone()
    if fresh["official_at"]:
        raise conflict("This allotment is already in the official records.", "posted")
    row.update(fresh)


def ask(conn, engine, ctx: UserCtx, row: dict, choice) -> None:
    if choice not in (None, "new") and type(choice) is not int:
        raise bad_request("Choose a share class.", {"share_class_id": "Choose a share class"})
    _locked(conn, row)
    if pending(conn, row):
        raise conflict("This is already waiting to be confirmed.", "asked")
    p = plan(conn, row, choice)
    if p["problems"]:
        raise conflict(p["problems"][0] + (f" ({len(p['problems']) - 1} more)" if len(p["problems"]) > 1 else ""), "not_ready")
    if p["filled"]:                                                                    # the terms read from the meetings are saved on the issue, as if entered
        service.update(conn, engine, ctx, row, {**{k: v if isinstance(v, int) else str(v) for k, v in p["filled"].items()}, "updated_at": row["updated_at"].isoformat()})
        row.update(conn.execute("SELECT * FROM core.private_placement WHERE id = %s", (row["id"],)).fetchone())
        p = plan(conn, row, choice)
    made = conn.execute("INSERT INTO ops.confirmation (subject_type, subject_id, requested_by) VALUES (%s, %s, %s) RETURNING id", (SUBJECT, row["id"], ctx.id)).fetchone()["id"]
    conn.execute("UPDATE core.private_placement SET official_request = %s WHERE id = %s", (Jsonb({"choice": choice, "hash": p["hash"], "confirmation": made}), row["id"]))


def commit(conn, engine, ctx: UserCtx, row: dict, choice, mark) -> None:
    """The one button of the popup: an administrator's posting is written at once, anyone else's is asked for."""
    if row["official_at"]:
        return post_forms(conn, engine, ctx, row)
    if plan(conn, row, choice).get("hash") != mark:
        raise conflict("The issue, its allottees or the company's shareholders have changed since this was shown. Check the list again.", "changed")
    ask(conn, engine, ctx, row, choice)
    if ctx.is_admin:
        confirm(conn, engine, ctx, row)
    return None


def post_forms(conn, engine, ctx: UserCtx, row: dict) -> None:
    """After the allotment is posted: the filing date of a form entered later on the checklist."""
    if not ctx.is_admin:
        raise forbidden("An administrator confirms the filing dates of a posted placement.")
    conn.execute("SELECT pg_advisory_xact_lock(hashtext('official_records'), %s::int)", (row["company_id"],))
    write(conn, engine, ctx, forms(conn, row))


def _asked(conn, row: dict) -> dict:
    _locked(conn, row)
    c = pending(conn, row)
    if c is None:
        raise conflict("Nobody has asked for this allotment to be posted.", "not_asked")
    return c


def give_back(conn, ctx: UserCtx, row: dict, note) -> None:
    """The checker returns it with a note, or the person who asked withdraws it."""
    c, note = _asked(conn, row), str(note or "").strip()
    if not note and c["requested_by"] != ctx.id:
        raise bad_request("Say what needs to change.", {"note": "Required when returning"})
    conn.execute("UPDATE ops.confirmation SET status = 'rejected', confirmed_by = %s, confirmed_at = now() WHERE id = %s", (ctx.id, c["id"]))
    conn.execute("UPDATE core.private_placement SET official_request = %s WHERE id = %s",
                 (Jsonb({"returned": {"by": ctx.name, "note": note}} if c["requested_by"] != ctx.id else None), row["id"]))


def confirm(conn, engine, ctx: UserCtx, row: dict) -> None:
    c = _asked(conn, row)
    if not ctx.may_confirm(c["requested_by"]):
        raise forbidden("Someone other than the person who asked must confirm this.")
    asked_for = row["official_request"] or {}
    p = plan(conn, row, asked_for.get("choice"))
    if p.get("hash") != asked_for.get("hash"):
        raise conflict("The issue, its allottees or the company's shareholders have changed since this was asked for. Return it, so that it is asked for again.", "changed")
    if p["problems"]:
        raise conflict(p["problems"][0], "not_ready")
    _write(conn, engine, ctx, row, p)
    conn.execute("UPDATE ops.confirmation SET status = 'confirmed', confirmed_by = %s, confirmed_at = now() WHERE id = %s", (ctx.id, c["id"]))


def _write(conn, engine, ctx: UserCtx, row: dict, p: dict) -> None:
    cid, on, face = row["company_id"], p["date"], row["face_value"]
    people = {a["id"]: a for a in conn.execute("SELECT * FROM core.placement_allottee WHERE placement_id = %s AND NOT is_archived", (row["id"],))}
    cls = p["share_class_id"]
    if cls is None:
        code = {"equity": "EQUITY", "preference": "PREFERENCE"}[SHARE_CLASS[row["security_type"]]]
        kind = conn.execute("SELECT lv.id FROM core.lookup_value lv JOIN core.lookup_list l ON l.id = lv.list_id WHERE l.code = 'CLASS_OF_SHARES' AND lv.code = %s", (code,)).fetchone()["id"]
        cls = engine.create(conn, "share_class", ctx, {"company_id": cid, "class_id": kind, "nominal_value": str(face), "description": f"{row['security_type']} ({row['reference']})"})["id"]
    holder: dict = {}
    for e in p["people"]:
        a = people[e["allottee_id"]]
        if e["key"] not in holder:
            holder[e["key"]] = e["shareholder_id"] or engine.create(conn, "shareholder", ctx, {
                "name": a["name"], "father_spouse": a["father_or_spouse_name"], "pan": e["pan"], "email": a["email"], "address": a["address"],
                "category_id": _category(conn, a["category"]), "is_foreign": a["is_non_resident"]})["id"]
        account, n = demat(e["folio"]), e["securities"]
        made = engine.create(conn, "allotment", ctx, {
            "company_id": cid, "round_reference": row["reference"], "shareholder_id": holder[e["key"]], "share_class_id": cls, "number_of_shares": n,
            "allotment_date": on.isoformat(), "face_value": str(_money(face)), "premium_per_share": str(_money(row["premium"])), "issue_price": str(_money(row["issue_price"])),
            "face_value_amount": str(_money(n * face)), "premium_amount": str(e["total"] - _money(n * face)), "total_amount": str(e["total"]),
            "distinctive_from": _text(e["from"]), "distinctive_to": _text(e["to"]), "dp_id": account and account[0], "client_id": account and account[1],
            "board_meeting_id": row["allotment_meeting_id"]})
        conn.execute("UPDATE core.placement_allottee SET allotment_id = %s WHERE id = %s", (made["id"], a["id"]))
    groups: dict[tuple, list[dict]] = {}
    for e in p["people"]:
        groups.setdefault((e["key"], _flat(e["folio"])), []).append(e)
    for (key, _), lots in groups.items():
        _hold(conn, engine, ctx, cid, holder[key], cls, face, on, lots)
    reason = conn.execute("SELECT lv.id FROM core.lookup_value lv JOIN core.lookup_list l ON l.id = lv.list_id WHERE l.code = 'CAPITAL_INCREASE_REASON' AND lv.code = 'PRIVATE_PLACE'").fetchone()
    engine.create(conn, "capital_event", ctx, {
        "company_id": cid, "financial_year": fy_of(on), "event_type": "increase", "reason_id": reason and reason["id"], "event_date": on.isoformat(),
        "details": f"{row['reference']}: {p['securities']:,} {row['security_type']} of {inr(face)} each allotted by private placement at {inr(row['issue_price'])}"})
    write(conn, engine, ctx, p["more"])
    conn.execute("UPDATE core.private_placement SET allotment_date = %s, official_by = %s, official_at = now() WHERE id = %s", (on, ctx.id, row["id"]))


def _hold(conn, engine, ctx, cid, holder, cls, face, on, lots: list[dict]) -> None:
    """A change in a holding is a new row from that day on; the row before it ends the day before."""
    e, account = lots[0], demat(lots[0]["folio"])
    ranges = [(x["from"], x["to"]) for x in lots]
    values = {"is_demat": bool(account), "dp_id": account and account[0], "client_id": account and account[1]}
    if e["holding_id"]:
        old = conn.execute("UPDATE core.shareholding SET valid_to = %s WHERE id = %s AND valid_to IS NULL AND number_of_shares = %s RETURNING *",
                           (on - timedelta(days=1), e["holding_id"], e["held_before"])).fetchone()
        if old is None:
            raise conflict("A holding changed just now. Try again.", "changed")
        values = {k: old[k] for k in ("is_demat", "dp_id", "client_id")}
        ranges.insert(0, tuple(int(v) if str(v or "").isdigit() else None for v in (old["distinctive_from"], old["distinctive_to"])))
    known = all(None not in r for r in ranges)
    ranges = sorted(ranges) if known else []
    whole = known and all(a[1] + 1 == b[0] for a, b in zip(ranges, ranges[1:]))       # one unbroken run, else they stay on the allotments
    engine.create(conn, "shareholding", ctx, {
        "company_id": cid, "shareholder_id": holder, "share_class_id": cls, "folio_number": e["folio"], "number_of_shares": e["held_after"], "face_value": str(_money(face)),
        "distinctive_from": _text(ranges[0][0]) if whole else None, "distinctive_to": _text(ranges[-1][1]) if whole else None, "valid_from": on.isoformat(), **values})


def _text(v) -> str | None:
    return None if v is None else str(v)
