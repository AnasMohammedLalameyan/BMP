"""Fill-in tags for templates: the client's docTokens(), DEFAULT_DOC_TEMPLATES and renderDocTemplate().

A token is either INLINE (a few words, e.g. {{COMPANY_UC}}, {{DATE_LONG}}) or a BLOCK (whole paragraphs or a table,
e.g. {{NOTES_TO_AGENDA}}, {{MINUTES_BODY}}). In a Word template (docxtpl) an inline token is written {{ COMPANY_UC }}
inside a sentence and a block token stands alone in its own paragraph as {{p MINUTES_BODY }}; see build_templates.py.
"""
from __future__ import annotations

import html as _html
import re

from .fmt import BLANK, day_name, esc, fmt_date_long, fmt_date_ordinal, fmt_time, format_if_monocase, person_name
from .generators import BLANK_P, CTC_IND, Drafter

# Tokens whose value is markup (paragraphs, lists, tables): block tokens in a Word template.
BLOCK_TOKENS = {"NOTES_TO_AGENDA", "SIGNATORY", "MINUTES_BODY", "ATTENDANCE_TABLE", "CTC_BLOCKS", "CTC_SIGNATORY",
                "CTC_HEAD", "SHORTER_CONSENTS", "BUSINESS_LIST", "SHORTER_LINE", "CMT_BUSINESS_LIST",
                "CMT_NOTES_TO_AGENDA", "CMT_MINUTES_BODY", "CMT_MEMBER_TABLE", "CMT_ACK_NOTICE_TABLE",
                "CMT_ACK_DRAFT_TABLE", "CMT_ACK_SIGNED_TABLE", "CMT_SHORTER_CONSENTS", "BLANK_LINE"}

DESCRIPTIONS = {
    "COMPANY": "Company name as recorded", "COMPANY_UC": "Company name in capitals", "COMPANY_TC": "Company name in normal case",
    "CIN": "CIN", "MEETING_NO": "Meeting number", "DAY": "Day of the week", "DATE_LONG": "Meeting date, e.g. 08 July 2026",
    "DATE_ORDINAL": "Meeting date, e.g. 8th July 2026", "TIME": "Start time", "END_TIME": "End time",
    "START_UC": "Start time in capitals", "END_UC": "End time in capitals", "VENUE": "Venue", "REGD_OFFICE": "Registered office",
    "PLACE": "Signing place (Document settings)", "NOTICE_DATE": "Date of notice", "MODE_VENUE_CLAUSE": "at <venue> / via Video Conferencing ...",
    "MINUTES_VENUE": "Venue line of the minutes heading", "NOTICE_HEAD": "Notice heading", "NOTICE_LEAD": "NOTICE or SHORTER NOTICE",
    "MAIL": "Company e-mail", "SHORTER_INLINE": "' at shorter notice' when applicable", "SHORTER_LINE": "Shorter-notice sentence (block)",
    "BUSINESS_LIST": "Numbered list of agenda titles (block)", "NOTES_TO_AGENDA": "Detailed notes to agenda table (block)",
    "SIGNATORY": "Notice signatory (block)", "MINUTES_BODY": "Directors present, sections and vote of thanks (block)",
    "ATTENDANCE_TABLE": "Directors' attendance table (block)", "CTC_BLOCKS": "Every resolution to certify (block)",
    "CTC_SIGNATORY": "CTC signatory (block)", "CTC_HEAD": "CTC heading (block)", "SHORTER_CONSENTS": "Each director's consent (block)",
    "CMT_NAME": "Committee name", "CMT_SHORT": "Committee short name", "CMT_SHORT_UC": "Short name in capitals",
    "CMT_HEAD_NAME": "Committee name for headings", "CMT_FULL": "Committee full name", "CMT_DAY_PHRASE": "Friday, the 08th day of May 2026",
    "CMT_DAY_PHRASE_UC": "Day phrase in capitals", "CMT_TIME_HRS": "Start time, 24-hour", "CMT_END_HRS": "End time, 24-hour",
    "CMT_VENUE_PHRASE": "Committee venue phrase", "CMT_VENUE_PHRASE_UC": "Venue phrase in capitals", "CMT_DOT_DATE": "Notice date 01.05.2026",
    "CMT_SIGN_NAME": "Notice signatory", "CMT_SIGN_DESIG": "Signatory designation", "CMT_SIGN_DIN": "Signatory DIN",
    "CMT_SIGN_ADDR": "Signatory address line", "CMT_CHAIR_NAME": "Chairman", "CMT_CHAIR_DIN": "Chairman's DIN",
    "CMT_BUSINESS_LIST": "Committee business list (block)", "CMT_NOTES_TO_AGENDA": "Committee notes to agenda (block)",
    "CMT_MINUTES_BODY": "Committee minutes body (block)", "CMT_MEMBER_TABLE": "Members' attendance table (block)",
    "CMT_ACK_NOTICE_TABLE": "Acknowledgement table - notice (block)", "CMT_ACK_DRAFT_TABLE": "Acknowledgement table - draft minutes (block)",
    "CMT_ACK_SIGNED_TABLE": "Acknowledgement table - signed minutes (block)", "CMT_SHORTER_CONSENTS": "Members' consents (block)",
    "BLANK_LINE": "An empty line (block)",
}

# DEFAULT_DOC_TEMPLATES from app.js, keyed by our document kinds (committee templates prefixed cmt_).
DEFAULT_TEMPLATES = {
    "notice": """<p>Date: {{NOTICE_DATE}}</p><br>
      <p>To,<br>The Board of Directors,<br><b>{{COMPANY_UC}}</b><br>{{REGD_OFFICE}}</p><br>
      <p class="doc-center"><b>{{NOTICE_HEAD}}</b></p><br>
      <p>{{NOTICE_LEAD}} is hereby given that the {{MEETING_NO}} Meeting of the Board of Directors of {{COMPANY_TC}} is to be held on <b>{{DAY}}, {{DATE_LONG}}</b> at <b>{{TIME}} (IST)</b> {{MODE_VENUE_CLAUSE}}, to transact the following business:</p>
      <ol>{{BUSINESS_LIST}}</ol>
      <p>Requesting you all to make it convenient to attend the meeting. Video conference facility is available for the Directors to attend the Board meeting. The Director interested to participate through video conferencing shall communicate their intention to the following mail ID: {{MAIL}}. In case of your inability to attend the meeting, please do inform by emailing us at {{MAIL}} to enable the Board to grant you leave of absence.</p>
      {{SIGNATORY}}
      <hr>
      <p class="doc-center"><b>DETAILED NOTES TO AGENDA</b></p>
      {{NOTES_TO_AGENDA}}""",
    "attendance": """<p class="doc-center"><b>{{COMPANY_UC}}</b></p>
      <p class="doc-center">CIN: {{CIN}}</p><br>
      <p class="doc-center"><b>ATTENDANCE SHEET</b></p><br>
      <p class="doc-center"><b>{{MEETING_NO}} MEETING OF BOARD OF DIRECTORS</b></p><br>
      <p><b>Venue :</b> {{VENUE}}</p>
      <p><b>Date :</b> {{DATE_LONG}}</p>
      <p><b>Time :</b> {{TIME}}</p><br>
      {{ATTENDANCE_TABLE}}
      <br><br>
      <p>Place: {{PLACE}}</p>
      <p>Date: {{DATE_LONG}}</p><br><br>
      <p style="text-align:left"><b>Authenticated by Chairperson</b></p>""",
    "minutes": """<p><b>MINUTES OF THE {{MEETING_NO}} MEETING OF THE BOARD OF DIRECTORS OF {{COMPANY_UC}} (&ldquo;COMPANY&rdquo;) HELD ON {{DAY}}, {{DATE_ORDINAL}} {{MINUTES_VENUE}}.</b></p><br>
      <p><b>CALLED AT: {{START_UC}} (IST)</b></p>
      <p><b>COMMENCED AT {{START_UC}} (IST)</b></p>
      <p><b>CONCLUDED AT {{END_UC}} (IST)</b></p><br>
      {{MINUTES_BODY}}
      <br><br>
      <p>Date of entry in the minutes book: </p>
      <p>Date of signing of the minutes: </p><br>
      <table style="border:none;width:100%"><tbody><tr>
        <td style="border:none;padding:0">Place: {{PLACE}}</td>
        <td style="border:none;padding:0;text-align:right">CHAIRPERSON</td>
      </tr></tbody></table>""",
    "ctc": """{{CTC_HEAD}}{{BLANK_LINE}}
      {{CTC_BLOCKS}}{{BLANK_LINE}}
      {{CTC_SIGNATORY}}""",
    "shorter_consent": "{{SHORTER_CONSENTS}}",
    "cmt_notice": """<p class="doc-center"><b>{{NOTICE_LEAD}} OF {{CMT_SHORT_UC}} MEETING</b></p>{{BLANK_LINE}}
      <p><b>To,</b><br><b>Members of Committee,</b><br><b>{{COMPANY}}</b><br>{{REGD_OFFICE}}</p>{{BLANK_LINE}}
      <p>Dear Ma&rsquo;am/ Sir(s),</p>{{BLANK_LINE}}
      <p style="text-align:justify">Kindly take note that the <b>{{MEETING_NO}}</b> Meeting of the {{CMT_FULL}} of the Company <b>{{COMPANY}}</b> will be convened on <b>{{DAY}}, {{DATE_ORDINAL}}</b>, at <b>IST {{CMT_TIME_HRS}} Hours</b> {{CMT_VENUE_PHRASE}} to transact the following business agendas:</p>{{BLANK_LINE}}
      <ol>{{CMT_BUSINESS_LIST}}</ol>{{BLANK_LINE}}
      <p style="text-align:justify">Further, the {{CMT_SHORT}} Members of the Company have an option to attend this Meeting virtually via Audio and Video Conferencing. Any Member who wishes to attend this meeting via Audio Visual means has to inform the Company within 48 hours before the start of the meeting and the link for attending the meeting shall be sent to the Member&rsquo;s registered email.</p>{{BLANK_LINE}}
      <p>Kindly make it convenient to attend the meeting.</p>{{BLANK_LINE}}
      <p><b>For and on Behalf of</b><br><b>{{COMPANY}}</b></p>{{BLANK_LINE}}{{BLANK_LINE}}
      <p><b>{{CMT_SIGN_NAME}}</b><br><b>{{CMT_SIGN_DESIG}}</b><br><b>DIN: {{CMT_SIGN_DIN}}</b>{{CMT_SIGN_ADDR}}</p>{{BLANK_LINE}}
      <p><b>Date: {{CMT_DOT_DATE}}</b><br><b>Place: {{PLACE}}</b></p>{{BLANK_LINE}}
      <p><b>Encl: Notes to Agenda for the {{CMT_SHORT}} Meeting dated {{DATE_ORDINAL}}</b></p>
      <hr>
      <p class="doc-center"><b>NOTES TO AGENDA</b></p>{{BLANK_LINE}}
      {{CMT_NOTES_TO_AGENDA}}""",
    "cmt_minutes": """<p style="text-align:justify"><b>MINUTES OF THE {{MEETING_NO}} {{CMT_HEAD_NAME}} MEETING OF {{COMPANY_UC}} HELD ON {{CMT_DAY_PHRASE_UC}}, {{CMT_VENUE_PHRASE_UC}} AT IST {{CMT_TIME_HRS}} HOURS AND CONCLUDED AT IST {{CMT_END_HRS}} HOURS</b></p>{{BLANK_LINE}}
      {{CMT_MINUTES_BODY}}{{BLANK_LINE}}
      <p style="text-align:right"><b>{{CMT_CHAIR_NAME}}</b><br><b>Chairman</b><br><b>DIN: {{CMT_CHAIR_DIN}}</b></p>{{BLANK_LINE}}
      <p><b>Date of signing the Minutes:</b></p>
      <p><b>Place of signing:</b></p>{{BLANK_LINE}}
      <p><b>Date of placing Minutes in the Minutes Book:</b></p>""",
    "cmt_attendance": """<p style="text-align:justify"><b>REGISTER OF ATTENDANCE OF THE {{MEETING_NO}} MEETING OF THE {{CMT_HEAD_NAME}} OF {{COMPANY_UC}} HELD ON {{CMT_DAY_PHRASE_UC}} {{CMT_VENUE_PHRASE_UC}}</b></p>{{BLANK_LINE}}
      <p><b>Time of Commencement of Meeting: {{CMT_TIME_HRS}} HOURS</b></p>
      <p><b>Time of Conclusion of Meeting: {{CMT_END_HRS}} HOURS</b></p>{{BLANK_LINE}}
      {{CMT_MEMBER_TABLE}}{{BLANK_LINE}}
      <p><b>For and on Behalf of the Board of Directors of</b><br><b>{{COMPANY}}</b></p>{{BLANK_LINE}}{{BLANK_LINE}}
      <p><b>{{CMT_CHAIR_NAME}}</b><br><b>Chairman</b><br><b>DIN:</b> {{CMT_CHAIR_DIN}}</p>""",
    "cmt_ack_notice": """<p style="text-align:justify"><b>ACKNOWLEDGEMENT FOR THE RECEIPT OF NOTICE AND AGENDA OF {{MEETING_NO}} MEETING OF THE {{CMT_HEAD_NAME}} OF {{COMPANY_UC}} TO BE HELD ON {{CMT_DAY_PHRASE_UC}} AT IST {{CMT_TIME_HRS}} HOURS {{CMT_VENUE_PHRASE_UC}}</b></p>{{BLANK_LINE}}
      {{CMT_ACK_NOTICE_TABLE}}""",
    "cmt_ack_draft_minutes": """<p style="text-align:justify"><b>ACKNOWLEDGEMENT FOR THE RECEIPT OF DRAFT OF THE MINUTES OF {{MEETING_NO}} MEETING OF THE {{CMT_HEAD_NAME}} OF {{COMPANY_UC}} HELD ON {{CMT_DAY_PHRASE_UC}} AT IST {{CMT_TIME_HRS}} HOURS {{CMT_VENUE_PHRASE_UC}}</b></p>
      <p style="text-align:justify"><b>WE CONFIRM THAT WE DO NOT HAVE ANY COMMENTS ON THE SAME</b></p>{{BLANK_LINE}}
      {{CMT_ACK_DRAFT_TABLE}}""",
    "cmt_ack_signed_minutes": """<p style="text-align:justify"><b>ACKNOWLEDGEMENT FOR THE RECEIPT OF SIGNED MINUTES OF {{MEETING_NO}} MEETING OF THE {{CMT_HEAD_NAME}} OF {{COMPANY_UC}} HELD ON {{CMT_DAY_PHRASE_UC}} AT IST {{CMT_TIME_HRS}} HOURS {{CMT_VENUE_PHRASE_UC}}</b></p>{{BLANK_LINE}}
      {{CMT_ACK_SIGNED_TABLE}}""",
    "cmt_shorter_consent": "{{CMT_SHORTER_CONSENTS}}",
}


def doc_tokens(d: Drafter, m: dict, *, director_id=None) -> dict:
    """docTokens(c, m): every value is markup-safe HTML (escaped text or generated markup)."""
    c = d.c
    regd = d.regd_of(m)
    shorter = bool(m.get("shorterNotice"))
    cmt = d.is_cmt(m)
    items = d.ctc_resolution_items(m)
    sig = d.cmt_signatory(m) if cmt else None
    chair = d.cmt_chair(m) if cmt else {}
    t = {
        "COMPANY": esc(c.get("name") or BLANK), "COMPANY_UC": esc((c.get("name") or "").upper()),
        "COMPANY_TC": esc(format_if_monocase(c.get("name") or "")), "CIN": esc(c.get("cin") or "________"),
        "MEETING_NO": esc(m.get("number") or BLANK), "DAY": esc(day_name(m.get("date"))),
        "DATE_LONG": esc(fmt_date_long(m.get("date"))), "DATE_ORDINAL": esc(fmt_date_ordinal(m.get("date"))),
        "TIME": esc(fmt_time(m.get("startTime"))), "END_TIME": esc(fmt_time(m.get("endTime")) if m.get("endTime") else "____"),
        "START_UC": esc((m.get("startTime") or "____").upper()), "END_UC": esc((m.get("endTime") or "____").upper()),
        "VENUE": esc((m.get("venue") or regd) if m.get("mode") == "Physical" else regd), "REGD_OFFICE": esc(regd),
        "PLACE": esc(d.place), "NOTICE_DATE": esc(fmt_date_long(m.get("noticeDate") or m.get("date"))),
        "MODE_VENUE_CLAUSE": d.mode_venue_clause(m), "MINUTES_VENUE": d.minutes_venue(m),
        "NOTICE_HEAD": esc(f"Notice: Convening the {m.get('number') or BLANK} Board Meeting"),
        "NOTICE_LEAD": "SHORTER NOTICE" if shorter else "NOTICE", "MAIL": esc(c.get("email") or "____________"),
        "SHORTER_INLINE": " at shorter notice" if shorter else "",
        "SHORTER_LINE": ("<p>This Notice is being issued at <b>shorter notice</b> in accordance with the proviso to Section 173(3) of the Companies Act, 2013, with the consent of the requisite number of Directors.</p>"
                         if shorter else ""),
        "BUSINESS_LIST": d.business_list(m), "NOTES_TO_AGENDA": d.agenda_notes_table(m), "SIGNATORY": d.notice_signatory(m),
        "MINUTES_BODY": d.minutes_body(m), "ATTENDANCE_TABLE": d.attendance_table(m),
        "CTC_BLOCKS": (BLANK_P + BLANK_P).join(d.ctc_res_block(m, a) for a in items) if items else "",
        "CTC_SIGNATORY": d.ctc_signatory(m), "CTC_HEAD": f'<p style="{CTC_IND}text-align:justify"><b>{d.ctc_head_html(m)}</b></p>',
        "SHORTER_CONSENTS": d.gen_shorter_consent(m, director_id) if not cmt else "",
        "BLANK_LINE": BLANK_P,
    }
    if cmt:
        t.update({
            "CMT_NAME": esc(d.cmt_name(m)), "CMT_SHORT": esc(d.cmt_short_name(m)), "CMT_SHORT_UC": esc(d.cmt_short_name(m).upper()),
            "CMT_HEAD_NAME": esc(d.cmt_head_name(m)), "CMT_FULL": d.cmt_full(m) if d.is_csr_cmt(m) else esc(d.cmt_name(m)),
            "CMT_DAY_PHRASE": esc(d.cmt_day_phrase(m.get("date"))), "CMT_DAY_PHRASE_UC": esc(d.cmt_day_phrase(m.get("date")).upper()),
            "CMT_TIME_HRS": esc(d.cmt_time_hrs(m.get("startTime"))), "CMT_END_HRS": esc(d.cmt_end_hrs(m)),
            "CMT_VENUE_PHRASE": d.cmt_venue_phrase(m), "CMT_VENUE_PHRASE_UC": d.cmt_venue_phrase(m, True),
            "CMT_DOT_DATE": esc(d.cmt_dot_date(m.get("noticeDate") or m.get("date"))),
            "CMT_SIGN_NAME": esc(person_name(sig["name"])), "CMT_SIGN_DESIG": esc(sig["desig"]), "CMT_SIGN_DIN": esc(sig["din"]),
            "CMT_SIGN_ADDR": f"<br><b>Address:</b> {esc(sig['addr'])}" if sig["addr"] else "",
            "CMT_CHAIR_NAME": esc(person_name(chair.get("name")) or BLANK), "CMT_CHAIR_DIN": esc(chair.get("din") or "________"),
            "CMT_BUSINESS_LIST": d.cmt_business_list(m), "CMT_NOTES_TO_AGENDA": d.cmt_notes_to_agenda(m),
            "CMT_MINUTES_BODY": d.cmt_minutes_body(m), "CMT_MEMBER_TABLE": d.cmt_member_table(m),
            "CMT_ACK_NOTICE_TABLE": d.cmt_ack_table(m, "Date of receipt of notice and agenda", director_id),
            "CMT_ACK_DRAFT_TABLE": d.cmt_ack_table(m, "Date of receipt of draft of the Minutes", director_id),
            "CMT_ACK_SIGNED_TABLE": d.cmt_ack_table(m, "Date of receipt of signed Minutes", director_id),
            "CMT_SHORTER_CONSENTS": d.gen_cmt_shorter_consent(m, director_id),
        })
    return t


def render_doc_template(tmpl: str, tokens: dict) -> str:
    return re.sub(r"\{\{(\w+)\}\}", lambda mm: tokens[mm[1]] if tokens.get(mm[1]) is not None else mm[0], str(tmpl))


def template_key(kind: str, cmt: bool) -> str:
    return f"cmt_{kind}" if cmt else kind


def document_html(d: Drafter, kind: str, m: dict, *, agenda_id=None, director_id=None) -> str:
    """What the client's Drafting tab produces for a document (genDoc): its default template when it has one,
    else the built-in generator. A CTC for one resolution and the Notes to Agenda always come from the generator."""
    if kind == "ctc" and agenda_id is not None:
        return d.generate("ctc", m, agenda_id=agenda_id)
    key = template_key(kind, d.is_cmt(m))
    tmpl = DEFAULT_TEMPLATES.get(key)
    if tmpl and kind != "agenda":
        return render_doc_template(tmpl, doc_tokens(d, m, director_id=director_id))
    return d.generate(kind, m, agenda_id=agenda_id, director_id=director_id)


def plain(value: str) -> str:
    """An inline token's markup -> the plain text a docxtpl template receives (docxtpl escapes it itself)."""
    t = re.sub(r"<br\s*/?>", "\n", str(value or ""))
    return _html.unescape(re.sub(r"<[^>]+>", "", t))
