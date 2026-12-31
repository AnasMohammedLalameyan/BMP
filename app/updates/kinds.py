"""The changes a meeting can make to a company's records.

Each kind has the fields a person fills in and a plan: the exact writes, worked out from those fields and the records as they are now.
Nothing here writes. The plan is made when the change is asked for and again when it is confirmed, and the two must be the same.
Agenda wording suggests a kind (suggest, below); reader.py reads its details from the text of the resolution."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from typing import Callable

from ..drafting.fmt import fmt_date, fy_of

GENERAL = ("AGM", "EGM")
WHOLE_TIME = {"WTD", "MD", "CMD", "CWMD"}
NOT_ON_BOARD = {"CS", "MANAGER", "CEO", "CFO"}
CATEGORY = {"IND_DIR": "INDEPENDENT", "NOM_DIR": "NOMINEE", "ALT_DIR": "ALTERNATE", **{c: "EXECUTIVE" for c in WHOLE_TIME}}
REASONS = ["Resigned", "Retired", "Term completed", "Removed", "Office vacated", "Death"]
BORROWINGS = ["Secured loans (excluding deposits)", "Unsecured loans", "Deposits"]
FILING_DAYS = {"MGT-14": 30, "DIR-12": 30, "ADT-1": 15, "SH-7": 30, "INC-22": 30, "MR-1": 60, "PAS-3": 30, "AOC-4": 30, "MGT-7": 60, "MGT-7A": 60}


@dataclass
class Plan:
    problems: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    changes: list[dict] = field(default_factory=list)          # what a person reads: {label, before, after}
    steps: list[dict] = field(default_factory=list)            # what is written: {do, table, id, values, name, version}
    keys: set[str] = field(default_factory=set)                # records touched, so that one request does not change the same one twice

    def show(self, label: str, before, after) -> None:
        self.changes.append({"label": label, "before": _text(before), "after": _text(after)})

    def create(self, table: str, values: dict, name: str | None = None) -> None:
        """A value "$name" stands for the id of the record an earlier step made."""
        self.steps.append({"do": "create", "table": table, "values": values, "name": name})

    def update(self, table: str, row: dict, values: dict) -> None:
        self.keys.add(f"{table}:{row['id']}")
        self.steps.append({"do": "update", "table": table, "id": row["id"], "values": values, "version": row["updated_at"]})


@dataclass
class Kind:
    label: str
    fields: Callable                                            # (conn, meeting) -> the form
    plan: Callable                                              # (conn, meeting, values, plan) -> None
    summary: Callable = lambda v: ""


def _text(v) -> str | None:
    if v is None or v == "":
        return None
    if isinstance(v, date):
        return fmt_date(v)
    return f"{v:,}" if isinstance(v, (int, Decimal)) and not isinstance(v, bool) else str(v)


def _flat(s) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\b(mr|mrs|ms|dr|shri|smt)\b\.?", "", str(s or "").lower())).strip()


def _day(v) -> date | None:
    return date.fromisoformat(v) if v else None


def form_name(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"^\s*(e-?)?form\s+(no\.?\s*)?", "", str(text or ""), flags=re.I)).strip().upper()


# ---- lists the forms offer ---------------------------------------------------------------------------------
def lookup(conn, code: str) -> list[dict]:
    return conn.execute("SELECT lv.id, lv.code, lv.label FROM core.lookup_value lv JOIN core.lookup_list l ON l.id = lv.list_id "
                        "WHERE l.code = %s AND NOT lv.is_archived ORDER BY lv.id", (code,)).fetchall()


def _lookup_id(conn, code: str, value: str | None) -> int | None:
    return next((r["id"] for r in lookup(conn, code) if r["code"] == value), None)


def stints(conn, company_id: int, only: int | None = None) -> list[dict]:
    """Directors and KMPs now in office."""
    return conn.execute(
        """SELECT ds.*, d.full_name, d.din,
                  (SELECT string_agg(lv.label, ', ' ORDER BY r.start_date) FROM core.directorship_role r JOIN core.lookup_value lv ON lv.id = r.designation_id
                    WHERE r.directorship_id = ds.id AND r.end_date IS NULL AND NOT r.is_archived) AS designation
           FROM core.directorship ds JOIN core.director d ON d.id = ds.director_id
           WHERE ds.company_id = %s AND NOT ds.is_archived AND ds.end_date IS NULL AND (%s::bigint IS NULL OR ds.id = %s) ORDER BY d.full_name, ds.id""",
        (company_id, only, only)).fetchall()


def committees(conn, company_id: int) -> list[dict]:
    return conn.execute("SELECT * FROM core.committee WHERE company_id = %s AND NOT is_archived AND dissolved_on IS NULL ORDER BY name, id", (company_id,)).fetchall()


def members(conn, company_id: int) -> list[dict]:
    return conn.execute(
        """SELECT m.*, c.name AS committee, d.full_name FROM core.committee_member m JOIN core.committee c ON c.id = m.committee_id
           JOIN core.directorship ds ON ds.id = m.directorship_id JOIN core.director d ON d.id = ds.director_id
           WHERE c.company_id = %s AND NOT m.is_archived AND NOT c.is_archived AND m.end_date IS NULL ORDER BY c.name, d.full_name, m.id""", (company_id,)).fetchall()


def share_classes(conn, company_id: int) -> list[dict]:
    return conn.execute("SELECT sc.id, sc.nominal_value, sc.description, lv.label FROM core.share_class sc JOIN core.lookup_value lv ON lv.id = sc.class_id "
                        "WHERE sc.company_id = %s AND NOT sc.is_archived ORDER BY sc.id", (company_id,)).fetchall()


def _f(name, label, type="text", required=False, options=None, default=None, help=None) -> dict:      # noqa: A002
    return {"name": name, "label": label, "type": type, "required": required, "default": default, "help": help,
            "options": None if options is None else ([] if type == "multi" else [["", "Choose…"]]) + [[str(a), str(b)] for a, b in options]}


def _people(conn, m) -> list:
    return [(s["id"], s["full_name"] + (f" ({s['designation']})" if s["designation"] else "")) for s in stints(conn, m["company_id"])]


def known(conn, company_id: int) -> dict:
    """The records a resolution can name: people in office, committees and their members, share classes."""
    classes = conn.execute(
        """SELECT sc.id, sc.nominal_value, lv.code, EXISTS (SELECT 1 FROM core.shareholding h WHERE h.share_class_id = sc.id AND h.valid_to IS NULL AND NOT h.is_archived) AS used
           FROM core.share_class sc JOIN core.lookup_value lv ON lv.id = sc.class_id WHERE sc.company_id = %s AND NOT sc.is_archived ORDER BY sc.id""", (company_id,)).fetchall()
    return {"people": [(str(s["id"]), s["full_name"]) for s in stints(conn, company_id)], "committees": [(str(c["id"]), c["name"]) for c in committees(conn, company_id)],
            "members": [(str(x["id"]), x["full_name"], x["committee"]) for x in members(conn, company_id)],
            "classes": [{"id": str(c["id"]), "code": c["code"], "face": c["nominal_value"], "used": c["used"]} for c in classes]}


# ---- directors and KMPs ------------------------------------------------------------------------------------
def _flags(code: str) -> dict:
    return {"is_whole_time": code in WHOLE_TIME, "is_independent": code == "IND_DIR", "is_nominee": code == "NOM_DIR", "is_additional": code == "ADD_DIR",
            "is_alternate": code == "ALT_DIR", "is_board_member": code not in NOT_ON_BOARD}


def _designations(conn) -> list:
    return [(d["code"], d["label"]) for d in lookup(conn, "DESIGNATION") if d["code"] != "PROMOTER"]


def appointed_fields(conn, m):
    return [_f("full_name", "Full name", required=True), _f("din", "DIN", help="A person already on record is found by DIN and not entered twice."),
            _f("designation", "Appointed as", "select", True, _designations(conn)), _f("start_date", "Appointed from", "date", True, default=m["day"]),
            _f("pan", "PAN", help="Used only for a person not yet on record."), _f("email", "E-mail", help="Used only for a person not yet on record.")]


def appointed(conn, m, v, p: Plan):
    on, code = _day(v["start_date"]), v["designation"]
    role = next(d for d in lookup(conn, "DESIGNATION") if d["code"] == code)
    person = conn.execute("SELECT * FROM core.director WHERE din = %s", (v["din"],)).fetchone() if v["din"] else None
    if person and person["is_archived"]:
        p.problems.append(f"DIN {v['din']} belongs to an archived person record ({person['full_name']}). Restore that record first.")
        return
    if person:
        if _flat(person["full_name"]) != _flat(v["full_name"]):
            p.warnings.append(f"DIN {v['din']} is on record for “{person['full_name']}”, who will be used.")
        old = conn.execute("SELECT * FROM core.directorship WHERE company_id = %s AND director_id = %s AND (end_date IS NULL OR end_date >= %s) ORDER BY start_date",
                           (m["company_id"], person["id"], on)).fetchone()
        if old and old["is_archived"]:
            p.problems.append(f"An archived appointment of {person['full_name']} covers these dates. Restore it in the Directors page instead.")
        elif old:
            p.problems.append(f"{person['full_name']} is already in office since {fmt_date(old['start_date'])}. Use “Designation changed” instead." if old["end_date"] is None
                              else f"{person['full_name']} already has a term from {fmt_date(old['start_date'])} to {fmt_date(old['end_date'])}, which overlaps.")
    else:
        for s in stints(conn, m["company_id"]):
            if _flat(s["full_name"]) == _flat(v["full_name"]) and (not v["din"] or not s["din"]):
                p.problems.append(f"{s['full_name']} is already in office since {fmt_date(s['start_date'])}. Use “Designation changed” instead.")
        same = [d["din"] for d in conn.execute("SELECT din, full_name FROM core.director WHERE lower(btrim(full_name)) = lower(%s) AND NOT is_archived AND din IS NOT NULL", (v["full_name"],))]
        if same:
            p.warnings.append(f"A person of this name is on record with DIN {', '.join(same)}. If it is the same person, enter that DIN.")
        if not v["din"] and code not in NOT_ON_BOARD:
            p.warnings.append("No DIN is entered. A director needs one.")
        p.create("director", {"full_name": v["full_name"], "din": v["din"], "pan": v["pan"], "email": v["email"]}, "person")
    if code == "IND_DIR":
        p.warnings.append("Enter the independent director's term in the Directors page afterwards.")
    who = person["full_name"] if person else v["full_name"]
    p.keys.add(f"person:{v['din'] or _flat(who)}")
    p.create("directorship", {"company_id": m["company_id"], "director_id": person["id"] if person else "$person", "start_date": v["start_date"], **_flags(code),
                              "director_category_id": _lookup_id(conn, "DIRECTOR_CATEGORY", CATEGORY.get(code))}, "stint")
    p.create("directorship_role", {"directorship_id": "$stint", "designation_id": role["id"], "start_date": v["start_date"]})
    p.show("Person", "On record" if person else None, who + (f", DIN {v['din']}" if v["din"] else ""))
    p.show("Appointment", None, f"{role['label']} from {fmt_date(on)}")


def _stint(conn, m, v, p) -> dict | None:
    s = next(iter(stints(conn, m["company_id"], int(v["directorship_id"]))), None)
    if s is None:
        p.problems.append("This person is no longer in office in the company's records.")
    return s


def _open_roles(conn, stint: int) -> list[dict]:
    return conn.execute("SELECT r.*, lv.label, lv.code FROM core.directorship_role r JOIN core.lookup_value lv ON lv.id = r.designation_id "
                        "WHERE r.directorship_id = %s AND r.end_date IS NULL AND NOT r.is_archived ORDER BY r.id", (stint,)).fetchall()


def ceased_fields(conn, m):
    return [_f("directorship_id", "Who", "select", True, _people(conn, m)), _f("end_date", "Last day in office", "date", True, default=m["day"]),
            _f("reason", "Reason", "select", True, [(r, r) for r in REASONS])]


def ceased(conn, m, v, p: Plan):
    s, on = _stint(conn, m, v, p), _day(v["end_date"])
    if s is None:
        return
    if s["start_date"] > on:
        p.problems.append(f"{s['full_name']} was appointed on {fmt_date(s['start_date'])}, after this date.")
    p.show("In office", f"{s['full_name']}, since {fmt_date(s['start_date'])}", f"Until {fmt_date(on)} ({v['reason']})")
    p.update("directorship", s, {"end_date": v["end_date"], "cessation_reason": v["reason"]})
    for r in _open_roles(conn, s["id"]):
        if r["start_date"] > on:
            p.problems.append(f"The designation {r['label']} begins on {fmt_date(r['start_date'])}, after this date.")
        p.show("Designation", r["label"], f"Ends {fmt_date(on)}")
        p.update("directorship_role", r, {"end_date": v["end_date"]})
    for c in members(conn, m["company_id"]):
        if c["directorship_id"] == s["id"]:
            if c["start_date"] > on:
                p.problems.append(f"The membership of {c['committee']} begins on {fmt_date(c['start_date'])}, after this date.")
            p.show("Committee", c["committee"], f"Membership ends {fmt_date(on)}")
            p.update("committee_member", c, {"end_date": v["end_date"]})


def designation_fields(conn, m):
    return [_f("directorship_id", "Who", "select", True, _people(conn, m)), _f("designation", "New designation", "select", True, _designations(conn)),
            _f("start_date", "From", "date", True, default=m["day"]), _f("keep", "The present designation continues as well", "check")]


def designation(conn, m, v, p: Plan):
    s, on, code = _stint(conn, m, v, p), _day(v["start_date"]), v["designation"]
    if s is None:
        return
    role = next(d for d in lookup(conn, "DESIGNATION") if d["code"] == code)
    now = _open_roles(conn, s["id"])
    if on < s["start_date"]:
        p.problems.append(f"{s['full_name']} was appointed on {fmt_date(s['start_date'])}, after this date.")
    if any(r["code"] == code for r in now):
        p.problems.append(f"{s['full_name']} already is {role['label']} in the company's records.")
    if not v["keep"]:
        for r in now:
            if r["start_date"] >= on:
                p.problems.append(f"The designation {r['label']} begins on {fmt_date(r['start_date'])}, not before this date.")
            p.update("directorship_role", r, {"end_date": (on - timedelta(days=1)).isoformat()})
    codes = {code} | ({r["code"] for r in now} if v["keep"] else set())
    values = {"is_additional": "ADD_DIR" in codes, "is_alternate": "ALT_DIR" in codes, "is_whole_time": bool(codes & WHOLE_TIME),
              "is_board_member": s["is_board_member"] or code not in NOT_ON_BOARD, "is_independent": s["is_independent"] or code == "IND_DIR",
              "is_nominee": s["is_nominee"] or code == "NOM_DIR"}
    if values["is_independent"] and codes & WHOLE_TIME:
        p.problems.append(f"{s['full_name']} is recorded as an independent director, who cannot be whole-time. Correct that in the Directors page first.")
    p.update("directorship", s, values)
    p.create("directorship_role", {"directorship_id": s["id"], "designation_id": role["id"], "start_date": v["start_date"]})
    p.show(s["full_name"], ", ".join(r["label"] for r in now), f"{role['label']} from {fmt_date(on)}" + (", as well" if v["keep"] and now else ""))


# ---- auditors ----------------------------------------------------------------------------------------------
def auditor_fields(conn, m):
    return [_f("auditor_type", "Kind of auditor", "select", True, [(t["code"], t["label"]) for t in lookup(conn, "AUDITOR_TYPE")]), _f("name", "Name of the firm or person", required=True),
            _f("frn", "Firm registration number"), _f("pan", "PAN"), _f("email", "E-mail"), _f("address", "Address", "textarea"),
            _f("account_period_from", "Accounts from", "date", help="First day of the first financial year to be audited."),
            _f("account_period_to", "Accounts to", "date", help="Last day of the last financial year to be audited."), _f("term_years", "Term in years", "int")]


def auditor(conn, m, v, p: Plan):
    kind = next(t for t in lookup(conn, "AUDITOR_TYPE") if t["code"] == v["auditor_type"])
    start, end = _day(v["account_period_from"]), _day(v["account_period_to"])
    if start and end and end < start:
        p.problems.append("The accounts end before they begin.")
    general = m["type_code"] in GENERAL
    column = "gm_appointment_date" if general else "board_recommendation_date"
    same = [a for a in conn.execute("SELECT * FROM core.auditor WHERE company_id = %s AND auditor_type_id = %s AND NOT is_archived ORDER BY id", (m["company_id"], kind["id"]))
            if (_flat(a["frn"]) == _flat(v["frn"]) if a["frn"] and v["frn"] else _flat(a["name"]) == _flat(v["name"]))]
    given = {k: v[k] for k in ("frn", "pan", "email", "address", "account_period_from", "account_period_to", "term_years") if v[k] is not None}
    p.keys.add(f"auditor:{kind['code']}:{_flat(v['name'])}")
    # what the Board recommended is completed when the members appoint; it is not a second auditor
    waiting = [a for a in same if general and a["gm_appointment_date"] is None and a["board_recommendation_date"]]
    if len(waiting) == 1:
        a = waiting[0]
        p.show(f"{kind['label']} auditor", f"{a['name']}, recommended by the Board on {fmt_date(a['board_recommendation_date'])}", f"Appointed by the members on {fmt_date(m['date'])}")
        for k in given:
            if str(a[k] or "") != str(given[k]):
                p.show({"frn": "FRN", "pan": "PAN", "email": "E-mail", "address": "Address", "account_period_from": "Accounts from", "account_period_to": "Accounts to",
                        "term_years": "Term in years"}[k], a[k], _day(given[k]) if k.startswith("account") else given[k])
        p.update("auditor", a, {**given, "gm_appointment_date": m["day"]})
        return
    if any(a[column] == m["date"] for a in same):
        p.problems.append(f"{v['name']} is already recorded as appointed at this meeting.")
    for a in conn.execute("SELECT * FROM core.auditor WHERE company_id = %s AND auditor_type_id = %s AND NOT is_archived ORDER BY id", (m["company_id"], kind["id"])):
        if a not in same and start and (a["account_period_to"] is None or a["account_period_to"] >= start) and (a["account_period_from"] is None or not end or a["account_period_from"] <= end):
            p.warnings.append(f"{a['name']} is recorded as {kind['label'].lower()} auditor for a period that is not closed or overlaps. Correct its last year if it has ended.")
    p.create("auditor", {"company_id": m["company_id"], "auditor_type_id": kind["id"], "name": v["name"], **given, column: m["day"]})
    p.show(f"{kind['label']} auditor", None, v["name"] + (f", FRN {v['frn']}" if v["frn"] else ""))
    p.show("Appointed by the members" if general else "Appointed or recommended by the Board", None, m["date"])
    if start or end:
        p.show("Accounts", None, f"{fmt_date(start) if start else '…'} to {fmt_date(end) if end else '…'}")


# ---- the company -------------------------------------------------------------------------------------------
def office_fields(conn, m):
    return [_f("address", "New registered office", "textarea", True), _f("effective", "With effect from", "date", True, default=m["day"])]


def office(conn, m, v, p: Plan):
    c = conn.execute("SELECT id, registered_address, updated_at FROM core.company WHERE id = %s", (m["company_id"],)).fetchone()
    if _day(v["effective"]) > m["today"]:
        p.problems.append(f"The change takes effect on {fmt_date(v['effective'])}. It can be posted from that day.")
    if _flat(c["registered_address"]) == _flat(v["address"]):
        p.problems.append("This already is the registered office in the company's records.")
    p.show("Registered office", c["registered_address"], v["address"])
    p.show("With effect from", None, _day(v["effective"]))
    p.update("company", c, {"registered_address": v["address"]})


def committee_fields(conn, m):
    people = _people(conn, m)
    return [_f("name", "Name of the committee", required=True, help="For example Audit Committee, or Nomination and Remuneration Committee."), _f("constituted_on", "Constituted on", "date", True, default=m["day"]),
            _f("chairperson_id", "Chairperson", "select", False, people), _f("members", "Members", "multi", False, people), _f("meeting_frequency", "How often it meets")]


def committee(conn, m, v, p: Plan):
    if any(_flat(c["name"]) == _flat(v["name"]) for c in committees(conn, m["company_id"])):
        p.problems.append(f"The company already has a {v['name']}. Use “Committee member added” instead.")
    p.keys.add(f"committee:{_flat(v['name'])}")
    p.create("committee", {"company_id": m["company_id"], "name": v["name"], "constituted_on": v["constituted_on"], "meeting_frequency": v["meeting_frequency"]}, "committee")
    p.show("Committee", None, f"{v['name']}, constituted on {fmt_date(v['constituted_on'])}")
    chair, on = v["chairperson_id"], _day(v["constituted_on"])
    office_ = {str(s["id"]): s for s in stints(conn, m["company_id"])}
    for i in dict.fromkeys(([chair] if chair else []) + v["members"]):
        s = office_.get(i)
        if s is None:
            p.problems.append("A person chosen is no longer in office in the company's records.")
            continue
        if s["start_date"] > on:
            p.problems.append(f"{s['full_name']} was appointed on {fmt_date(s['start_date'])}, after the committee was constituted.")
        p.create("committee_member", {"committee_id": "$committee", "directorship_id": s["id"], "is_chairperson": i == chair, "start_date": v["constituted_on"]})
        p.show("Chairperson" if i == chair else "Member", None, s["full_name"])
    if not chair and not v["members"]:
        p.warnings.append("No member is chosen.")


def joined_fields(conn, m):
    return [_f("committee_id", "Committee", "select", True, [(c["id"], c["name"]) for c in committees(conn, m["company_id"])]), _f("directorship_id", "Who", "select", True, _people(conn, m)),
            _f("start_date", "From", "date", True, default=m["day"]), _f("is_chairperson", "As chairperson", "check")]


def joined(conn, m, v, p: Plan):
    s, on = _stint(conn, m, v, p), _day(v["start_date"])
    c = next((c for c in committees(conn, m["company_id"]) if str(c["id"]) == v["committee_id"]), None)
    if c is None:
        p.problems.append("This committee is no longer in the company's records.")
    if s is None or c is None:
        return
    if s["start_date"] > on:
        p.problems.append(f"{s['full_name']} was appointed on {fmt_date(s['start_date'])}, after this date.")
    if c["constituted_on"] and c["constituted_on"] > on:
        p.problems.append(f"{c['name']} was constituted on {fmt_date(c['constituted_on'])}, after this date.")
    now = [x for x in members(conn, m["company_id"]) if x["committee_id"] == c["id"]]
    if any(x["directorship_id"] == s["id"] for x in now):
        p.problems.append(f"{s['full_name']} already is a member of {c['name']}.")
    chair = next((x for x in now if x["is_chairperson"]), None)
    if v["is_chairperson"] and chair:
        p.warnings.append(f"{chair['full_name']} is recorded as chairperson and stays so until that membership is changed.")
    p.keys.add(f"member:{c['id']}:{s['id']}")
    p.create("committee_member", {"committee_id": c["id"], "directorship_id": s["id"], "is_chairperson": v["is_chairperson"], "start_date": v["start_date"]})
    p.show(c["name"], ", ".join(x["full_name"] for x in now), f"{s['full_name']} joins on {fmt_date(on)}" + (" as chairperson" if v["is_chairperson"] else ""))


def left_fields(conn, m):
    return [_f("member_id", "Member", "select", True, [(x["id"], f"{x['full_name']}, {x['committee']}") for x in members(conn, m["company_id"])]), _f("end_date", "Last day as member", "date", True, default=m["day"])]


def left(conn, m, v, p: Plan):
    x = next((x for x in members(conn, m["company_id"]) if str(x["id"]) == v["member_id"]), None)
    if x is None:
        p.problems.append("This membership has already ended in the company's records.")
        return
    if x["start_date"] > _day(v["end_date"]):
        p.problems.append(f"The membership begins on {fmt_date(x['start_date'])}, after this date.")
    p.show(x["committee"], f"{x['full_name']}, since {fmt_date(x['start_date'])}", f"Until {fmt_date(v['end_date'])}")
    p.update("committee_member", x, {"end_date": v["end_date"]})


# ---- money -------------------------------------------------------------------------------------------------
def capital_fields(conn, m):
    return [_f("share_class_id", "Share class", "select", True, [(c["id"], f"{c['label']}, ₹ {c['nominal_value']:f}" + (f" ({c['description']})" if c["description"] else "")) for c in share_classes(conn, m["company_id"])],
               help="A class that is not listed is added in Master Data first."),
            _f("authorised_shares", "New authorised number of shares", "int", True), _f("effective", "With effect from", "date", True, default=m["day"])]


def capital(conn, m, v, p: Plan):
    c = next((c for c in share_classes(conn, m["company_id"]) if str(c["id"]) == v["share_class_id"]), None)
    if c is None:
        p.problems.append("This share class is no longer in the company's records.")
        return
    if m["type_code"] not in GENERAL:
        p.problems.append("Only the members can change the authorised capital. Record it on the general meeting.")
    on, shares = _day(v["effective"]), int(v["authorised_shares"])
    if on > m["today"]:
        p.problems.append(f"The change takes effect on {fmt_date(on)}. It can be posted from that day.")
    amount, fy = (shares * c["nominal_value"]).quantize(Decimal("0.01")), fy_of(on)
    rows = conn.execute("SELECT * FROM core.capital_snapshot WHERE company_id = %s AND share_class_id = %s AND NOT is_archived ORDER BY as_of_date DESC, id DESC", (m["company_id"], c["id"])).fetchall()
    last = rows[0] if rows else None
    if last and last["financial_year"] > fy:
        p.problems.append(f"The capital summary already goes up to {last['financial_year']}. Correct the later years in Master Data.")
    before = last["authorised_shares"] if last else None
    if before == shares:
        p.problems.append("This already is the authorised capital in the company's records.")
    p.keys.add(f"capital:{c['id']}")
    year = next((r for r in rows if r["financial_year"] == fy and r["snapshot_type"] == "closing"), None)
    values = {"authorised_shares": shares, "authorised_amount": str(amount)}
    if year:
        p.update("capital_snapshot", year, values)
    else:
        carried = {}
        if last:                                                # the other figures as they stand, with the shares allotted since
            more = conn.execute("SELECT coalesce(sum(number_of_shares), 0)::bigint AS n FROM core.allotment WHERE share_class_id = %s AND allotment_date > %s AND allotment_date <= %s AND NOT is_archived",
                                (c["id"], last["as_of_date"], on)).fetchone()["n"]
            for k in ("issued", "subscribed", "paid_up"):
                if last[f"{k}_shares"] is not None:
                    carried[f"{k}_shares"] = last[f"{k}_shares"] + more
                if last[f"{k}_amount"] is not None:
                    carried[f"{k}_amount"] = str((last[f"{k}_amount"] + more * c["nominal_value"]).quantize(Decimal("0.01")))
            p.warnings.append(f"The capital summary for {fy} is started with the paid-up capital as on {fmt_date(on)}. Bring it up to 31 March when the year closes.")
        p.create("capital_snapshot", {"company_id": m["company_id"], "share_class_id": c["id"], "financial_year": fy, "snapshot_type": "closing", "as_of_date": v["effective"], **values, **carried})
    was = f"{before:,}" if before is not None else "not recorded"
    p.create("capital_event", {"company_id": m["company_id"], "financial_year": fy, "event_type": "decrease" if before is not None and shares < before else "increase", "event_date": v["effective"],
                               "details": f"Authorised capital, {c['label']} of ₹ {c['nominal_value']:f}: from {was} to {shares:,} shares"})
    p.show(f"Authorised shares, {c['label']}", before, shares)
    p.show("Authorised amount ₹", last["authorised_amount"] if last else None, amount)
    p.show("Capital summary", None if not year else f"{fy}, as on {fmt_date(year['as_of_date'])}", None if year else f"New for {fy}")


def dividend_fields(conn, m):
    general = m["type_code"] in GENERAL
    return [_f("financial_year", "For the financial year", required=True, default=_previous(fy_of(m["date"])) if general else fy_of(m["date"])), _f("dividend_type", "Dividend", "select", True, [(t["code"], t["label"]) for t in lookup(conn, "DIVIDEND_TYPE")],
               default="FINAL" if general else "INTERIM"), _f("rate_per_share", "Per share, ₹", "decimal", True), _f("amount", "Total amount, ₹", "decimal"),
            _f("record_date", "Record date", "date")]


def _previous(fy: str) -> str:
    y = int(fy[:4]) - 1
    return f"{y}-{(y + 1) % 100:02d}"


def dividend(conn, m, v, p: Plan):
    kind = next(t for t in lookup(conn, "DIVIDEND_TYPE") if t["code"] == v["dividend_type"])
    if v["dividend_type"] == "FINAL" and m["type_code"] != "AGM":
        p.problems.append("A final dividend is declared by the members at the AGM. Record it on that meeting.")
    if v["dividend_type"] == "INTERIM" and m["type_code"] in GENERAL:
        p.problems.append("An interim dividend is declared by the Board. Record it on that meeting.")
    old = conn.execute("SELECT * FROM core.yearly_disclosure WHERE company_id = %s AND financial_year = %s AND disclosure_type = 'dividend' AND dividend_type_id = %s AND NOT is_archived ORDER BY id",
                       (m["company_id"], v["financial_year"], kind["id"])).fetchall()
    if any(o["key_date"] == m["date"] for o in old) or (old and v["dividend_type"] == "FINAL"):
        p.problems.append(f"{kind['label']} dividend for {v['financial_year']} is already recorded.")
    elif old:
        p.warnings.append(f"{len(old)} other interim dividend(s) are recorded for {v['financial_year']}.")
    p.keys.add(f"dividend:{v['financial_year']}:{kind['code']}")
    p.create("yearly_disclosure", {"company_id": m["company_id"], "financial_year": v["financial_year"], "disclosure_type": "dividend", "dividend_type_id": kind["id"], "key_date": m["day"],
                                   "details": {k: v[k] for k in ("rate_per_share", "amount", "record_date") if v[k] is not None}})
    p.show(f"{kind['label']} dividend {v['financial_year']}", None, f"₹ {v['rate_per_share']} per share" + (f", ₹ {Decimal(v['amount']):,} in all" if v["amount"] else ""))
    p.show("Declared on", None, m["date"])


def borrowing_fields(conn, m):
    return [_f("financial_year", "Financial year", required=True, default=fy_of(m["date"])), _f("borrowing_type", "Kind", "select", True, [(b, b) for b in BORROWINGS]),
            _f("amount", "Amount borrowed, ₹", "decimal", True, help="Money actually borrowed. A limit that was only approved is not a borrowing.")]


def borrowing(conn, m, v, p: Plan):
    more = Decimal(v["amount"])
    old = conn.execute("SELECT * FROM core.loan_deposit WHERE company_id = %s AND financial_year = %s AND NOT is_archived AND lower(btrim(borrowing_type)) LIKE lower(%s) || '%%' ORDER BY id",
                       (m["company_id"], v["financial_year"], v["borrowing_type"].split(" (")[0])).fetchall()
    p.keys.add(f"loan:{v['financial_year']}:{v['borrowing_type']}")
    if len(old) > 1:
        p.problems.append(f"{v['borrowing_type']} for {v['financial_year']} is recorded {len(old)} times. Correct that in Master Data first.")
    elif old:
        o = old[0]
        added = (o["added_during_year"] or 0) + more
        values = {"added_during_year": str(added)}
        p.show(f"{v['borrowing_type']} {v['financial_year']}: borrowed in the year ₹", o["added_during_year"] or 0, added)
        if o["closing_principal"] is not None:
            values["closing_principal"] = str(o["closing_principal"] + more)
            p.show("Outstanding at the end ₹", o["closing_principal"], o["closing_principal"] + more)
        p.update("loan_deposit", o, values)
    else:
        p.create("loan_deposit", {"company_id": m["company_id"], "financial_year": v["financial_year"], "borrowing_type": v["borrowing_type"], "added_during_year": str(more)})
        p.show(f"{v['borrowing_type']} {v['financial_year']}: borrowed in the year ₹", None, more)
        p.warnings.append("A new line is started for the year. Its opening and closing balances are entered in Master Data.")


# ---- forms to be filed -------------------------------------------------------------------------------------
def filing_fields(conn, m):
    return [_f("form_name", "Form", required=True, help="For example MGT-14 or DIR-12."), _f("due_date", "Due on", "date", True), _f("description", "What for", "textarea"),
            _f("filing_date", "Filed on", "date", help="Leave blank if it is still to be filed."), _f("srn", "SRN")]


def filing(conn, m, v, p: Plan):
    form, due, filed = form_name(v["form_name"]), _day(v["due_date"]), _day(v["filing_date"])
    if filed and filed > m["today"]:
        p.problems.append("The filing date is in the future.")
    if v["srn"] and not filed:
        p.problems.append("Enter the filing date with the SRN.")
    if conn.execute("SELECT 1 FROM core.government_filing WHERE company_id = %s AND upper(btrim(form_name)) = %s AND due_date = %s AND lower(btrim(coalesce(description, ''))) = lower(%s) AND NOT is_archived",
                    (m["company_id"], form, due, v["description"] or "")).fetchone():
        p.problems.append(f"{form} due on {fmt_date(due)} is already recorded for this.")
    code = "NOT_FILED" if not filed else "FILED_ON_TIME" if filed <= due else "FILED_LATE"
    status = next(s for s in lookup(conn, "FILING_STATUS") if s["code"] == code)
    p.keys.add(f"filing:{form}:{due}:{_flat(v['description'])}")
    p.create("government_filing", {"company_id": m["company_id"], "form_name": form, "description": v["description"], "financial_year": fy_of(m["date"]), "due_date": v["due_date"],
                                   "filing_date": v["filing_date"], "srn": v["srn"], "status_id": status["id"]})
    p.show(form, None, f"Due {fmt_date(due)}; {status['label'].lower()}" + (f" on {fmt_date(filed)}" if filed else ""))


def form_filed(conn, m, v, p: Plan):
    """A form whose dates an activity keeps itself: entered when it falls due, completed when it is filed. One row however often it is looked at."""
    due, filed = _day(v["due_date"]), _day(v["filing_date"])
    rows = conn.execute("SELECT * FROM core.government_filing WHERE company_id = %s AND upper(btrim(form_name)) = %s AND due_date = %s AND NOT is_archived ORDER BY filing_date NULLS FIRST, id",
                        (m["company_id"], v["form_name"], due)).fetchall()
    if v.get("issue"):                                                              # a form entered for another issue of the same day is not this one's
        rows = [r for r in rows if v["issue"] in (r["description"] or "") or not re.search(r"\bPP-\d{4}-\d+", r["description"] or "")]
    p.keys.add(f"form:{v['form_name']}:{due}")
    if any(r["filing_date"] == filed for r in rows) or (rows and not filed):
        return
    status = {s["code"]: s for s in lookup(conn, "FILING_STATUS")}["NOT_FILED" if not filed else "FILED_ON_TIME" if filed <= due else "FILED_LATE"]
    after = f"Due {fmt_date(due)}; {status['label'].lower()}" + (f" on {fmt_date(filed)}" if filed else "")
    if rows:
        was = rows[0]
        p.show(v["form_name"], f"Due {fmt_date(due)}; " + (f"filed on {fmt_date(was['filing_date'])}" if was["filing_date"] else "not filed"), after)
        p.update("government_filing", was, {"filing_date": v["filing_date"], "status_id": status["id"]})
    else:
        p.show(v["form_name"], None, after)
        p.create("government_filing", {"company_id": m["company_id"], "form_name": v["form_name"], "description": v["description"], "financial_year": v["financial_year"], "due_date": v["due_date"],
                                       "filing_date": v["filing_date"], "status_id": status["id"]})


def write(conn, engine, ctx, p: Plan, made: dict | None = None) -> list[dict]:
    """Carry out a plan. `made` is shared by the plans of one posting: a named record is entered once."""
    made, out = {} if made is None else made, []
    for s in p.steps:
        values = {k: made[v[1:]] if isinstance(v, str) and v[:1] == "$" and v[1:] in made else v for k, v in s["values"].items()}
        if s["do"] == "create" and str(s["name"] or "").startswith("holder:") and s["name"] in made:
            continue
        if s["do"] == "create":
            row = engine.create(conn, s["table"], ctx, {k: v for k, v in values.items() if v is not None})
            made[s["name"]] = row["id"]
        else:
            row = engine.update(conn, s["table"], ctx, str(s["id"]), {**values, "updated_at": s["version"]})
        out.append({"table": s["table"], "id": row["id"], "done": "created" if s["do"] == "create" else "updated"})
    return out


KINDS: dict[str, Kind] = {
    "director_appointed": Kind("Director or KMP appointed", appointed_fields, appointed),
    "director_ceased": Kind("Director or KMP left", ceased_fields, ceased),
    "designation_changed": Kind("Designation changed", designation_fields, designation),
    "auditor_appointed": Kind("Auditor appointed", auditor_fields, auditor),
    "registered_office": Kind("Registered office changed", office_fields, office),
    "committee_formed": Kind("Committee constituted", committee_fields, committee),
    "committee_joined": Kind("Committee member added", joined_fields, joined),
    "committee_left": Kind("Committee member left", left_fields, left),
    "authorised_capital": Kind("Authorised capital changed", capital_fields, capital),
    "dividend": Kind("Dividend declared", dividend_fields, dividend),
    "borrowing": Kind("Money borrowed", borrowing_fields, borrowing),
    "filing": Kind("Form to be filed", filing_fields, filing),
    "form_filed": Kind("Form filed", lambda conn, m: [], form_filed),
}


# ---- what was entered --------------------------------------------------------------------------------------
def clean(fields: list[dict], given: dict) -> tuple[dict, dict]:
    """(values as plain text, errors by field). Only the fields of this kind are kept."""
    out, errors = {}, {name: "Unknown field" for name in given if name not in {f["name"] for f in fields}}
    for f in fields:
        name, kind, raw = f["name"], f["type"], given.get(f["name"])
        if kind == "check":
            out[name] = raw in (True, "true", "on", "1")
            continue
        if kind == "multi":
            allowed = {o[0] for o in f["options"]}
            out[name] = [str(x) for x in raw] if isinstance(raw, list) else []
            if any(x not in allowed for x in out[name]):
                errors[name] = "Choose from the list"
            continue
        s = "" if raw is None else str(raw).strip()
        out[name] = s or None
        if not s:
            if f["required"]:
                errors[name] = "Required"
            continue
        try:
            if kind == "date":
                out[name] = date.fromisoformat(s[:10]).isoformat()
            elif kind in ("int", "decimal"):
                n = Decimal(s.replace(",", ""))
                if not n.is_finite() or n <= 0 or n >= Decimal(10) ** 15 or (kind == "int" and n != int(n)):
                    raise ValueError
                out[name] = str(int(n)) if kind == "int" else f"{n:f}"
            elif kind == "select" and s not in {o[0] for o in f["options"]}:
                errors[name] = "Choose from the list"
        except (ValueError, InvalidOperation):
            errors[name] = "Use a valid date" if kind == "date" else "Use a number above zero" if kind == "decimal" else "Use a whole number above zero"
        if len(s) > (1000 if kind == "textarea" else 200):
            errors[name] = "Too long"
    if out.get("din") and not re.fullmatch(r"\d{8}", out["din"]):
        errors["din"] = "A DIN has 8 digits"
    if out.get("financial_year") and not (re.fullmatch(r"\d{4}-\d{2}", out["financial_year"]) and int(out["financial_year"][5:]) == (int(out["financial_year"][:4]) + 1) % 100):
        errors["financial_year"] = "Use a year like 2025-26"
    if out.get("term_years") and "term_years" not in errors and int(out["term_years"]) > 10:
        errors["term_years"] = "Use the number of years"
    return out, errors


# ---- what an agenda item points to -------------------------------------------------------------------------
PEOPLE = r"director|\bkmp\b|key managerial|company secretary|chief (executive|financial)|\bc[ef]o\b|\bmd\b|chairman|chairperson"


def suggest(item: dict, m: dict, additional: bool) -> list[dict]:
    """Kinds of change an agenda item points to, from its wording and its list of forms. Only a pointer: a person decides."""
    t, out = (item["text"] or "").lower(), []
    has = lambda pattern: re.search(pattern, t) is not None                                       # noqa: E731
    general = m["type_code"] in GENERAL
    if m["type_code"] == "COMMITTEE" and has(r"recommend"):
        return []                                                # a committee recommends to the Board; the Board decides
    if has(r"auditor") and has(r"\bappoint|\bre-?appoint|casual vacancy"):
        kind = next((c for w, c in (("internal", "INTERNAL"), ("cost", "COST"), ("secretarial", "SECRETARIAL"), ("first", "FIRST"), ("statutory", "STATUTORY")) if w in t), None)
        out.append({"kind": "auditor_appointed", "values": {"auditor_type": kind} if kind else {}})
    elif has(PEOPLE) and has(r"resign|cessation|remov|vacat"):
        out.append({"kind": "director_ceased", "values": {"reason": "Resigned"} if "resign" in t else {"reason": "Removed"} if "remov" in t else {}})
    elif has(r"regulari[sz]|re-?designat|change (in|of) (the )?designation"):
        out.append({"kind": "designation_changed", "values": {}})
    elif has(PEOPLE) and has(r"\bappoint") and not has(r"rotation|re-?appoint"):
        code = next((c for w, c in ((r"additional", "ADD_DIR"), (r"independent", "IND_DIR"), (r"nominee", "NOM_DIR"), (r"alternate", "ALT_DIR"), (r"managing", "MD"), (r"whole[- ]time", "WTD"),
                                    (r"company secretary", "CS"), (r"chief financial|\bcfo\b", "CFO"), (r"chief executive|\bceo\b", "CEO")) if has(w)), None)
        out.append({"kind": "designation_changed" if general and additional else "director_appointed", "values": {"designation": code} if code else {}})
    if has(r"registered office") and has(r"shift|chang|alter"):
        out.append({"kind": "registered_office", "values": {}})
    if has(r"committee") and has(r"re-?constitut"):
        out.append({"kind": "committee_joined", "values": {}})
    elif has(r"committee") and has(r"\bconstitut|formation"):
        name = re.search(r"\b(audit|nomination (and|&) remuneration|stakeholders?'?s? relationship|corporate social responsibility|csr|risk management) committee", t)
        out.append({"kind": "committee_formed", "values": {"name": name.group(0).title().replace(" And ", " and ").replace("Csr", "CSR")} if name else {}})
    if has(r"authori[sz]ed (share )?capital") and has(r"increas|alter|reclassif") and general:
        out.append({"kind": "authorised_capital", "values": {}})
    if has(r"dividend") and has(r"declar|interim|final") and not has(r"recommend|unpaid|unclaimed|policy") and (not general or m["type_code"] == "AGM") and (general or not has(r"final")):
        out.append({"kind": "dividend", "values": {}})
    if has(r"\bavail|\bborrow|term loan") and not has(r"\blimits?\b|power|180"):
        out.append({"kind": "borrowing", "values": {}})
    for raw in dict.fromkeys(form_name(x) for x in re.split(r"[,;\n]", item["forms"] or "")):
        if raw == "PAS-3" and not has(r"allot"):
            continue                                             # nothing is allotted yet: the form follows the allotment
        if raw and re.search(r"[A-Z]", raw) and len(raw) <= 40 and raw not in ("NA", "N/A", "NIL", "NONE"):
            days = 15 if raw == "PAS-3" and has(r"private placement") else FILING_DAYS.get(raw)
            out.append({"kind": "filing", "values": {"form_name": raw, "due_date": (m["date"] + timedelta(days=days)).isoformat() if days else None, "description": (item["text"] or "")[:900]}})
    return out
