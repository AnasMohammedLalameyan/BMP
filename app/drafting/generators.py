"""The firm's meeting documents, ported line for line from app.js sections 9 (document generators) and 9-A
(committee meetings). Each generator returns the same small HTML the client builds; html_docx.py turns it into Word.

Data is in the client's shape, so the port can be checked against the client's own output
(tests/drafting/test_golden.py):
  company  {id, name, cin, regdOffice, email, csrApplicable, directors: [{id, name, din, designation, address}],
            committees: [{id, name, memberIds, chairId, quorumNum}]}
  meeting  {id, companyId, kind ('Committee' or absent), committeeId, committeeName, number, date, noticeDate,
            startTime, endTime ('11:00 A.M.'), mode ('Physical' | 'VC' | 'Hybrid'), venue, chairmanId, signatoryId,
            signatoryName, shorterNotice, status, attendance: [{directorId, present, leave}], invitees: [{name, role}],
            agenda: [{id, title, type, section, preamble, noticePreamble, minutesPreamble, resolution,
                      resolutionTables, circularResolutions: [{ref, date, subject, resolution, passing}]}]}
COMMITTEE WORDING IS A PLACEHOLDER in the client's app (its own comment, section 9-A); it is ported as it is.
"""
from __future__ import annotations

import re

from .agenda_rules import is_first_bm_of_fy, routine_kind
from .fmt import (BLANK, add_days, day_name, days_between, esc, first_name, fmt_date_long, fmt_date_ordinal, fmt_time,
                  format_if_monocase, is_board_director, names_match, ordinal, person_name)
from .wording import Wording

BLANK_P = "<p>&nbsp;</p>"
CTC_IND = "margin-left:36px;margin-right:34px;"
DEFAULT_RES = "“RESOLVED THAT ____________________________________.”"


def v(x, blank=None):
    return (blank or BLANK) if x is None or x == "" else x


def res_tables_html(a) -> str:
    return "".join(f'<div class="res-table">{t}</div>' for t in (a or {}).get("resolutionTables") or [])


def preamble_paras(text, indent=None) -> str:
    lines = [s.strip() for s in re.split(r"\n+", str(text or "")) if s.strip()]
    if not lines:
        return ""
    ind = f"margin-left:{indent}px;" if indent else ""
    return BLANK_P.join(f'<p style="{ind}text-align:justify">{esc(ln)}</p>' for ln in lines)


_LEAD = re.compile(r"\s+(FURTHER\s+RESOLVED\s+THAT|RESOLVED\s+FURTHER\s+THAT|RESOLVED\s+THAT)\b", re.I)
_MARKER = re.compile(r"^\s*(?:\([a-z0-9ivx]+\)|[a-z0-9]+[.)]|•|-)\s+", re.I)


def ctc_paras(text, indent_style) -> str:
    raw = _LEAD.sub(lambda m: "\n" + m[1], str(text or ""))
    lines = [x.strip() for x in re.split(r"\n+", raw) if x.strip()]
    if not lines:
        return "<p></p>"
    out = []
    for ln in lines:
        sub = "margin-left:24px;text-indent:-24px;" if _MARKER.match(ln) else ""
        out.append(f'<p style="{indent_style}{sub}text-align:justify"><b>{esc(ln)}</b></p>')
    return BLANK_P.join(out)


_KW = re.compile(r"^(\s*(?:&quot;|&#39;|[\"'“”]|\s)*)(RESOLVED(?:\s+FURTHER)?\s+THAT|RESOLVED)\b", re.I)


def resolution_paras(text, italic=False, indent=None) -> str:
    raw = _LEAD.sub(lambda m: "\n" + m[1], str(text or ""))
    lines = [s.strip() for s in re.split(r"\n+", raw) if s.strip()]
    if not lines:
        return "<p></p>"
    base = indent or 0
    out = []
    for ln in lines:
        is_clause = bool(re.match(r"^[\"'“]?\s*resolved\b", ln, re.I))
        is_marker = bool(_MARKER.match(ln))
        if is_clause:
            style = f"margin-left:{base}px;text-align:justify" if base else "text-align:justify"
        elif is_marker:
            style = f"margin-left:{base + 48}px;text-indent:-24px;text-align:justify"
        else:
            style = f"margin-left:{base + 24}px;text-align:justify"
        html = _KW.sub(lambda m: f"{m[1]}<b>{m[2]}</b>", esc(ln), count=1)
        out.append(f'<p style="{style}">{html}</p>')
    return BLANK_P.join(out)


def _venue_cmp(s) -> str:
    s = re.sub(r"\s+", " ", str(s or "").lower())
    s = re.sub(r"^at\s+", "", s)
    return re.sub(r"[.,\s]+$", "", s).strip()


def venue_list(regd: str, known: list[str]) -> list[str]:
    """A client's saved venues, cleaned: de-duplicated and with fragments of a longer address removed (venueList)."""
    allv = [re.sub(r"\s+", " ", str(x or "")).strip() for x in known or []]
    allv = [x for x in allv if x and x != "Registered Office of the Company" and _venue_cmp(x) != _venue_cmp(regd)]
    pool = allv + ([regd] if regd else [])
    out: list[str] = []
    for x in allv:
        vc = _venue_cmp(x)
        if not vc:
            continue
        if any(o != x and len(_venue_cmp(o)) > len(vc) and vc in _venue_cmp(o) for o in pool):
            continue
        if any(_venue_cmp(o) == vc for o in out):
            continue
        out.append(x)
    return out


def venue_worth_saving(regd: str, known: list[str], venue: str) -> str | None:
    """saveKnownVenue: the cleaned venue to remember, or None when it is the registered office / a fragment / known."""
    x = re.sub(r"\s+", " ", str(venue or "")).strip()
    if not x or x == "Registered Office of the Company" or _venue_cmp(x) == _venue_cmp(regd or ""):
        return None
    vc, rc = _venue_cmp(x), _venue_cmp(regd or "")
    if len(rc) > len(vc) and vc in rc:
        return None
    if any(_venue_cmp(k) == vc for k in known or []):
        return None
    return x


class Drafter:
    """Generators for one company. `meetings` holds every meeting of the company (board and committee), so the
    previous-meeting and first-meeting-of-the-year rules see the same peers as in the client."""

    def __init__(self, company: dict, meetings: list[dict], settings: dict | None = None):
        self.c = company
        self.meetings = meetings
        self.settings = settings or {}
        self.wording = Wording((self.settings or {}).get("wording") or {})
        self.place = (self.settings or {}).get("place") or ""

    # ---------------------------------------------------------------- repository helpers (section 5)
    @staticmethod
    def is_cmt(m) -> bool:
        return bool(m and m.get("kind") == "Committee")

    def company_meetings(self) -> list[dict]:
        return sorted([m for m in self.meetings if not self.is_cmt(m)], key=lambda x: x.get("date") or "")

    def committee_meetings(self, cmt_id=None) -> list[dict]:
        return sorted([m for m in self.meetings if self.is_cmt(m) and (not cmt_id or m.get("committeeId") == cmt_id)],
                      key=lambda x: x.get("date") or "")

    def director(self, did):
        return next((d for d in self.c.get("directors") or [] if d.get("id") == did), None) if did is not None else None

    def director_name(self, did) -> str:
        d = self.director(did)
        return d["name"] if d else "—"

    def director_by_name(self, name):
        if not name:
            return None
        dirs = self.c.get("directors") or []
        return (next((d for d in dirs if (d.get("name") or "").lower() == name.lower()), None)
                or next((d for d in dirs if names_match(d.get("name"), name)), None))

    def committee_of(self, m):
        return next((k for k in self.c.get("committees") or [] if k.get("id") == m.get("committeeId")), None) if m else None

    def cmt_name(self, m) -> str:
        return (m or {}).get("committeeName") or (self.committee_of(m) or {}).get("name") or "Committee"

    def cmt_members(self, m) -> list[dict]:
        k = self.committee_of(m)
        members = [d for d in (self.director(i) for i in ((k or {}).get("memberIds") or [])) if d]
        return members or [d for d in self.c.get("directors") or [] if is_board_director(d)]

    def quorum(self) -> int:
        n = len([d for d in self.c.get("directors") or [] if is_board_director(d)])
        return max(2, -(-n // 3))

    def cmt_quorum(self, m) -> int:
        k = self.committee_of(m)
        n = len(self.cmt_members(m))
        try:
            q = int((k or {}).get("quorumNum") or 0)
        except (TypeError, ValueError):
            q = 0
        return min(q, max(n, 1)) if q > 0 else max(n, 1)

    def present_count(self, m) -> int:
        out = 0
        for a in m.get("attendance") or []:
            if not a.get("present") or a.get("leave"):
                continue
            d = self.director(a.get("directorId"))
            if d is None or is_board_director(d):
                out += 1
        return out

    def bm_dates(self, m) -> dict:
        is_cmt = self.is_cmt(m)
        meetings = self.committee_meetings(m.get("committeeId")) if is_cmt else self.company_meetings()
        idx = next((i for i, x in enumerate(meetings) if x.get("id") == m.get("id")), -1)
        prev = meetings[idx - 1] if idx > 0 else None
        earlier = [x for x in meetings if x.get("id") != m.get("id") and x.get("date") and (not m.get("date") or x["date"] < m["date"])]
        if earlier:
            prev = earlier[-1]
        d = m.get("date")
        return {"prev": prev,
                "noticeDue": add_days(d, -7) if d else "",
                "draftMinutesCirc": add_days(d, 15) if d else "",
                "minutesEntry": add_days(d, 30) if d else "",
                "nextDue": add_days(d, 110) if (not is_cmt and d) else "",
                "gapFromPrev": days_between(prev.get("date"), d) if (not is_cmt and prev) else None}

    def is_first_bm(self, m) -> bool:
        return is_first_bm_of_fy(m, self.company_meetings())

    def ordinal_meeting(self, m) -> str:
        lst = self.company_meetings()
        idx = next((i for i, x in enumerate(lst) if x.get("id") == m.get("id")), -1)
        return ordinal(idx + 1) if idx >= 0 else (m.get("number") or BLANK)

    # ---------------------------------------------------------------- house-style helpers (section 9)
    def regd_of(self, m) -> str:
        return self.c.get("regdOffice") or m.get("venue") or BLANK

    def present_director_list(self, m) -> list[dict]:
        att = m.get("attendance") or []
        ids = [a.get("directorId") for a in att if a.get("present") and not a.get("leave")]
        if not att or not ids:
            return list(self.c.get("directors") or [])
        return [d for d in self.c.get("directors") or [] if d.get("id") in ids]

    def meeting_chair(self, m) -> dict:
        pres = self.present_director_list(m)
        chosen = self.director(m.get("chairmanId"))
        if chosen and (not pres or any(d.get("id") == chosen.get("id") for d in pres)):
            return chosen
        return pres[0] if pres else {}

    def mode_venue_clause(self, m) -> str:
        regd = self.regd_of(m)
        if m.get("mode") == "Physical":
            return f"at {esc(m.get('venue') or regd)}"
        vc = "Video Conferencing (hybrid mode)" if m.get("mode") == "Hybrid" else "Video Conferencing"
        return f"via {vc} at the deemed venue being the Registered Office of the Company situated at {esc(regd)}"

    def routine_preamble(self, title, mode, m) -> str:
        k = routine_kind(title)
        if not k:
            return ""
        ov = self.wording.override(f"{mode}.{k}")
        if ov:
            return ov
        chair = self.meeting_chair(m)
        prev = self.bm_dates(m)["prev"]
        if mode == "notice":
            prev_txt = (f"previous Board Meeting held on {fmt_date_long(prev['date'])}" if prev and prev.get("date")
                        else "previous Board Meeting")
            quorum_lead = ("The Chairperson shall confirm the presence of the Directors at the meeting." if m.get("mode") == "Physical"
                           else "The Chairperson shall confirm the participation of the Directors through Video Conferencing Mode.")
            return {
                "chair": "The members of the Board attending the meeting can amongst themselves appoint a chairperson to conduct the proceedings of the meeting.",
                "quorum": f"{quorum_lead} The Chairperson shall ascertain the quorum throughout the meeting. The quorum for a Meeting of the Board of Directors of a Company shall be one third of its total strength or two directors, whichever is higher. No business shall be transacted at any Board Meeting unless there is a valid quorum both at the time when the meeting is called to order and throughout the Meeting.",
                "leave": "The Members of the Board may consider granting leave of absence if any of the directors are not able to attend the meeting.",
                "minutes": f"The Board of Directors of the Company will be requested to take note of the Minutes of the {prev_txt}.",
                "cmtminutes": "The Board of Directors of the Company will be requested to take note of the Minutes of the previous meeting(s) of the Committee(s) of the Board.",
                "circular": "The Directors had approved the following resolutions by way of circulation since the previous Board meeting. The Board be hereby informed that as per section 175(2) of the Companies Act, 2013, resolutions passed by circulation shall be noted at a subsequent meeting of the Board and therefore the copy of the resolutions passed by circulation since the last board meeting will be placed before the Board. The Board members be requested to take such circular resolutions on record:",
                "disclosure": "Disclosures by the Directors under Section 184(1) of the Act notifying their interest in other entities, associations, or individuals whether directly or through their relatives (in Form MBP-1), and declarations by the Directors under Section 164 (1) and (2) of the Act (in Form DIR-8) have been received by the Company. The copies of these disclosures and declarations will be tabled before the Board.",
                "anyother": "The Board may discuss any other matter with the permission of the Chair and the majority of the Directors present in the meeting.",
            }.get(k, "")
        if k == "chair":
            nm = person_name(chair.get("name")) or BLANK
            if m.get("mode") == "Physical":
                return f"With the unanimous consent of the Directors present at the meeting, {nm} was appointed as the Chairperson of the meeting and took the Chair."
            return (f"With the unanimous consent of the Directors present at the meeting, {nm} was appointed as the Chairperson for the meeting. {first_name(nm)} took the Chair and confirmed that the participants could see and hear each other clearly, that the agenda and all relevant material for the meeting were available, and that no unauthorised or uninvited person had access to the proceedings.\n\n"
                    "In accordance with Rule 3 of the Companies (Meetings of Board and its Powers) Rules, 2014, a roll call of all the Directors and invitees participating through video conferencing was conducted. All the participants announced their names and confirmed that no other person had access to the proceedings of the meeting, that they had received the agenda and all relevant material, and that they could clearly see and hear the other participants.\n\n"
                    "The Board was further informed that all compliances with respect to the holding of the meeting, as required under the Companies Act, 2013 read with the rules made thereunder, had been duly complied with.")
        if k == "quorum":
            return "The quorum was assessed at the commencement of the Board Meeting of the Company. It was declared that a valid quorum was present in the meeting and the proceedings were accordingly commenced."
        if k == "leave":
            lv = [person_name(self.director_name(a.get("directorId"))) for a in m.get("attendance") or [] if a.get("leave")]
            return (f"Leave of absence was granted to {', '.join(lv)} for not attending the Board Meeting, with the permission of the Board." if lv
                    else "All the members of the Board being present in the meeting, there was no requirement to grant leave of absence.")
        if k == "minutes":
            held = f" held on {fmt_date_long(prev['date'])}" if prev and prev.get("date") else ""
            return f"The Minutes of the previous Board Meeting{held} were tabled before the Board for its review. The Board reviewed and confirmed the contents of the Minutes of the Meeting."
        if k == "cmtminutes":
            return "The Minutes of the previous meeting(s) of the Committee(s) of the Board were tabled before the Board and were noted and confirmed."
        if k == "circular":
            return "The Board took note of the Circular Resolutions passed by the Board of Directors of the Company by way of circulation since the previous Board Meeting."
        if k == "disclosure":
            return "The disclosures of interest in Form MBP-1 and the declarations in Form DIR-8 received from the Directors under Sections 184 and 164 of the Companies Act, 2013 were tabled before the Board and were noted."
        if k == "anyother":
            return "There being no other matter, the Meeting concluded with a vote of thanks to the Chair."
        return ""

    def disclosure_resolution(self) -> str:
        return self.wording("disclosureResolution")

    @staticmethod
    def _cr_head(cr, upper_subject=True) -> str:
        parts = ["CIRCULAR RESOLUTION"]
        if cr.get("ref"):
            parts.append(f"– {cr['ref']}")
        if cr.get("date"):
            parts.append(f"DATED ({str(cr['date']).upper()})")
        if cr.get("subject"):
            parts.append(f"– {str(cr['subject']).upper()}")
        return " ".join(parts)

    def _cr_blocks(self, crs) -> str:
        out = []
        for cr in crs:
            manner = "by majority" if cr.get("passing") == "majority" else "unanimously"
            on = f" on {esc(cr['date'])}" if cr.get("date") else ""
            out.append(f"<p><b>{esc(self._cr_head(cr))}:</b></p><p>The following resolution was passed by circulation {manner}{on}:</p>"
                       f"{resolution_paras(cr.get('resolution'), True)}")
        return "<br>".join(out)

    # ---------------------------------------------------------------- Board documents
    def agenda_notes_table(self, m) -> str:
        rows = []
        for i, a in enumerate(m.get("agenda") or []):
            num = f"{i + 1:02d}"
            rk = routine_kind(a.get("title"))
            pre = (a.get("noticePreamble") or a.get("preamble") or self.routine_preamble(a.get("title"), "notice", m)
                   or "The Board may consider and take note of the same.")
            res_block = ""
            if not rk and (a.get("resolution") or a.get("resolutionTables")):
                res_block = (f"<p>The Board may, if thought fit, pass the following resolution with or without modification:</p>"
                             f"{resolution_paras(a.get('resolution'), True)}{res_tables_html(a)}")
            elif rk == "disclosure" and self.is_first_bm(m):
                res_block = (f"<p>The Board may take note of the disclosures by the Directors and pass the following resolution with or without modification:</p>"
                             f"{resolution_paras(self.disclosure_resolution(), True)}")
            elif rk == "circular" and a.get("circularResolutions"):
                res_block = self._cr_blocks(a["circularResolutions"])
            rows.append(f'<tr><td style="vertical-align:top;white-space:nowrap"><b>Agenda Point {num}</b></td>'
                        f'<td><p style="margin:0"><b>{esc((a.get("title") or BLANK).upper())}:</b></p>{BLANK_P}'
                        f"{preamble_paras(pre)}{res_block}</td></tr>")
        body = "".join(rows) or f"<tr><td>—</td><td>{BLANK}</td></tr>"
        return f"<table><thead><tr><th>Agenda Number</th><th>Agenda Points</th></tr></thead><tbody>{body}</tbody></table>"

    def notice_signatory(self, m) -> str:
        nm = (m.get("signatoryName") or "").strip()
        d = self.director_by_name(nm) if nm else None
        if not nm:
            d = (self.director(m.get("signatoryId")) or self.director(m.get("chairmanId"))
                 or ((self.c.get("directors") or [{}])[0] if self.c.get("directors") else {}))
        name = (d["name"] if d else nm) if nm else ((d or {}).get("name") or BLANK)
        desig = (d or {}).get("designation") or "Director"
        din = (d or {}).get("din") or "________"
        addr = (d or {}).get("address")
        return (f"<p>For <b>{esc((self.c.get('name') or '').upper())}</b></p><br><br>"
                f"<p>{esc(name)}<br>{esc(desig)} (DIN: {esc(din)})<br>Address: {esc(addr) if addr else '____________'}</p>")

    def business_list(self, m) -> str:
        return "".join(f"<li>{esc(a.get('title') or BLANK)}</li>" for a in m.get("agenda") or []) or f"<li>{BLANK}</li>"

    def notice_body(self, m) -> str:
        """genNotice without the Detailed Notes (the part before the 'Detailed Notes to Agenda' break)."""
        co_name = format_if_monocase(self.c.get("name") or "")
        lead = "SHORTER NOTICE" if m.get("shorterNotice") else "NOTICE"
        head = f"Notice: Convening the {m.get('number') or BLANK} Board Meeting"
        mail = esc(self.c.get("email") or "____________")
        return (f"<p>Date: {esc(fmt_date_long(m.get('noticeDate') or m.get('date')))}</p><br>"
                f"<p>To,<br>The Board of Directors,<br><b>{esc((self.c.get('name') or '').upper())}</b><br>{esc(self.regd_of(m))}</p><br>"
                f'<p class="doc-center"><b>{esc(head)}</b></p><br>'
                f"<p>{lead} is hereby given that the {esc(m.get('number') or BLANK)} Meeting of the Board of Directors of {esc(co_name)} is to be held on "
                f"<b>{esc(day_name(m.get('date')))}, {esc(fmt_date_long(m.get('date')))}</b> at <b>{esc(fmt_time(m.get('startTime')))} (IST)</b> "
                f"{self.mode_venue_clause(m)}, to transact the following business:</p>"
                f"<ol>{self.business_list(m)}</ol>"
                f"<p>Requesting you all to make it convenient to attend the meeting. Video conference facility is available for the Directors to attend the Board meeting. The Director interested to participate through video conferencing shall communicate their intention to the following mail ID: {mail}. In case of your inability to attend the meeting, please do inform by emailing us at {mail} to enable the Board to grant you leave of absence.</p>"
                f"{self.notice_signatory(m)}")

    def gen_notice(self, m) -> str:
        if self.is_cmt(m):
            return self.gen_cmt_notice(m)
        return (f"{self.notice_body(m)}<hr>"
                f'<p class="doc-center"><b>DETAILED NOTES TO AGENDA</b></p>{self.agenda_notes_table(m)}')

    def gen_agenda(self, m) -> str:
        if self.is_cmt(m):
            return self.gen_cmt_agenda(m)
        return (f'<p class="doc-center"><b>DETAILED NOTES TO AGENDA</b></p>'
                f'<p class="doc-center">{esc(m.get("number") or "")} Meeting of the Board of Directors of <b>{esc(self.c.get("name"))}</b><br>'
                f"to be held on {esc(day_name(m.get('date')))}, {esc(fmt_date_long(m.get('date')))} at {esc(fmt_time(m.get('startTime')))} (IST)</p><hr>"
                f"{self.agenda_notes_table(m)}")

    def attendance_table(self, m) -> str:
        sig = "Attended via video conferencing" if m.get("mode") != "Physical" else ""
        dirs = [d for d in self.c.get("directors") or [] if is_board_director(d)]
        rows = "".join(f'<tr><td>{i + 1}</td><td>{esc(d.get("name"))}</td><td style="height:34px">{sig}</td></tr>'
                       for i, d in enumerate(dirs)) or f"<tr><td>1</td><td>{BLANK}</td><td>{sig}</td></tr>"
        return f"<table><thead><tr><th>Sl. No.</th><th>Name of the Director</th><th>Signature</th></tr></thead><tbody>{rows}</tbody></table>"

    def gen_attendance(self, m) -> str:
        if self.is_cmt(m):
            return self.gen_cmt_attendance(m)
        venue = (m.get("venue") or self.regd_of(m)) if m.get("mode") == "Physical" else self.regd_of(m)
        return (f'<p class="doc-center"><b>{esc((self.c.get("name") or "").upper())}</b></p>'
                f'<p class="doc-center">CIN: {esc(self.c.get("cin") or "________")}</p><br>'
                f'<p class="doc-center"><b>ATTENDANCE SHEET</b></p><br>'
                f'<p class="doc-center"><b>{esc(m.get("number") or BLANK)} MEETING OF BOARD OF DIRECTORS</b></p><br>'
                f"<p><b>Venue :</b> {esc(venue)}</p>"
                f"<p><b>Date :</b> {esc(fmt_date_long(m.get('date')))}</p>"
                f"<p><b>Time :</b> {esc(fmt_time(m.get('startTime')))}</p><br>"
                f"{self.attendance_table(m)}<br><br>"
                f"<p>Place: {esc(self.place)}</p>"
                f"<p>Date: {esc(fmt_date_long(m.get('date')))}</p><br><br>"
                f'<p style="text-align:left"><b>Authenticated by Chairperson</b></p>')

    def minutes_body(self, m) -> str:
        present = [a for a in m.get("attendance") or [] if a.get("present") and not a.get("leave")]
        present_list = [d for d in (self.director(a.get("directorId")) for a in present) if d] if present else list(self.c.get("directors") or [])
        mode_text = "In person" if m.get("mode") == "Physical" else "Video-conference"

        def row(name, desig):
            return f"<tr><td>{esc(name or BLANK)}</td><td>{esc(desig or 'Director')}</td><td>{mode_text}</td><td>____________</td></tr>"
        dirs_present = [d for d in present_list if is_board_director(d)]
        kmps_present = [d for d in present_list if not is_board_director(d)]
        dir_table = "".join(row(d.get("name"), d.get("designation")) for d in (dirs_present or [{}]))
        inv = [x for x in m.get("invitees") or [] if x.get("name")]
        inv_table = "".join(row(d.get("name"), d.get("designation")) for d in kmps_present) + "".join(row(x["name"], x.get("role") or "Invitee") for x in inv)
        has_att = bool(kmps_present or inv)

        def tbl(rows):
            return f"<table><thead><tr><th>Name</th><th>Designation</th><th>Mode of Presence</th><th>Location</th></tr></thead><tbody>{rows}</tbody></table>"
        hn = [0]

        def H(t):
            hn[0] += 1
            return f'<p style="margin:0;text-align:left"><b>{hn[0]}.&nbsp;&nbsp;<u>{esc(t)}:</u></b></p>'

        def section(heading, text):
            return f"{H(heading)}{BLANK_P}{preamble_paras(text)}{BLANK_P}"
        opening = (section("APPOINTMENT OF THE CHAIRPERSON OF THE MEETING", self.routine_preamble("To appoint the Chairperson of the meeting", "minutes", m))
                   + section("QUORUM", self.routine_preamble("To ascertain quorum of the meeting", "minutes", m))
                   + section("LEAVE OF ABSENCE", self.routine_preamble("To grant leave of absence", "minutes", m)))
        skip = {"chair", "leave", "quorum", "anyother"}
        body = []
        first = self.is_first_bm(m)
        for a in m.get("agenda") or []:
            rk = routine_kind(a.get("title"))
            if rk in skip:
                continue
            will_resolve = not rk and (bool(a.get("resolution")) or a.get("type") in ("Special", "Pre-AGM"))
            disc_res = rk == "disclosure" and first
            crs = (a.get("circularResolutions") or []) if rk == "circular" else []
            circular_pre = (a.get("preamble") or "The Directors had approved the following resolutions by way of circulation since the previous Board Meeting. The Board members were requested to take such circular resolutions on record. The Directors considered and took note of the below resolutions:") if crs else None
            if rk == "circular" and circular_pre:
                pre = circular_pre
            elif rk:
                pre = (a.get("minutesPreamble") or a.get("preamble") or self.routine_preamble(a.get("title"), "minutes", m)
                       or "The matter was noted by the Board.")
            else:
                pre = a.get("minutesPreamble") or a.get("preamble") or "The matter was placed before the Board and discussed."
            res_text = (a.get("resolution") or DEFAULT_RES) if will_resolve else (self.disclosure_resolution() if disc_res else "")
            lead_in = ("The Board took note of the disclosures received from the Directors and passed the following resolution unanimously:"
                       if disc_res else self.wording("minutes.leadIn"))
            title_u = (a.get("title") or BLANK).upper()
            if rk == "circular" and crs:
                body.append(f"{H(title_u)}{BLANK_P}{preamble_paras(pre)}{BLANK_P}{self._cr_blocks(crs)}{BLANK_P}")
                continue
            res_html = f"{BLANK_P}<p>{lead_in}</p>{BLANK_P}{resolution_paras(res_text, False)}" if res_text else ""
            body.append(f"{H(title_u)}{BLANK_P}{preamble_paras(pre)}{res_html}{res_tables_html(a)}{BLANK_P}")
        return (f"<p><b><u>DIRECTORS PRESENT:</u></b></p>{tbl(dir_table)}"
                + (f'<p style="margin-top:10px"><b><u>IN ATTENDANCE:</u></b></p>{tbl(inv_table)}' if has_att else "")
                + f"<br>{opening}{''.join(body)}{H('VOTE OF THANKS')}{BLANK_P}"
                f'<p style="text-align:justify">{esc(self.wording("minutes.voteOfThanks"))}</p>')

    def minutes_venue(self, m) -> str:
        regd = self.regd_of(m)
        is_regd = not m.get("venue") or re.search(r"regd|regist", m.get("venue") or "", re.I)
        if m.get("mode") == "Physical":
            return (f"AT THE REGISTERED OFFICE OF THE COMPANY SITUATED AT {esc(regd.upper())}" if is_regd
                    else f"AT {esc((m.get('venue') or '').upper())}")
        return f"THROUGH VIDEO CONFERENCE, DEEMED TO BE HELD AT THE REGISTERED OFFICE OF THE COMPANY SITUATED AT {esc(regd.upper())}"

    def gen_minutes(self, m) -> str:
        if self.is_cmt(m):
            return self.gen_cmt_minutes(m)
        start_u, end_u = (m.get("startTime") or "____").upper(), (m.get("endTime") or "____").upper()
        date_line = f"{day_name(m.get('date'))}, {fmt_date_ordinal(m.get('date'))}"
        head = (f"MINUTES OF THE {esc(m.get('number') or BLANK).upper()} MEETING OF THE BOARD OF DIRECTORS OF "
                f"{esc((self.c.get('name') or '').upper())} (&ldquo;COMPANY&rdquo;) HELD ON {esc(date_line).upper()} {self.minutes_venue(m)}.")
        return (f"<p><b>{head}</b></p><br>"
                f"<p><b>CALLED AT: {start_u} (IST)</b></p><p><b>COMMENCED AT {start_u} (IST)</b></p><p><b>CONCLUDED AT {end_u} (IST)</b></p><br>"
                f"{self.minutes_body(m)}<br><br>"
                f"<p>Date of entry in the minutes book: </p><p>Date of signing of the minutes: </p><br>"
                f'<table style="border:none;width:100%"><tbody><tr><td style="border:none;padding:0">Place: {esc(self.place)}</td>'
                f'<td style="border:none;padding:0;text-align:right">CHAIRPERSON</td></tr></tbody></table>')

    def shorter_consent_block(self, m, d) -> str:
        regd = self.regd_of(m)
        venue_clause = (f"at {esc(m.get('venue') or regd)}" if m.get("mode") == "Physical"
                        else f"at the registered office of the Company at {esc(regd)} through video conferencing")
        cname = esc((self.c.get("name") or "").upper())
        return (f'<p class="doc-center"><b>Consent of Director</b><br>For holding Board Meeting at Shorter Notice<br>[Pursuant to Proviso of Section 173 (3) of the Companies Act, 2013]</p><br>'
                f"<p>To:<br>The Board of Directors<br><b>{cname}</b><br>{esc(regd)}</p><br>"
                f"<p>Dear Sir/Ma&rsquo;am,</p>"
                f"<p>I, {esc(d.get('name') or BLANK)}, Director of {cname}, hereby give my consent, pursuant to Proviso of Section 173 (3) of the Companies Act, 2013, to hold the Board Meeting on "
                f"<b>{esc(day_name(m.get('date')))}, {esc(fmt_date_long(m.get('date')))}</b> at <b>{esc(fmt_time(m.get('startTime')))} (IST)</b> {venue_clause} at a shorter notice.</p><br>"
                f"<p>Signature:</p><br><br>"
                f"<p>Name : {esc(d.get('name') or BLANK)} (DIN: {esc(d.get('din') or '________')})<br>Date :</p>")

    PAGE_BREAK = '<hr style="page-break-after:always">'

    def gen_shorter_consent(self, m, director_id=None) -> str:
        """All directors' consents (one page each), or one director's when director_id is given."""
        if self.is_cmt(m):
            return self.gen_cmt_shorter_consent(m, director_id)
        dirs = list(self.c.get("directors") or [])
        if director_id is not None:
            d = self.director(director_id)
            return self.shorter_consent_block(m, d or {})
        return self.PAGE_BREAK.join(self.shorter_consent_block(m, d) for d in dirs) if dirs else self.shorter_consent_block(m, {})

    def consent_signers(self, m) -> list[dict]:
        """Who signs a shorter-notice consent: every director on the list (board), every member (committee)."""
        return self.cmt_members(m) if self.is_cmt(m) else list(self.c.get("directors") or [])

    def ctc_resolution_items(self, m) -> list[dict]:
        out = []
        first = None
        for a in m.get("agenda") or []:
            rk = routine_kind(a.get("title"))
            if not rk:
                out.append(a)
            elif rk == "disclosure":
                if first is None:
                    first = self.is_first_bm(m)
                if first:
                    out.append(a)
        return out

    def ctc_venue_phrase(self, m) -> str:
        regd = self.regd_of(m)
        is_regd = not m.get("venue") or re.search(r"regd|regist", m.get("venue") or "", re.I)
        if m.get("mode") == "Physical":
            return regd if is_regd else m.get("venue")
        return f"the Registered Office of the Company at {regd} through Video Conferencing"

    def ctc_head_html(self, m) -> str:
        return (f"CERTIFIED TRUE COPY OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS (&ldquo;THE BOARD&rdquo;) OF "
                f"{esc((self.c.get('name') or BLANK).upper())} (&ldquo;THE COMPANY&rdquo;) HELD ON {esc(day_name(m.get('date')).upper())}, "
                f"{esc(fmt_date_ordinal(m.get('date')).upper())} AT {esc(self.ctc_venue_phrase(m).upper())}.")

    def ctc_signatory(self, m) -> str:
        dirs = self.c.get("directors") or []
        sd = (next((d for d in dirs if re.search(r"managing\s+director", d.get("designation") or "", re.I)), None)
              or self.director(m.get("signatoryId")) or self.director(m.get("chairmanId")) or (dirs[0] if dirs else {}))
        p = lambda t: f'<p style="{CTC_IND}text-align:justify"><b>{t}</b></p>'          # noqa: E731
        addr = p(f"Address: {esc(sd['address'])}") if sd.get("address") else ""
        return (p("//Certified True Copy//") + p("For and on behalf of the Board of") + p(esc(person_name(self.c.get("name") or BLANK)))
                + BLANK_P + BLANK_P + p(esc(person_name(sd.get("name")) or BLANK)) + p(esc(sd.get("designation") or "Director"))
                + p(f"DIN: {esc(sd.get('din') or '________')}") + addr)

    def ctc_res_block(self, m, a) -> str:
        rk = routine_kind(a.get("title"))
        res = a.get("resolution") or (self.disclosure_resolution() if rk == "disclosure" else DEFAULT_RES)
        return (f'<p style="{CTC_IND}text-align:justify"><b><u>{esc((a.get("title") or BLANK).upper())}</u></b></p>{BLANK_P}'
                f"{ctc_paras(res, CTC_IND)}{res_tables_html(a)}")

    def gen_ctc_for(self, m, a) -> str:
        return (f'<p style="{CTC_IND}text-align:justify"><b>{self.ctc_head_html(m)}</b></p>{BLANK_P}'
                f"{self.ctc_res_block(m, a)}{BLANK_P}{self.ctc_signatory(m)}")

    def gen_ctc(self, m, agenda_id=None) -> str:
        if self.is_cmt(m):
            return self.gen_cmt_ctc(m, agenda_id)
        items = self.ctc_resolution_items(m)
        if not items:
            return (f'<p style="{CTC_IND}text-align:justify"><b>{self.ctc_head_html(m)}</b></p>{BLANK_P}'
                    f'<p class="hint">No business resolutions found in this meeting. Add Special agenda items on the Agenda tab, then regenerate.</p>')
        item = next((a for a in items if agenda_id is not None and a.get("id") == agenda_id), None) or items[0]
        return self.gen_ctc_for(m, item)

    # ---------------------------------------------------------------- committee meetings (section 9-A, PLACEHOLDER wording)
    @staticmethod
    def is_csr_name(nm) -> bool:
        return bool(re.search(r"csr|corporate social", str(nm or ""), re.I))

    def is_csr_cmt(self, m) -> bool:
        return self.is_cmt(m) and self.is_csr_name(self.cmt_name(m))

    def cmt_short_name(self, m) -> str:
        return "CSR Committee" if self.is_csr_cmt(m) else self.cmt_name(m)

    def cmt_head_name(self, m) -> str:
        return "CORPORATE SOCIAL RESPONSIBILITY (CSR) COMMITTEE" if self.is_csr_cmt(m) else self.cmt_name(m).upper()

    def cmt_chair(self, m) -> dict:
        att = m.get("attendance") or []
        any_present = any(x.get("present") for x in att)

        def absent(did):
            return any(a.get("directorId") == did and (a.get("leave") or (not a.get("present") and any_present)) for a in att)
        chosen = self.director(m.get("chairmanId"))
        if chosen and not absent(chosen.get("id")):
            return chosen
        k = self.committee_of(m)
        kchair = self.director((k or {}).get("chairId"))
        if kchair and not absent(kchair.get("id")):
            return kchair
        return next((d for d in self.cmt_members(m) if not absent(d.get("id"))), None) or chosen or {}

    @staticmethod
    def cmt_time_hrs(t) -> str:
        mm = re.match(r"^(\d{1,2})[:.](\d{2})\s*(A\.?\s?M\.?|P\.?\s?M\.?)?\s*$", str(t or "").strip(), re.I)
        if not mm:
            return str(t or "____")
        h = int(mm[1])
        ap = re.sub(r"[^APM]", "", (mm[3] or "").upper())
        if ap == "PM" and h < 12:
            h += 12
        if ap == "AM" and h == 12:
            h = 0
        return f"{h}:{mm[2]}"

    @staticmethod
    def cmt_ord_suffix(n) -> str:
        v_ = n % 100
        if 11 <= v_ <= 13:
            return "th"
        return {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")

    def cmt_day_phrase(self, iso_) -> str:
        from .fmt import MONTHS, to_date
        d = to_date(iso_)
        if not d:
            return BLANK
        return f"{day_name(iso_)}, the {d.day:02d}{self.cmt_ord_suffix(d.day)} day of {MONTHS[d.month - 1]} {d.year}"

    @staticmethod
    def cmt_dot_date(iso_) -> str:
        if not iso_:
            return "__.__.____"
        p = str(iso_).split("-")
        return f"{p[2]}.{p[1]}.{p[0]}" if len(p) == 3 else str(iso_)

    def cmt_venue_phrase(self, m, caps=False) -> str:
        regd = self.regd_of(m)
        is_regd = not m.get("venue") or re.search(r"regd|regist", m.get("venue") or "", re.I)
        if m.get("mode") == "Physical":
            ph = f"at the registered office of the Company situated at {regd}" if is_regd else f"at {m.get('venue')}"
        else:
            ph = f"through video conference, deemed to be held at the registered office of the Company situated at {regd}"
        return esc(ph.upper() if caps else ph)

    def cmt_signatory(self, m) -> dict:
        nm = (m.get("signatoryName") or "").strip()
        sd = self.director_by_name(nm) if nm else None
        if not nm:
            dirs = self.c.get("directors") or []
            sd = self.director(m.get("signatoryId")) or self.director(m.get("chairmanId")) or (dirs[0] if dirs else {})
        return {"name": (sd["name"] if sd else nm) if nm else ((sd or {}).get("name") or BLANK),
                "desig": (sd or {}).get("designation") or "Director", "din": (sd or {}).get("din") or "________",
                "addr": (sd or {}).get("address") or ""}

    def cmt_routine_preamble(self, title, mode, m) -> str:
        k = routine_kind(title)
        if not k:
            return ""
        short = self.cmt_short_name(m)
        prev = self.bm_dates(m)["prev"]
        prev_held = f" held on {fmt_date_ordinal(prev['date'])}" if prev and prev.get("date") else ""
        if mode == "notice":
            return {
                "chair": "The Committee members to discuss and elect a member amongst themselves who shall chair the Meeting and discharge all necessary duties of the Chairman of the Meeting.",
                "leave": "The Chairman to grant the leave of absence to any member who has requested such leave in advance.",
                "quorum": "The Chairman to ascertain the required Quorum to commence the meeting.",
                "minutes": f"The Committee members are requested to take note of the Minutes of the previous {short} Meeting{prev_held}, which shall be placed before the Committee members at the time of the Meeting.",
                "cmtminutes": f"The Committee members are requested to take note of the Minutes of the previous {short} Meeting{prev_held}, which shall be placed before the Committee members at the time of the Meeting.",
                "acknotice": "The Committee members are requested to acknowledge the notice of the Meeting.",
                "anyother": "The Committee may discuss any other matter with the permission of the Chair and the majority of the members present at the Meeting.",
            }.get(k, "")
        if k == "chair":
            return f"{person_name(self.cmt_chair(m).get('name')) or BLANK} was elected unanimously the Chairman for the Meeting."
        if k == "leave":
            lv = [person_name(self.director_name(a.get("directorId"))) for a in m.get("attendance") or [] if a.get("leave")]
            return (f"Leave of absence was granted to {', '.join(lv)}." if lv
                    else "Since all the members of the Committee are present, there was no requirement to grant any leave of absence.")
        if k == "quorum":
            return "The business before the Meeting was taken up after having established that the requisite quorum was present."
        if k in ("minutes", "cmtminutes"):
            return (f"The minutes of the previous {short} Meeting{prev_held} were approved by the Chairman and accordingly circulated to the Members. Since there were no comments received from any of the Members, the proceedings were confirmed as correctly recorded.\n"
                    f"The Minutes of the previous {short} Meeting{prev_held}, as circulated to the Members, were read and noted.")
        if k == "acknotice":
            return ("The Chairman informed the Committee Members that the notice calling the Meeting was duly circulated and, with the permission of the Committee Members present, the Notice convening the Meeting, having already been circulated, was taken as read.\n"
                    "Further, the Committee Members took note that the notice of the Meeting had been given in accordance with the Secretarial Standard-1 issued by the Institute of Company Secretaries of India and as mandated under the Companies Act, 2013.")
        if k == "anyother":
            return "There being no other matter for discussion, the Chairman announced the summary of the decisions taken in the Meeting in respect of each agenda item as listed above, and all the members gave their consent to the same."
        return ""

    def std_preamble(self, title, mode, m) -> str:
        return self.cmt_routine_preamble(title, mode, m) if self.is_cmt(m) else self.routine_preamble(title, mode, m)

    def cmt_notes_to_agenda(self, m) -> str:
        out = []
        for i, a in enumerate(m.get("agenda") or []):
            num = f"{i + 1:02d}"
            pre = (a.get("noticePreamble") or a.get("preamble") or self.cmt_routine_preamble(a.get("title"), "notice", m)
                   or "The Committee may consider and take note of the same.")
            res_block = ""
            if not routine_kind(a.get("title")) and a.get("resolution"):
                lead = ("" if re.search(r"modification\(s\)\s*:?\s*$", pre.strip(), re.I)
                        else f'{BLANK_P}<p style="text-align:justify">The Committee to consider the same and pass the following resolution with or without modification(s):</p>')
                res_block = f"{lead}{BLANK_P}{resolution_paras(a.get('resolution'), True)}"
            out.append(f'<p style="margin:0;text-align:left"><b><u>Agenda Item No. {num}: {esc(a.get("title") or BLANK)}:</u></b></p>{BLANK_P}'
                       f"{preamble_paras(pre)}{res_tables_html(a)}{res_block}{BLANK_P}")
        return "".join(out) or f"<p>{BLANK}</p>"

    def cmt_business_list(self, m) -> str:
        return "".join(f"<li>{esc(a.get('title') or BLANK)}{'' if re.search(r'[.:]$', (a.get('title') or '').strip()) else '.'}</li>"
                       for a in m.get("agenda") or []) or f"<li>{BLANK}</li>"

    def cmt_full(self, m) -> str:
        return "Corporate Social Responsibility (“CSR”) Committee" if self.is_csr_cmt(m) else self.cmt_name(m)

    def cmt_notice_body(self, m) -> str:
        short = self.cmt_short_name(m)
        sig = self.cmt_signatory(m)
        lead = "SHORTER NOTICE" if m.get("shorterNotice") else "NOTICE"
        cname = esc(self.c.get("name") or "")
        addr = f"<br><b>Address:</b> {esc(sig['addr'])}" if sig["addr"] else ""
        return (f'<p class="doc-center"><b>{lead} OF {esc(short.upper())} MEETING</b></p><br>'
                f"<p><b>To,</b><br><b>Members of Committee,</b><br><b>{cname}</b><br>{esc(self.regd_of(m))}</p><br>"
                f"<p>Dear Ma&rsquo;am/ Sir(s),</p>"
                f'<p style="text-align:justify">Kindly take note that the <b>{esc(m.get("number") or BLANK)}</b> Meeting of the {esc(self.cmt_full(m))} of the Company <b>{cname}</b> will be convened on '
                f"<b>{esc(day_name(m.get('date')))}, {esc(fmt_date_ordinal(m.get('date')))}</b>, at <b>IST {esc(self.cmt_time_hrs(m.get('startTime')))} Hours</b> {self.cmt_venue_phrase(m)} to transact the following business agendas:</p>"
                f"<ol>{self.cmt_business_list(m)}</ol>"
                f'<p style="text-align:justify">Further, the {esc(short)} Members of the Company have an option to attend this Meeting virtually via Audio and Video Conferencing. Any Member who wishes to attend this meeting via Audio Visual means has to inform the Company within 48 hours before the start of the meeting and the link for attending the meeting shall be sent to the Member&rsquo;s registered email.</p>'
                f"<p>Kindly make it convenient to attend the meeting.</p><br>"
                f"<p><b>For and on Behalf of</b><br><b>{cname}</b></p><br><br>"
                f"<p><b>{esc(person_name(sig['name']))}</b><br><b>{esc(sig['desig'])}</b><br><b>DIN: {esc(sig['din'])}</b>{addr}</p><br>"
                f"<p><b>Date: {esc(self.cmt_dot_date(m.get('noticeDate') or m.get('date')))}</b><br><b>Place: {esc(self.place)}</b></p><br>"
                f"<p><b>Encl: Notes to Agenda for the {esc(short)} Meeting dated {esc(fmt_date_ordinal(m.get('date')))}</b></p>")

    def gen_cmt_notice(self, m) -> str:
        return f'{self.cmt_notice_body(m)}<hr><p class="doc-center"><b>NOTES TO AGENDA</b></p><br>{self.cmt_notes_to_agenda(m)}'

    def gen_cmt_agenda(self, m) -> str:
        return (f'<p class="doc-center"><b>NOTES TO AGENDA</b></p>'
                f'<p class="doc-center">{esc(m.get("number") or "")} Meeting of the {esc(self.cmt_name(m))} of <b>{esc(self.c.get("name"))}</b><br>'
                f"to be held on {esc(day_name(m.get('date')))}, {esc(fmt_date_ordinal(m.get('date')))} at IST {esc(self.cmt_time_hrs(m.get('startTime')))} Hours</p><hr>"
                f"{self.cmt_notes_to_agenda(m)}")

    def cmt_member_table(self, m) -> str:
        sig = "Attended via video conferencing" if m.get("mode") != "Physical" else ""
        rows = "".join(f'<tr><td>{esc(person_name(d.get("name")))}</td><td>{esc(d.get("din") or "")}</td><td style="height:34px">{sig}</td></tr>'
                       for d in self.cmt_members(m)) or f"<tr><td>{BLANK}</td><td></td><td></td></tr>"
        return f"<table><thead><tr><th>Name of Directors</th><th>DIN</th><th>Signature</th></tr></thead><tbody>{rows}</tbody></table>"

    def cmt_end_hrs(self, m) -> str:
        return self.cmt_time_hrs(m.get("endTime")) if m.get("endTime") else "____"

    def gen_cmt_attendance(self, m) -> str:
        ch = self.cmt_chair(m)
        addr = f"<br><b>Address:</b> {esc(ch['address'])}" if ch.get("address") else ""
        return (f'<p style="text-align:justify"><b>REGISTER OF ATTENDANCE OF THE {esc(m.get("number") or BLANK)} MEETING OF THE {esc(self.cmt_head_name(m))} OF '
                f"{esc((self.c.get('name') or '').upper())} HELD ON {esc(self.cmt_day_phrase(m.get('date')).upper())} {self.cmt_venue_phrase(m, True)}</b></p>{BLANK_P}"
                f"<p><b>Time of Commencement of Meeting: {esc(self.cmt_time_hrs(m.get('startTime')))} HOURS</b></p>"
                f"<p><b>Time of Conclusion of Meeting: {esc(self.cmt_end_hrs(m))} HOURS</b></p>{BLANK_P}"
                f"{self.cmt_member_table(m)}{BLANK_P}"
                f"<p><b>For and on Behalf of the Board of Directors of</b><br><b>{esc(self.c.get('name') or '')}</b></p><br><br><br>"
                f"<p><b>{esc(person_name(ch.get('name')) or BLANK)}</b><br><b>Chairman</b><br><b>DIN:</b> {esc(ch.get('din') or '________')}{addr}</p>")

    def cmt_minutes_body(self, m) -> str:
        members = self.cmt_members(m)
        member_ids = {d.get("id") for d in members}
        present = [d for d in (self.director(a.get("directorId")) for a in m.get("attendance") or []
                               if a.get("present") and not a.get("leave") and a.get("directorId") in member_ids) if d]
        present_list = present or members
        ch = self.cmt_chair(m)
        mem_rows = "".join(f"<p>{i + 1}. {esc(person_name(d.get('name')) or BLANK)}&nbsp;&nbsp;&mdash;&nbsp;&nbsp;"
                           f"{'Chairman' if d.get('id') and ch and d.get('id') == ch.get('id') else 'Member'}</p>"
                           for i, d in enumerate(present_list or [{}]))
        inv = [x for x in m.get("invitees") or [] if x.get("name")]
        inv_rows = "".join(f"<p>{i + 1}. {esc(person_name(x['name']))}&nbsp;&nbsp;&mdash;&nbsp;&nbsp;{esc(x.get('role') or 'Invitee')}</p>"
                           for i, x in enumerate(inv))
        ind = 36
        hn = [0]

        def H(t):
            hn[0] += 1
            return f'<p style="margin:0;margin-left:{ind}px;text-indent:-{ind}px;text-align:left"><b>{hn[0]}.&nbsp;&nbsp;<u>{esc(t)}</u></b></p>'

        def section(heading, text):
            return f"{H(heading)}{BLANK_P}{preamble_paras(text, ind)}{BLANK_P}"
        opening = (section("CHAIRMAN", self.cmt_routine_preamble("To elect the Chairman of the Meeting", "minutes", m))
                   + section("LEAVE OF ABSENCE", self.cmt_routine_preamble("To grant leave of absence", "minutes", m))
                   + section("QUORUM", self.cmt_routine_preamble("To ascertain the Quorum present at the meeting", "minutes", m)))
        skip = {"chair", "leave", "quorum", "anyother"}
        body = []
        for a in m.get("agenda") or []:
            rk = routine_kind(a.get("title"))
            if rk in skip:
                continue
            if rk in ("cmtminutes", "minutes"):
                head = f"NOTING OF MINUTES OF THE PREVIOUS MEETING OF {self.cmt_short_name(m).upper()}"
            elif rk == "acknotice":
                head = "ACKNOWLEDGEMENT OF NOTICE OF THE MEETING"
            else:
                head = (a.get("title") or BLANK).upper()
            will_resolve = not rk and (bool(a.get("resolution")) or a.get("type") in ("Special", "Pre-AGM"))
            pre = (a.get("minutesPreamble") or a.get("preamble") or self.cmt_routine_preamble(a.get("title"), "minutes", m)
                   or "The matter was placed before the Committee and discussed.")
            res_text = (a.get("resolution") or DEFAULT_RES) if will_resolve else ""
            lead = (f'<p style="margin-left:{ind}px;text-align:justify">After due discussion, the Committee passed the following resolution unanimously:</p>'
                    if res_text and not re.search(r":\s*$", pre.strip()) else "")
            res_html = f"{BLANK_P}{lead}{BLANK_P}{resolution_paras(res_text, False, ind)}" if res_text else ""
            body.append(f"{H(head)}{BLANK_P}{preamble_paras(pre, ind)}{res_tables_html(a)}{res_html}{BLANK_P}")
        return (f"<p><b>MEMBER&rsquo;S PRESENT:</b></p>{BLANK_P}{mem_rows}{BLANK_P}"
                + (f"<p><b>IN ATTENDANCE:</b></p>{BLANK_P}{inv_rows}{BLANK_P}" if inv_rows else "")
                + f"{opening}{''.join(body)}{H('VOTE OF THANKS')}{BLANK_P}"
                f'<p style="margin-left:{ind}px;text-align:justify">There being no other matter for discussion, the Chairman announced the summary of the decisions taken in the Meeting in respect of each agenda item as listed above.</p>{BLANK_P}'
                f'<p style="margin-left:{ind}px;text-align:justify">Thereafter, the Meeting concluded with a vote of thanks to the Chair.</p>')

    def gen_cmt_minutes(self, m) -> str:
        ch = self.cmt_chair(m)
        head = (f"MINUTES OF THE {esc((m.get('number') or BLANK).upper())} {esc(self.cmt_head_name(m))} MEETING OF {esc((self.c.get('name') or '').upper())} "
                f"HELD ON {esc(self.cmt_day_phrase(m.get('date')).upper())}, {self.cmt_venue_phrase(m, True)} AT IST {esc(self.cmt_time_hrs(m.get('startTime')))} HOURS "
                f"AND CONCLUDED AT IST {esc(self.cmt_end_hrs(m))} HOURS")
        return (f'<p style="text-align:justify"><b>{head}</b></p>{BLANK_P}{self.cmt_minutes_body(m)}<br><br>'
                f'<p style="text-align:right"><b>{esc(person_name(ch.get("name")) or BLANK)}</b><br><b>Chairman</b><br><b>DIN: {esc(ch.get("din") or "________")}</b></p><br>'
                f"<p><b>Date of signing the Minutes:</b></p><p><b>Place of signing:</b></p><br><p><b>Date of placing Minutes in the Minutes Book:</b></p>")

    def cmt_shorter_consent_block(self, m, d) -> str:
        regd = self.regd_of(m)
        nm = esc(self.cmt_name(m))
        venue_clause = (f"at {esc(m.get('venue') or regd)}" if m.get("mode") == "Physical"
                        else f"at the registered office of the Company at {esc(regd)} through video conferencing")
        cname = esc((self.c.get("name") or "").upper())
        din = f" (DIN: {esc(d['din'])})" if d.get("din") else ""
        return (f'<p class="doc-center"><b>Consent of Committee Member</b><br>For holding the meeting of the {nm} at Shorter Notice<br>[Pursuant to the applicable provisions of the Companies Act, 2013 read with Secretarial Standard-1]</p><br>'
                f"<p>To:<br>The Members of the {nm}<br><b>{cname}</b><br>{esc(regd)}</p><br>"
                f"<p>Dear Sir/Ma&rsquo;am,</p>"
                f"<p>I, {esc(person_name(d.get('name')) or BLANK)}, Member of the {nm} of {cname}, hereby give my consent to hold the meeting of the {nm} on "
                f"<b>{esc(day_name(m.get('date')))}, {esc(fmt_date_long(m.get('date')))}</b> at <b>{esc(fmt_time(m.get('startTime')))} (IST)</b> {venue_clause} at a shorter notice.</p><br>"
                f"<p>Signature:</p><br><br>"
                f"<p>Name : {esc(person_name(d.get('name')) or BLANK)}{din}<br>Date :</p>")

    def gen_cmt_shorter_consent(self, m, director_id=None) -> str:
        if director_id is not None:
            return self.cmt_shorter_consent_block(m, self.director(director_id) or {})
        members = self.cmt_members(m)
        return self.PAGE_BREAK.join(self.cmt_shorter_consent_block(m, d) for d in members) if members else self.cmt_shorter_consent_block(m, {})

    def gen_cmt_ctc(self, m, agenda_id=None) -> str:
        regd = self.regd_of(m)
        mode_str = (f"at {esc(m.get('venue') or regd)}" if m.get("mode") == "Physical"
                    else f"through Audio Video Conferencing and Other Audio-Visual Means (VC/OAVM) deemed to be held at the Registered Office of the Company at {esc(regd)}")
        head = (f"CERTIFIED TRUE COPY OF EXTRACT OF THE MINUTES OF THE {esc(m.get('number') or BLANK)} MEETING OF THE {esc(self.cmt_name(m).upper())} OF "
                f"{esc((self.c.get('name') or BLANK).upper())} HELD ON {esc(day_name(m.get('date')).upper())}, {esc(fmt_date_long(m.get('date')).upper())}, "
                f"AT {esc((m.get('startTime') or BLANK).upper())} (IST) {mode_str.upper()}:")
        items = self.ctc_resolution_items(m)
        if not items:
            return (f'<p style="text-align:justify"><b>{head}</b></p><hr style="margin:10px 0">'
                    f'<p class="hint">No business resolutions found in this meeting. Add Special agenda items on the Agenda tab, then regenerate.</p>')
        item = next((a for a in items if agenda_id is not None and a.get("id") == agenda_id), None) or items[0]
        return (f'<p style="text-align:justify"><b>{head}</b></p><p>{"_" * 90}</p><br>'
                f"<p><b>{esc((item.get('title') or BLANK).upper())}:</b></p>{resolution_paras(item.get('resolution') or DEFAULT_RES, True)}"
                f"<br><br>{self.ctc_signatory(m)}")

    def cmt_ack_table(self, m, date_col_label, only=None) -> str:
        members = self.cmt_members(m)
        if only is not None:
            members = [d for d in members if d.get("id") == only] or members
        rows = "".join(f'<tr><td>{i + 1}</td><td>{esc(person_name(d.get("name")))}{"<br>(DIN: " + esc(d["din"]) + ")" if d.get("din") else ""}</td>'
                       f'<td style="height:38px"></td><td></td></tr>' for i, d in enumerate(members)) \
            or f'<tr><td>1</td><td>{BLANK}</td><td style="height:38px"></td><td></td></tr>'
        return (f"<table><thead><tr><th>S. No.</th><th>Member's Particulars</th><th>{date_col_label}</th><th>Signature</th></tr></thead>"
                f"<tbody>{rows}</tbody></table>")

    def cmt_ack_head(self, m, what, to_be_held) -> str:
        return (f'<p style="text-align:justify"><b>ACKNOWLEDGEMENT FOR THE RECEIPT OF {what} OF {esc((m.get("number") or BLANK).upper())} MEETING OF THE '
                f"{esc(self.cmt_head_name(m))} OF {esc((self.c.get('name') or '').upper())} {'TO BE HELD' if to_be_held else 'HELD'} ON "
                f"{esc(self.cmt_day_phrase(m.get('date')).upper())} AT IST {esc(self.cmt_time_hrs(m.get('startTime')))} HOURS {self.cmt_venue_phrase(m, True)}</b></p>")

    def gen_cmt_ack_notice(self, m, member_id=None) -> str:
        return f"{self.cmt_ack_head(m, 'NOTICE AND AGENDA', True)}<br>{self.cmt_ack_table(m, 'Date of receipt of notice and agenda', member_id)}"

    def gen_cmt_ack_draft_minutes(self, m, member_id=None) -> str:
        return (f"{self.cmt_ack_head(m, 'DRAFT OF THE MINUTES', False)}"
                f'<p style="text-align:justify"><b>WE CONFIRM THAT WE DO NOT HAVE ANY COMMENTS ON THE SAME</b></p><br>'
                f"{self.cmt_ack_table(m, 'Date of receipt of draft of the Minutes', member_id)}")

    def gen_cmt_ack_signed_minutes(self, m, member_id=None) -> str:
        return f"{self.cmt_ack_head(m, 'SIGNED MINUTES', False)}<br>{self.cmt_ack_table(m, 'Date of receipt of signed Minutes', member_id)}"

    # ---------------------------------------------------------------- one entry point
    def generate(self, kind: str, m: dict, *, agenda_id=None, director_id=None) -> str:
        cmt = self.is_cmt(m)
        if kind == "notice":
            return self.gen_notice(m)
        if kind == "agenda":
            return self.gen_agenda(m)
        if kind == "attendance":
            return self.gen_attendance(m)
        if kind == "minutes":
            return self.gen_minutes(m)
        if kind == "shorter_consent":
            return self.gen_shorter_consent(m, director_id)
        if kind == "ctc":
            return self.gen_ctc(m, agenda_id)
        if kind in ("ack_notice", "ack_draft_minutes", "ack_signed_minutes"):
            if not cmt:
                raise ValueError("Acknowledgements are for committee meetings only")
            return {"ack_notice": self.gen_cmt_ack_notice, "ack_draft_minutes": self.gen_cmt_ack_draft_minutes,
                    "ack_signed_minutes": self.gen_cmt_ack_signed_minutes}[kind](m, director_id)
        raise ValueError(f"Unknown document kind {kind}")
