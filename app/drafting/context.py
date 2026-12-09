"""One meeting's data for the generators and templates, read from the database into the client's shape
(see generators.py): company, registered office, directors in office on the meeting date with designation / DIN /
address, committees and members, every meeting of the company (for previous-meeting and first-of-year rules),
attendance, chair, agenda with its drafting text, and the circular resolutions to be noted.

Mapping decisions (docs/WORK_LOG.md):
  * mode: venue mode PHYSICAL -> Physical, VC -> VC, MIX -> Hybrid; no mode -> Physical.
  * leave of absence: a director whose attendance row says not attended is treated as on leave (the client records
    leave separately; our register records attendance only). With no attendance recorded, all are taken as present,
    as in the client.
  * invitees: the meeting's 'Invitees present' text, comma separated (role 'Invitee').
"""
from __future__ import annotations

import re
from datetime import date

from .agenda_rules import routine_kind
from .fmt import fmt_date_ordinal, iso, std_time
from .generators import Drafter
from .wording import load_settings

MODE = {"PHYSICAL": "Physical", "VC": "VC", "MIX": "Hybrid"}
CSR_RE = re.compile(r"\bcsr\b|corporate social", re.I)


def _directors(conn, company_id: int, on: date | None) -> list[dict]:
    rows = conn.execute(
        """SELECT ds.id, d.full_name, d.din, d.address,
                  (SELECT lv.label FROM core.directorship_role r JOIN core.lookup_value lv ON lv.id = r.designation_id
                    WHERE r.directorship_id = ds.id AND NOT r.is_archived
                      AND (%(d)s::date IS NULL OR r.start_date IS NULL OR r.start_date <= %(d)s)
                    ORDER BY (r.end_date IS NULL) DESC, r.start_date DESC NULLS LAST LIMIT 1) AS designation
           FROM core.directorship ds JOIN core.director d ON d.id = ds.director_id
           WHERE ds.company_id = %(cid)s AND NOT ds.is_archived
             AND (%(d)s::date IS NULL OR (ds.start_date <= %(d)s AND (ds.end_date IS NULL OR ds.end_date >= %(d)s)))
           ORDER BY ds.start_date, ds.id""", {"cid": company_id, "d": on}).fetchall()
    return [{"id": r["id"], "name": r["full_name"], "din": r["din"] or "", "designation": r["designation"] or "Director",
             "address": r["address"] or ""} for r in rows]


def _committees(conn, company_id: int, on: date | None) -> list[dict]:
    out = []
    for k in conn.execute("SELECT id, name FROM core.committee WHERE company_id = %s AND NOT is_archived ORDER BY id",
                          (company_id,)).fetchall():
        members = conn.execute(
            """SELECT directorship_id, is_chairperson FROM core.committee_member
               WHERE committee_id = %(k)s AND NOT is_archived
                 AND (%(d)s::date IS NULL OR (start_date <= %(d)s AND (end_date IS NULL OR end_date >= %(d)s)))
               ORDER BY is_chairperson DESC, id""", {"k": k["id"], "d": on}).fetchall()
        out.append({"id": k["id"], "name": k["name"], "memberIds": [r["directorship_id"] for r in members],
                    "chairId": next((r["directorship_id"] for r in members if r["is_chairperson"]), None)})
    return out


MEETINGS_SQL = """
SELECT m.id, m.company_id, m.committee_id, m.meeting_number, m.meeting_date, m.notice_date, m.start_time, m.end_time,
       m.venue, m.chairperson_directorship_id, m.shorter_notice, m.status, m.invitees_present, m.created_at,
       vm.code AS venue_code, lt.code AS type_code, k.name AS committee_name
FROM core.meeting m
JOIN core.lookup_value lt ON lt.id = m.meeting_type_id
LEFT JOIN core.lookup_value vm ON vm.id = m.venue_mode_id
LEFT JOIN core.committee k ON k.id = m.committee_id
WHERE m.company_id = %s AND NOT m.is_archived AND lt.code IN ('BOARD', 'COMMITTEE')
ORDER BY m.meeting_date, m.id"""


def _meeting_shape(r: dict) -> dict:
    return {"id": r["id"], "companyId": r["company_id"],
            "kind": "Committee" if r["type_code"] == "COMMITTEE" else None,
            "committeeId": r["committee_id"], "committeeName": r["committee_name"] or "",
            "number": r["meeting_number"] or "", "date": iso(r["meeting_date"]), "noticeDate": iso(r["notice_date"]),
            "startTime": std_time(r["start_time"]), "endTime": std_time(r["end_time"]),
            "mode": MODE.get(r["venue_code"] or "", "Physical"), "venue": r["venue"] or "",
            "chairmanId": r["chairperson_directorship_id"], "shorterNotice": bool(r["shorter_notice"]),
            "status": r["status"], "createdAt": r["created_at"].isoformat() if r["created_at"] else "",
            "invitees": [{"name": n.strip(), "role": "Invitee"} for n in (r["invitees_present"] or "").split(",") if n.strip()],
            "attendance": [], "agenda": []}


def agenda_items(conn, meeting_id: int) -> list[dict]:
    rows = conn.execute(
        """SELECT id, item_no, text, item_type, section_ref, notice_preamble, minutes_preamble, resolution_text,
                  resolution_tables, resolution_id
           FROM core.meeting_agenda_item WHERE meeting_id = %s AND NOT is_archived ORDER BY item_no, id""",
        (meeting_id,)).fetchall()
    return [{"id": r["id"], "title": r["text"], "type": r["item_type"] or "Routine", "section": r["section_ref"] or "",
             "preamble": "", "noticePreamble": r["notice_preamble"] or "", "minutesPreamble": r["minutes_preamble"] or "",
             "resolution": r["resolution_text"] or "", "resolutionTables": list(r["resolution_tables"] or []),
             "resolution_id": r["resolution_id"]} for r in rows]


def circulars_for(conn, company_id: int, meeting: dict, prev_date: str | None) -> list[dict]:
    """Circular resolutions to note at this meeting: those already marked as noted here, else those passed since the
    previous Board meeting up to this one that no meeting has noted yet."""
    rows = conn.execute(
        """SELECT cr.id, cr.reference, cr.circulated_on, cr.passed_on, cr.subject, cr.text,
                  EXISTS (SELECT 1 FROM core.circular_resolution_response x WHERE x.resolution_id = cr.id
                          AND NOT x.is_archived AND x.response = 'dissented') AS dissent
           FROM core.circular_resolution cr
           WHERE cr.company_id = %(cid)s AND NOT cr.is_archived
             AND (cr.noted_in_meeting_id = %(mid)s
                  OR (cr.noted_in_meeting_id IS NULL AND coalesce(cr.passed_on, cr.circulated_on) <= %(d)s
                      AND (%(prev)s::date IS NULL OR coalesce(cr.passed_on, cr.circulated_on) > %(prev)s::date)))
           ORDER BY coalesce(cr.passed_on, cr.circulated_on), cr.id""",
        {"cid": company_id, "mid": meeting["id"], "d": meeting["date"], "prev": prev_date or None}).fetchall()
    return [{"id": r["id"], "ref": r["reference"] or "", "date": fmt_date_ordinal(r["passed_on"] or r["circulated_on"]),
             "subject": r["subject"] or "", "resolution": r["text"] or "", "passing": "majority" if r["dissent"] else "unanimous"}
            for r in rows]


class MeetingContext:
    """Everything needed to draft the documents of one meeting."""

    def __init__(self, company: dict, meetings: list[dict], meeting: dict, settings: dict, drafter: Drafter):
        self.company, self.meetings, self.meeting, self.settings, self.drafter = company, meetings, meeting, settings, drafter

    @property
    def is_committee(self) -> bool:
        return self.drafter.is_cmt(self.meeting)


def company_shape(conn, company_id: int, on: date | None) -> dict:
    c = conn.execute("SELECT id, name, cin, registered_address, email FROM core.company WHERE id = %s",
                     (company_id,)).fetchone()
    if c is None:
        return {}
    committees = _committees(conn, company_id, on)
    return {"id": c["id"], "name": c["name"], "cin": c["cin"], "regdOffice": c["registered_address"] or "",
            "email": c["email"] or "", "directors": _directors(conn, company_id, on), "committees": committees,
            "csrApplicable": any(CSR_RE.search(k["name"] or "") for k in committees)}


def load(conn, meeting_id: int, *, agenda_override: list[dict] | None = None) -> MeetingContext | None:
    """The meeting (RLS-scoped: None when the user may not see it) and its company, in the client's shape."""
    head = conn.execute("SELECT company_id, meeting_date FROM core.meeting WHERE id = %s AND NOT is_archived",
                        (meeting_id,)).fetchone()
    if head is None:
        return None
    on = head["meeting_date"]
    company = company_shape(conn, head["company_id"], on)
    meetings = [_meeting_shape(r) for r in conn.execute(MEETINGS_SQL, (head["company_id"],)).fetchall()]
    m = next((x for x in meetings if x["id"] == meeting_id), None)
    if m is None:                                    # an AGM/EGM: not drafted here
        return None
    m["agenda"] = agenda_override if agenda_override is not None else agenda_items(conn, meeting_id)
    att = conn.execute(
        """SELECT directorship_id, attended FROM core.meeting_attendance
           WHERE meeting_id = %s AND attendee_type = 'director' AND NOT is_archived ORDER BY id""", (meeting_id,)).fetchall()
    m["attendance"] = [{"directorId": a["directorship_id"], "present": bool(a["attended"]), "leave": not a["attended"]}
                       for a in att]
    settings = load_settings(conn)
    drafter = Drafter(company, meetings, {"place": settings["signing_place"], "wording": settings["wording"]})
    prev = drafter.bm_dates(m)["prev"]
    for a in m["agenda"]:
        if routine_kind(a["title"]) == "circular" and not drafter.is_cmt(m):
            a["circularResolutions"] = circulars_for(conn, head["company_id"], m, (prev or {}).get("date"))
    return MeetingContext(company, meetings, m, settings, drafter)
