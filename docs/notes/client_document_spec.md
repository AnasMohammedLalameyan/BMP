# Client document specification (Board Meeting drafting)

Source: `Files_shared_by_bmp/supporting files/app.js`, sections 9 (document generators), 9-A (committee meetings) and
10 (drafting / export); the client's README is out of date and was not used. Each document below lists its sections in
order, the standard-wording keys it reads (`DEFAULT_WORDING`, editable under Document settings) and the fill-in tokens
of its default template (`DEFAULT_DOC_TEMPLATES`, `docTokens`). The Python port is `app/drafting/generators.py` and
`app/drafting/tokens.py`; `tests/drafting/test_golden.py` checks it against the client's own functions run on the same
data (`tests/drafting/tools/client_golden.js`).

Common rules (all documents)

* Dates: `DATE_LONG` "08 July 2026" (`fmtDateLong`), `DATE_ORDINAL` "8th July 2026" (`fmtDateOrdinal`), `DAY` "Wednesday".
* Times are the time-picker form "11:00 A.M."; committee documents use the 24-hour "IST 9:45 Hours" form (`cmtTimeHrs`).
* Venue: Physical = the venue, or the registered office when blank / "regd"; VC = "deemed venue being the Registered
  Office"; Hybrid = "Video Conferencing (hybrid mode)" (`modeVenueClause`, `ctcVenuePhrase`, `cmtVenuePhrase`).
* Names in sentences are re-cased only when typed all-caps / all-lower (`personName`, `formatIfMonocase`).
* Directors = board directors only for strength, quorum and attendance sheets (`isBoardDirector`: designation contains
  "director" / "designated partner", or blank); KMPs appear "In attendance" in Minutes.
* Quorum: one-third of the board directors or two, whichever is higher (`quorum`); committee: the Board's stipulation,
  else all members (`cmtQuorum`).
* Previous meeting: the latest earlier meeting of the same series (Board, or the same committee) (`bmDates`).
* First Board meeting of the FY: ranked by sequence number, date, creation, id - exactly one per year (`isFirstBMofFY`).
* Routine items are recognised by title (`routineKind`: chair, quorum, leave, minutes, cmtminutes, acknotice, circular,
  disclosure, anyother) and carry fixed wording; business items carry their own Notice / Minutes preamble and resolution.
* Letterhead: Notice, Notes to Agenda and Attendance Sheet only - never Minutes, Consents or CTCs (`useLetterhead`).
* Typography: 11 pt Times New Roman, line spacing 1.5, paragraphs without spacing, blank paragraphs between blocks,
  tables with single black borders (`defaultDocSettings`, `wordInline`).

## 1. Notice & Agenda (`notice`) - `genNotice`, template `notice`

1. `Date: {{NOTICE_DATE}}`
2. Addressee: To, The Board of Directors, `{{COMPANY_UC}}`, `{{REGD_OFFICE}}`
3. Heading `{{NOTICE_HEAD}}` = "Notice: Convening the {number} Board Meeting" (centred, bold)
4. "`{{NOTICE_LEAD}}` is hereby given that the `{{MEETING_NO}}` Meeting of the Board of Directors of `{{COMPANY_TC}}` is to
   be held on **`{{DAY}}`, `{{DATE_LONG}}`** at **`{{TIME}}` (IST)** `{{MODE_VENUE_CLAUSE}}`, to transact the following business:"
   (`NOTICE_LEAD` = NOTICE / SHORTER NOTICE)
5. `{{BUSINESS_LIST}}` - numbered agenda titles
6. Video-conference and leave paragraph with `{{MAIL}}` twice
7. `{{SIGNATORY}}` - For COMPANY; signatory name, designation (DIN), address (`noticeSignatory`: typed signatory, else
   chairperson, else first director)
8. Rule, "DETAILED NOTES TO AGENDA", `{{NOTES_TO_AGENDA}}` - table "Agenda Number | Agenda Points"; each row
   "Agenda Point NN", TITLE IN CAPITALS, preamble paragraphs, then: business item -> "The Board may, if thought fit, pass
   the following resolution with or without modification:" + resolution + tables; disclosure item at the first BM of
   the FY -> the disclosure resolution; circular item -> each circular resolution "CIRCULAR RESOLUTION – ref DATED
   (DATE) – SUBJECT" + "The following resolution was passed by circulation unanimously / by majority on {date}:".

Wording keys: `notice.chair`, `notice.quorum`, `notice.leave`, `notice.circular`, `notice.disclosure`, `notice.anyother`
(the minutes-of-previous-meeting notes are built with the previous meeting's date), `disclosureResolution`.

## 2. Notes to Agenda (`agenda`) - `genAgenda`

1. "DETAILED NOTES TO AGENDA" (centred, bold)
2. "{number} Meeting of the Board of Directors of **{company}** to be held on {day}, {date long} at {time} (IST)", rule
3. The Notes-to-Agenda table as in the Notice.
No default template in the client; ours is a single block `{{p AGENDA_BODY }}`. Same wording keys as the Notice.

## 3. Attendance Sheet (`attendance`) - `genAttendance`, template `attendance`

1. `{{COMPANY_UC}}`, `CIN: {{CIN}}`, "ATTENDANCE SHEET", "`{{MEETING_NO}}` MEETING OF BOARD OF DIRECTORS" (centred)
2. Venue / Date / Time lines (`{{VENUE}}`, `{{DATE_LONG}}`, `{{TIME}}`)
3. `{{ATTENDANCE_TABLE}}` - Sl. No. | Name of the Director | Signature (board directors only; "Attended via video
   conferencing" in the signature cell when not physical)
4. `Place: {{PLACE}}`, `Date: {{DATE_LONG}}`, "Authenticated by Chairperson"
No wording keys.

## 4. Minutes (`minutes`) - `genMinutes`, `minutesBody`, template `minutes`

1. Heading: "MINUTES OF THE `{{MEETING_NO}}` MEETING OF THE BOARD OF DIRECTORS OF `{{COMPANY_UC}}` ("COMPANY") HELD ON
   `{{DAY}}`, `{{DATE_ORDINAL}}` `{{MINUTES_VENUE}}`." (the client's template keeps the day/date in mixed case; its raw
   generator capitalises them - the template is what the client's Drafting tab produces)
2. CALLED AT / COMMENCED AT / CONCLUDED AT (`{{START_UC}}`, `{{END_UC}}`)
3. `{{MINUTES_BODY}}`:
   * DIRECTORS PRESENT table (Name | Designation | Mode of Presence | Location); IN ATTENDANCE table for KMPs and invitees
   * 1. APPOINTMENT OF THE CHAIRPERSON OF THE MEETING (physical / VC roll-call wording), 2. QUORUM (`minutes.quorum`),
     3. LEAVE OF ABSENCE (names on leave, or "All the members of the Board being present…")
   * each other agenda item, numbered: TITLE, preamble (minutes preamble), then for business items the lead-in
     (`minutes.leadIn`) and the resolution (or "RESOLVED THAT ____" placeholder), tables; disclosure item at the first BM
     -> its own lead-in and `disclosureResolution`; circular item -> the circular resolutions
   * VOTE OF THANKS (`minutes.voteOfThanks`)
4. Date of entry / date of signing lines; Place `{{PLACE}}` | CHAIRPERSON (borderless table)
Wording keys: `minutes.quorum`, `minutes.circular`, `minutes.disclosure`, `minutes.leadIn`, `minutes.voteOfThanks`,
`disclosureResolution` (and any `minutes.*` override of a routine item).

## 5. Shorter-Notice Consent (`shorter_consent`) - `genShorterConsent`, template `shorter`

One page per director (we store one document per director). Heading "Consent of Director / For holding Board Meeting at
Shorter Notice / [Pursuant to Proviso of Section 173 (3) of the Companies Act, 2013]"; addressee; "I, {name}, Director of
{COMPANY}, hereby give my consent, … to hold the Board Meeting on **{day}, {date long}** at **{time} (IST)** {venue clause}
at a shorter notice."; Signature; Name (DIN); Date. Token `{{SHORTER_CONSENTS}}`. No wording keys.

## 6. Certified True Copy (`ctc`) - `genCTCFor`, `ctcHeadHtml`, `ctcResBlock`, `ctcSignatory`

One per resolution (business items, and the disclosure item at the first BM). Whole document bold, justified, indented
both sides: heading "CERTIFIED TRUE COPY OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS ("THE BOARD")
OF {COMPANY} ("THE COMPANY") HELD ON {DAY}, {DATE ORDINAL} AT {VENUE}."; subject (bold, underlined); the resolution, one
clause per paragraph; "//Certified True Copy//", "For and on behalf of the Board of", company, signatory (the Managing
Director if there is one, else signatory / chair / first director), designation, DIN, address. Template `ctc`:
`{{CTC_HEAD}}`, `{{CTC_BLOCKS}}` (all resolutions), `{{CTC_SIGNATORY}}`. Wording key: `disclosureResolution`.

## Committee documents (Audit, NRC, SRC, CSR, RMC) - section 9-A

The client marks this wording as a PLACEHOLDER house format to be replaced by the firm's committee templates. It is ported
as it is (listed in docs/WORK_LOG.md). The CSR Committee reads "CSR Committee" / "CORPORATE SOCIAL RESPONSIBILITY (CSR)
COMMITTEE"; other committees use their name. Members = the committee's members (else the board directors); chair = the
meeting's chair unless absent, else the committee chair, else the first member present (`cmtChair`).

* Notice (`genCmtNotice`, `cmt_notice`): "NOTICE / SHORTER NOTICE OF {SHORT} MEETING"; To, Members of Committee; "Kindly
  take note that the **{number}** Meeting of the {full name} … will be convened on **{day}, {date ordinal}**, at **IST
  {hh:mm} Hours** {venue phrase} to transact the following business agendas:"; list (each ends with a full stop);
  audio-visual paragraph; signatory; "Date: dd.mm.yyyy", Place; "Encl: Notes to Agenda…"; NOTES TO AGENDA with
  "Agenda Item No. NN: Title:" headings, preamble, tables, then "The Committee to consider the same and pass the following
  resolution with or without modification(s):" (omitted when the preamble already ends so) and the resolution.
* Notes to Agenda (`genCmtAgenda`).
* Register of Attendance (`genCmtAttendance`, `cmt_attendance`): heading with "Friday, the 08th day of May 2026" phrase;
  commencement / conclusion "HH:MM HOURS"; table Name of Directors | DIN | Signature; For and on Behalf of the Board…;
  Chairman, DIN, address.
* Minutes (`genCmtMinutes`, `cmt_minutes`): heading; MEMBER'S PRESENT (n. Name — Chairman/Member); IN ATTENDANCE;
  1. CHAIRMAN, 2. LEAVE OF ABSENCE, 3. QUORUM, then items (previous minutes -> "NOTING OF MINUTES OF THE PREVIOUS MEETING
  OF {SHORT}", acknowledgement of notice), business items with "After due discussion, the Committee passed the following
  resolution unanimously:"; VOTE OF THANKS (two paragraphs); Chairman, DIN; signing / placing lines.
* Shorter-Notice Consent (`genCmtShorterConsent`): "Consent of Committee Member", per member.
* CTC (`genCmtCTC`): "CERTIFIED TRUE COPY OF EXTRACT OF THE MINUTES OF THE … MEETING OF THE {COMMITTEE} …:"; rule; title;
  resolution; signatory.

## 7-9. Acknowledgements (committee only)

`genCmtAckNotice` / `genCmtAckDraftMinutes` / `genCmtAckSignedMinutes` (templates `cmt_ackNotice`, `cmt_ackDraft`,
`cmt_ackSigned`): heading "ACKNOWLEDGEMENT FOR THE RECEIPT OF NOTICE AND AGENDA / DRAFT OF THE MINUTES / SIGNED MINUTES OF
{number} MEETING OF THE {COMMITTEE} OF {COMPANY} TO BE HELD / HELD ON {day phrase} AT IST {hh:mm} HOURS {venue}"; the
draft-minutes one adds "WE CONFIRM THAT WE DO NOT HAVE ANY COMMENTS ON THE SAME"; table S. No. | Member's Particulars
(name, DIN) | Date of receipt of … | Signature, one row per member. Tokens `{{CMT_ACK_NOTICE_TABLE}}`,
`{{CMT_ACK_DRAFT_TABLE}}`, `{{CMT_ACK_SIGNED_TABLE}}`. As in the client, one document per meeting lists every member.

## 10. Board Meeting pack (`pack`) - `generateBMPack`

The client downloads a ZIP of Word files (Notice, Notes to Agenda, Attendance, Shorter Notice Consent, Draft Minutes,
and for committees the three acknowledgements). As the plan asks, we join them into one Word file, each document a
section that keeps its own letterhead (or none): Notice & Agenda (which already contains the notes), Attendance,
Consents (when at shorter notice), Minutes, Acknowledgements. The latest version of each is used, else a fresh draft.

## Standard wording keys (DEFAULT_WORDING)

`notice.chair`, `notice.quorum`, `notice.leave`, `notice.circular`, `notice.disclosure`, `notice.anyother`,
`minutes.quorum`, `minutes.circular`, `minutes.disclosure`, `minutes.leadIn`, `minutes.voteOfThanks`,
`disclosureResolution`. An override replaces the built-in wording for that routine item in every meeting
(`wordingOverride` - the `notice.*` / `minutes.*` override of a routine kind wins over the generated text).
