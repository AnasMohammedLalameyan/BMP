Plan: Adding the Board Meeting Drafting Features to the BMP Compliance Platform
Nov 25, 2026 · 
Summary
This plan adds the client's Board Meeting drafting features to our Activities Dashboard in a setup phase and six build phases, about 10 weeks for one developer (estimate). It is written to be carried out by Claude Code, one phase per session.
• What gets added: the firm's meeting documents (Notice & Agenda, Attendance Sheet, Minutes, Shorter-Notice Consent, Certified True Copy, and three acknowledgements for committee meetings) with .docx and PDF export and a one-click Board Meeting pack; the 98-resolution library; standard and pre-AGM agenda items; letterheads, typography and firm-wide standard wording; the template tools; the Document Reviewer with maker–checker; circular-resolution import; MCA import; and a compliance calendar.
• Where: the Activities Dashboard only. The Database Dashboard gets no new screen, link or button.
• How: documents are generated on the server (FastAPI) as Word files, stored in core.document with version and hash, under the same row-level security and audit triggers as everything else.
• Editing (decided): users edit a generated .docx in Word and upload it back as a new version. There is no in-app text editor.
• Database: three additive migrations (016–018), archive-only, no change to existing columns.
• No data migration: the client's data file holds 0 clients and 0 meetings; only the resolution library is carried across.
Instructions for Claude Code
Read this section before any work; it applies to every phase.
Reference material (read only)
• Files_shared_by_bmp/index.html and Files_shared_by_bmp/supporting files/ are the client's working dashboard. Treat it as the functional specification: reproduce its behaviour and its document wording, not its code structure.
• Files_shared_by_bmp/supporting files/app.js (about 6,650 lines of plain JavaScript) holds every rule and every document's wording. The Reference map below names the functions to read for each feature. Find them by name; line numbers drift.
• Files_shared_by_bmp/supporting files/resolutions-master.js holds the 98 model resolutions as a JSON array assigned to window.RESOLUTION_DOCKET.
• Files_shared_by_bmp/supporting files/README.md is out of date. Where it disagrees with app.js, app.js is right.
• Ignore serve-bm.ps1, Start Board Meeting Server.cmd, bmms-data.json, bmms-data.json.rev, .claude/ and vendor/. We do not use the client's server, data file, login or browser libraries.
• Never modify, move or delete anything inside Files_shared_by_bmp/.
Rules
1.  UI changes go only in the Activities Dashboard: app/templates/activities_dashboard.html, app/static/scripts/activities-main.js and act-*.js files. Do not edit dashboard.html, main.js, sidebar.js, meetings.js, masterdata.js, companies.js or the NAV list in registry.py.
2.  Migrations are additive only, numbered from 016, archive instead of delete, with the audit trigger, row-level security and grants that 011_triggers_rls_grants.sql gives existing tables. Write the migration, show it, and wait for approval before running scripts/setup_db.py.
3.  Follow existing patterns: routers in app/routers/ registered in app/main.py, results through responses.py, errors through errors.py, access through access.py and deps.py, every query filtered by company.
4.  All document wording comes from the client's generator functions and DEFAULT_WORDING in app.js. Do not invent legal wording. Where the client marks wording as a placeholder (committee documents), port it as it is and flag it in the work log.
5.  One phase per session. At the end of a phase: run python -m pytest, update docs/DATA_DICTIONARY.md, docs/ERD.md, the Postman collection in docs/postman/ and docs/WORK_LOG.md, list what was done and what was not, then stop.
6.  AI stays optional: every feature must work with AI_ENABLED=false.
Guiding decisions
The client's app does everything in the browser with localStorage; we rebuild the same features on our server so they share one database, one permission model and one audit trail.
1.  Activities Dashboard only. All drafting screens live in activities_dashboard.html and the act-*.js scripts. Both dashboards share one API and database, so a letterhead or MCA import added from Activities also appears in the Database Dashboard's records, but nothing is added to that dashboard's interface.
2.  Word templates plus a context builder. Each document kind is a .docx template with fill-in tags (docxtpl on python-docx) and one Python function that gathers the meeting's data. Phase 1 builds the default templates with a script from the client's generator wording, using the client's token names from docTokens. Firm staff can later replace a template by uploading a new Word file. PDF comes from LibreOffice in headless mode.
3.  Editing happens in Word (decided). Structured changes go through the meeting form and Regenerate. Free-text changes: download the .docx, edit it in Word, upload it back as a new version.
4.  Reuse what exists. Meetings, agenda, attendance, directors, committees, circular resolutions and documents already live in core.meeting, core.meeting_agenda_item, core.meeting_attendance, core.directorship, core.committee, core.committee_member, core.circular_resolution and core.document. New tables only add what is missing.
5.  Committee meetings use our committee registers. The Activities Dashboard already has Audit, NRC, SRC, CSR and RMC registers. Committee documents, including the three acknowledgements, appear only on those registers.
6.  Firm-wide libraries are not company data. The resolution library, templates, typography and standard wording belong to the firm, so they are guarded in access.py: staff read, admin edit.
7.  Maker–checker uses our existing approvals. Send for review creates an ops.confirmation; a user with write access to that company approves or returns it. We keep per-company access levels rather than the client's five firm roles.
8.  Rules first, AI optional. Every feature works with AI_ENABLED=false. Where AI is on, it only suggests (preambles for imported resolutions, MCA fields a rule could not read), with today's masking.
Reference map
Each feature below names the functions in Files_shared_by_bmp/supporting files/app.js that define it, and where it lands in our project.
#
Feature
Read in client app.js
Our target (Activities Dashboard)
Phase
1
Shared document data and formats
docTokens, regdOf, fmtDateOrdinal, ordinal, ordinalMeeting, smartTitleCase, personName, presentDirectorList, meetingChair, modeVenueClause
app/drafting/context.py
1
2
Notice & Agenda with detailed notes
genNotice, genAgenda, agendaNotesTable, agendaSectionRef, noticeSignatory, splitNoticeAgenda
Documents panel on the meeting card
1
3
Attendance Sheet
genAttendance, attendanceTable
Documents panel
1
4
Minutes
genMinutes, minutesBody, resolutionParas, preambleParas
Documents panel
1
5
Shorter-Notice Consent (one per director)
genShorterConsent
Documents panel; Shorter notice tick box in the meeting form
1
6
Certified True Copy of resolutions
genCTC, genCTCFor, ctcResolutionItems, ctcHeadHtml, ctcSignatory, ctcResBlock
Documents panel
1
7
.docx / PDF export, letterhead
exportWord, docxBlob, injectDocxLetterhead, exportPDF, useLetterhead, extractLetterheadFromDocx
render.py, pdf.py; Letterhead screen
1
8
Board Meeting pack (all documents in one file)
generateBMPack
Pack button on the meeting card
1
9
Typography and standard wording
defaultDocSettings, DEFAULT_WORDING, wording, wordingOverride, openDocSettingsModal, openMasterWordingModal
Document settings screen (admin)
1
10
Resolution Master
preambleOf, allResolutions, searchResolutions, resById, resBodyToHtml, openResolutionEditModal, viewResolutions
Resolution Master screen
2
11
Import resolutions from Word / PDF / scans
extractResolutions, openImportResolutionsModal, parseResolutionBlocksRich
Resolution Master import
2
12
Insert resolution into an agenda item
openResolutionPicker, insertAgendaItem, insertChips
Search box on each agenda row in the meeting form
2
13
Standard agenda items and wording
routineKind, routinePreamble, addGeneralAgenda, isFirstBMofFY, disclosureResolution, agendaHasSimilar
Add standard items button in the meeting form
2
14
Pre-AGM agenda items
preAgmItems, addPreAgmAgenda, isCsrApplicable
Add pre-AGM items button
2
15
Resolution conflict warnings
detectResolutionConflicts
Warning strip in the meeting form
2
16
Circular resolutions import
parseCRfromText, parseCTC, openImportCTCModal, openCircularResolutionsModal, syncCRtoResolutionMaster
Import button on the register; saves to core.circular_resolution and the library
3
17
Committee documents
genCmtNotice, genCmtAgenda, genCmtAttendance, genCmtMinutes, genCmtShorterConsent, genCmtCTC, genCmtAckNotice, genCmtAckDraftMinutes, genCmtAckSignedMinutes, addCsrAgenda, addCommitteeGeneralAgenda, docTypesFor
Documents panel on committee registers
3
18
Use as template
detectDocIdentifiers, buildTemplatePairs, applyTemplate, detectDocKind, openTemplateModal, composeNoticeFromTemplate
Upload sample per document kind; review table
4
19
Update a pack (format-preserving replace)
docxReplace, replaceDocXml, meetingValues, buildMeetingPairs, openUpdatePackModal, applyPairs
Same review table
4
20
Document Templates
viewTemplates, openDocTemplateModal, renderDocTemplate, templateSampleContext
Document Templates screen (admin)
4
21
Document Reviewer
reviewDocument, findingsHTML, viewReviewer, showReviewModal
Document Reviewer screen; Review button per document
5
22
Versions and word-level diff
draftRec, pushVersion, wordDiff, openVersionCompare, versionReviewCard
Versions list and diff in the Documents panel
5
23
MCA master-data import
parseMcaMasterData, cleanMcaDirectorName, normaliseDesig
Import from MCA beside the company picker
6
24
Compliance calendar and deadlines
bmDates, calendarEvents, viewCalendar, upcomingDeadlines
Compliance Calendar screen; next-meeting-due chip
6
25
Time picker and saved venues
timePickerHTML, parseTime, fmtStdTime, venueList, saveKnownVenue
Meeting form
6
26
Search
globalSearch
Search box in the Activities top bar
6
Already in our project and not rebuilt: SS-1 checks (bmCompliance, cmtCompliance → our minutes_compliance.py), reading a past meeting from its minutes (parseMeetingFromDoc, extractAgendaItems → our Upload minutes to auto-fill), audit trail, notifications and OCR. Left out: the client's login, users screen, Reset all data and dark theme.
Database changes
Three new migrations follow 015_exchange_schema.sql; each is additive and gives every table with a company_id the standard audit trigger, row-level security and grants.
Migration
Tables / columns
Purpose
016_resolution_library.sql
core.model_resolution (title, category, kind, notice_preamble, minutes_preamble, body, source, is_builtin, copied_from_id, circular_resolution_id, search tsvector + GIN index)
Firm-wide library; editing a built-in saves an editable copy

core.meeting_agenda_item + item_type (Routine / Special), routine_kind, section_ref, resolution_id, notice_preamble, minutes_preamble, resolution_text
An agenda item keeps the text it was given, even if the library changes later
017_document_drafting.sql
core.doc_template (doc_kind, applies_to board / committee, document_id, version, is_active)
Active Word template per document kind

core.doc_settings (one firm row: font, size, line spacing, margin, signing place, wording jsonb of overrides keyed as DEFAULT_WORDING)
Typography and standard wording

core.company_letterhead (company_id, header and footer document_id)
Per-client letterhead

core.company_venue (company_id, venue)
Saved venues for the venue picker

core.meeting_document (meeting_id, company_id, doc_kind, directorship_id for consents and acknowledgements, version, document_id, status Draft / Under review / Approved / Signed, physical_copy_held, physical_location, template_id, review_findings jsonb)
Document register and version history

core.meeting + shorter_notice boolean
Drives the consent and the notice check
018_meeting_deadlines_view.sql
core.v_meeting_deadlines (notice due, draft minutes due, signing due, next meeting due)
Calendar and due-date chip; company-scoped like the other views
doc_kind values: notice, agenda, attendance, minutes, shorter_consent, ctc, ack_notice, ack_draft_minutes, ack_signed_minutes, pack.
Seed: core.document_type rows for each document kind and for letterhead images, and scripts/import_resolution_docket.py, which reads the JSON array in Files_shared_by_bmp/supporting files/resolutions-master.js and inserts the 98 resolutions as built-ins.
Backend
A new package app/drafting/ holds the drafting logic and three new routers expose it; existing routers only gain fields.
New modules
Module
What it does
Phase
drafting/context.py
One meeting's data for a template: company, registered office, directors in office on the date, attendance, chair, agenda with preambles and resolutions, ordinal dates, venue clause, quorum, signatory
1
drafting/wording.py
DEFAULT_WORDING ported from app.js, merged with the firm's overrides in core.doc_settings
1
drafting/build_templates.py
Script that writes the default .docx templates from the client's generator wording into app/drafting/templates/
1
drafting/render.py
Fills a template, adds the letterhead to Notice, Agenda and Attendance only, applies typography, saves to core.document with sha256 and version
1
drafting/pdf.py
.docx → PDF with LibreOffice headless; one conversion at a time, with a timeout
1
drafting/pack.py
Joins all of a meeting's documents into one Board Meeting pack .docx
1
drafting/resolutions.py
Library search (Postgres full-text), add / edit / copy, import from Word / PDF / scans through doc_formats.py and ocr.py, duplicate check by normalised title, firm-style preamble for imports
2
drafting/agenda_rules.py
Standard items, pre-AGM items, routine preambles, and conflict warnings, ported from routineKind, addGeneralAgenda, preAgmItems and detectResolutionConflicts
2
drafting/circular_import.py
Reads circular resolutions from a document into core.circular_resolution and the library
3
drafting/committee.py
Committee wording and the three acknowledgements, ported from the genCmt* functions
3
drafting/template_apply.py
Use as template: finds the old identifiers in an uploaded sample and proposes replacements
4
drafting/docx_replace.py
Find → replace inside .docx runs, so bold, tables and numbering survive
4
drafting/reviewer.py
Python port of reviewDocument plus our minutes_compliance.py checks, each finding with its SS-1 / section reference
5
drafting/versions.py
Word-level diff between two versions, as wordDiff
5
app/mca_import.py
Reads the MCA "View Company Master Data" PDF, as parseMcaMasterData
6
New endpoints (all under /api)
Router
Endpoints
drafting.py
GET /meetings/{id}/documents · POST /meetings/{id}/documents/{kind}/generate · POST /meetings/{id}/pack · GET /meeting-documents/{id}/download?format=docx|pdf · GET /meeting-documents/{id}/preview · POST /meeting-documents/{id}/upload-version · PATCH /meeting-documents/{id} · POST /meeting-documents/{id}/review · GET /meeting-documents/{id}/diff?from=&to= · POST /meeting-documents/{id}/send-for-review · POST /meeting-documents/{id}/apply-template · POST /meetings/{id}/agenda/standard-items · POST /meetings/{id}/agenda/pre-agm-items · GET /meetings/{id}/conflicts
resolutions.py
GET /resolutions?q=&category= · GET /resolutions/{id} · POST /resolutions · PATCH /resolutions/{id} · POST /resolutions/{id}/archive · POST /resolutions/import · POST /companies/{id}/circular-resolutions/import
doc_admin.py
GET/POST /doc-templates · GET/PUT /doc-settings (typography and wording) · GET/PUT /companies/{id}/letterhead · GET/POST /companies/{id}/venues · POST /companies/import-mca · GET /calendar?from=&to= · POST /review (standalone upload)
New dependencies: python-docx, docxtpl and mammoth (server-side preview as HTML) in requirements.txt. On the Ubuntu VM: libreoffice-writer and ttf-mscorefonts-installer (Times New Roman), added to deploy.md. On the Windows development PC: LibreOffice, with its path set by a new LIBREOFFICE_CMD setting.
Frontend
Every change is in the Activities Dashboard: register views gain a Documents panel, and a new Drafting group in its sidebar holds the new screens. Same Bootstrap theme and ES-module style as the existing act-*.js files.
Changes to existing Activities files
• Meeting card (act-register.js): a Documents panel listing the document kinds for that register (Board: Notice & Agenda, Attendance, Minutes, Shorter-Notice Consent per director, CTC; committees add the three acknowledgements per member). Each row: Generate / Regenerate, Preview, Download .docx, Download PDF, Upload edited version, Use as template, status, physical copy held, Review, Versions. Plus a Board Meeting pack button.
• Meeting form (act-form.js): Shorter notice tick box; hour : minute : AM/PM time picker; venue picker with saved venues; Add standard items and Add pre-AGM items buttons; on each agenda row a 🔍 Insert resolution search box, a Routine / Special type, and editable Notice preamble, Minutes preamble and resolution text; a conflict warning strip.
• Register header (act-compliance.js): a "Next meeting due by" chip beside the SS-1 chips; an Import circular resolutions button in the register actions.
• Top bar (activities_dashboard.html, activities-main.js): Import from MCA beside the company picker, and a search box across meetings and agenda text.
• Sidebar and routing (activities-main.js): a Drafting group under the eight registers in drawSidebar(), admin-only links hidden for other users, and route() extended so #/resolutions, #/reviewer, #/calendar, #/letterhead, #/templates and #/doc-settings open a drafting screen instead of a register.
New screens (new files in app/static/scripts/)
• act-documents.js — the Documents panel and its dialogs (upload version, use as template review table, versions and diff), used by act-register.js.
• act-resolutions.js — Resolution Master: search, category filter, view / copy, add, edit (a built-in becomes an editable copy), import.
• act-reviewer.js — Document Reviewer: upload any document or pick a generated one; findings grouped Fail / Warning / Note with the reference.
• act-calendar.js — Compliance Calendar: month grid across the companies the user can see.
• act-letterhead.js — Letterhead: header and footer images, or extracted from an uploaded .docx, for the company in the picker.
• act-doc-templates.js — Document Templates (admin): active template per kind, upload new version, download current, version history.
• act-doc-settings.js — Document settings (admin): typography and the standard-wording boxes.
• act-mca-import.js — Import from MCA dialog: upload, review fields and directors, save, then select the new company.
• act-circular-import.js — Import circular resolutions dialog.
Delivery phases
Do the phases in order, one per Claude Code session; each ends with its "Done when" checks and a stop for review. Weeks are estimates for one developer.
Phase 0 · Setup (week 1)
1.  Read Files_shared_by_bmp/supporting files/app.js sections 9 (document generators), 9-A (committees) and 10 (drafting / export), and write docs/notes/client_document_spec.md: for each document kind, its sections in order, its wording keys and its tokens.
2.  Add python-docx, docxtpl and mammoth to requirements.txt; add the LIBREOFFICE_CMD setting to app/config.py and .env.example; add the VM packages to deploy.md.
3.  Write migrations 016, 017 and 018 as in Database changes. Show them and wait for approval, then run them.
4.  Write scripts/import_resolution_docket.py and load the 98 resolutions.
Done when: migrations approved and applied; 98 rows in core.model_resolution; the spec note covers all ten document kinds; existing tests pass.
Phase 1 · Board documents and export (weeks 2–3)
1.  context.py, wording.py, build_templates.py, render.py, pdf.py, pack.py.
2.  Default templates for Notice & Agenda, Agenda, Attendance, Minutes, Shorter-Notice Consent and CTC.
3.  Router drafting.py (generate, download, preview, upload version, status, pack) and doc_admin.py (doc settings, letterhead, venues).
4.  Activities UI: Documents panel and pack button on Board meeting cards (act-documents.js), Shorter notice tick box, Letterhead and Document settings screens.
Done when: for a seeded Board meeting, all six documents generate as .docx and PDF; their wording matches the client's generator output for the same data; the letterhead appears on Notice, Agenda and Attendance only; a Word-edited upload becomes version 2; another company's user gets 404.
Phase 2 · Resolutions and agenda (weeks 4–5)
1.  resolutions.py module and router; agenda_rules.py.
2.  Activities UI: Resolution Master screen with import; Insert resolution on agenda rows; Routine / Special type and preamble fields; Add standard items; Add pre-AGM items; conflict warning strip.
Done when: keyword search finds library items; an inserted resolution carries both preambles into the Notice and the Minutes; standard items are not added twice; re-importing the docket adds nothing.
Phase 3 · Committees and circular resolutions (week 6)
1.  committee.py: committee versions of every document and the three acknowledgements, on the Audit, NRC, SRC, CSR and RMC registers.
2.  circular_import.py and the Import circular resolutions dialog; imported items feed the library and the "noting circular resolutions" agenda item.
Done when: a CSR committee meeting generates its notice, minutes and acknowledgements per member; placeholder wording is listed in the work log.
Phase 4 · Template tools (week 7)
1.  template_apply.py, docx_replace.py; review table dialog in act-documents.js.
2.  Document Templates screen with upload, download and versions.
Done when: a sample from another meeting is converted with every replacement shown before it is applied; bold, tables and numbering survive; a newly uploaded template is used on the next Generate.
Phase 5 · Review and maker–checker (week 8)
1.  reviewer.py with every rule from reviewDocument, plus minutes_compliance.py checks; Document Reviewer screen and per-document Review.
2.  versions.py, Versions and diff view, Send for review through ops.confirmation.
Done when: each reviewer rule has a passing and a failing test document; a checker can approve or return a document; the diff marks added and removed words.
Phase 6 · Extras and client UAT (weeks 9–10)
1.  mca_import.py and Import from MCA; v_meeting_deadlines, Compliance Calendar and next-meeting-due chip; time picker and saved venues; top-bar search.
2.  Update all docs; run the client UAT below.
Done when: a sample MCA PDF fills company and directors for review; the calendar shows notice, draft, signing and next-meeting dates; client UAT is signed off.
Testing and acceptance
Each phase's "Done when" checks are backed by tests; the final check is the firm drafting the same meeting in both apps.
• Unit tests (tests/drafting/): context builder, ordinal dates, quorum, wording overrides, standard and pre-AGM items, conflict rules, run-safe .docx replace, resolution import and duplicate check, every reviewer rule, MCA parser.
• Golden documents: for one seeded Board meeting and one CSR committee meeting, render each document and compare its extracted text and table structure with an approved copy in tests/drafting/fixtures/. Build the expected wording from the client's generator functions for the same meeting data.
• API tests: extend tests/api/test_isolation.py and tests/test_rls_isolation.py to every new table and endpoint (no access to another company's documents); extend tests/test_no_delete_and_audit.py (archive only, audit rows written).
• UI tests: Playwright checks on the Activities Dashboard for the Documents panel, Insert resolution and each Drafting screen, in a new tests/ui/test_activities_drafting.py. The existing Database Dashboard UI tests must pass unchanged, which confirms nothing moved there.
• Docs and tooling: Postman collection, DATA_DICTIONARY.md, ERD.md, FIELD_TRACEABILITY.md (rerun scripts/generate_traceability.py), UI_UAT_CHECKLIST.md, WORK_LOG.md.
• Client UAT: the firm drafts one Board meeting and one CSR committee meeting in both apps. Notice, Minutes, Attendance, Consents and CTC must match line for line, and PDF page breaks must look the same as Word.
Inputs needed and risks
The client's app.js already defines every document's wording, so work can start now; the samples below are for checking the output, not for building it.
From the client (before Phase 1 sign-off)
[ ] One finished Word copy of each document as the firm issues it today (Notice & Agenda, Attendance, Minutes, Shorter-Notice Consent, CTC), to compare against our output
[ ] The source docket "Private Company_Resolution Docket_CA,2013 1.docx", if they want the library reloaded from the original
[ ] The firm's own committee templates: their app marks committee wording as a placeholder
[ ] Letterhead images for one or two pilot clients
[ ] One or two sample MCA "View Company Master Data" PDFs
[ ] Who acts as checker for each client
Risks
Risk
Effect
Mitigation
Wording drifts while porting from app.js
Documents differ from the firm's format
Golden-document tests built from the client's generator output; client UAT
PDF from LibreOffice differs from Word (fonts, page breaks)
Documents look off in print
Microsoft core fonts on the VM; .docx stays the master file
Committee wording is a placeholder in the client's app
Committee documents need rework
Port as is, flag it, replace when the firm sends templates; templates are uploadable
MCA master-data layout changes
Import fills fewer fields
Every field shown for review; unread fields stay blank, never guessed
Poor scans in resolution or circular imports
Wrong or split items
OCR text flagged for review; nothing is saved without a person confirming