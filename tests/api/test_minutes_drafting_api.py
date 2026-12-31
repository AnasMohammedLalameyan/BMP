"""Board Meeting drafting (Activities Dashboard) end to end, against the throwaway test database.

Phase 1  documents generate as Word (and PDF when LibreOffice is installed), letterhead only on Notice / Agenda /
         Attendance, a Word-edited upload becomes version 2, another company's user gets 404, the pack.
Phase 2  98 docket resolutions load, search, insert into an agenda carries both preambles, standard items not added
         twice, re-loading the docket adds nothing, conflict warnings.
Phase 3  a CSR Committee meeting's notice, minutes and acknowledgements; circular resolutions imported feed the
         library and the noting item.
Phase 4  a new firm template is used on the next Generate; use-as-template shows every replacement before applying.
Phase 5  the reviewer, versions diff, maker-checker (the maker cannot approve).
Phase 6  MCA import, calendar and next-meeting-due, venues, search; standard wording overrides.
"""
import io
import json
import struct
import sys
import zlib
from pathlib import Path

import docx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

BRIGHT = 2                 # BrightMed: admin and manager can write, the client cannot see it


TRACKED = ("meeting", "meeting_attendance", "meeting_agenda_item", "director", "directorship", "directorship_role",
           "company", "committee", "committee_member", "circular_resolution")


@pytest.fixture(scope="module", autouse=True)
def tidy(admin, owner):
    """The test database is shared by the whole session and nothing is ever deleted: archive every row these tests
    created, so other tests' exact counts (directors, attendance, agenda) are unaffected."""
    first = {t: owner.execute(f"SELECT coalesce(max(id), 0) AS n FROM core.{t}").fetchone()["n"] for t in TRACKED}
    yield
    with owner.transaction():
        owner.execute("SELECT set_config('app.current_user_id', %s, true)", (str(admin.user["id"]),))
        for t in TRACKED:
            owner.execute(f"UPDATE core.{t} SET is_archived = true, archived_at = now() WHERE id > %s AND NOT is_archived", (first[t],))


@pytest.fixture(scope="module")
def library(owner, admin):
    from import_resolution_docket import load
    with owner.transaction():
        owner.execute("SELECT set_config('app.current_user_id', %s, true)", (str(admin.user["id"]),))
        first = load(owner)
    with owner.transaction():
        owner.execute("SELECT set_config('app.current_user_id', %s, true)", (str(admin.user["id"]),))
        second = load(owner)
    return first, second


def png(w=40, h=10):
    raw = b"".join(b"\x00" + b"\xff\x00\x00" * w for _ in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def roster(s, date, cid=BRIGHT):
    return s.ok(s.get(f"/minutes/roster?company_id={cid}&date={date}"))["roster"]


def make_board(s, date="2026-07-08", number="02/2026-27", **extra):
    r = roster(s, date)
    body = {"meeting_date": date, "notice_date": "2026-06-30", "meeting_time": "11:00 AM to 12:30 PM", "mode": "Physical",
            "meeting_number": number, "attendance": [{"directorship_id": x["directorship_id"], "attended": True} for x in r],
            "agenda": [{"text": "To open a current account with HDFC Bank Limited", "item_type": "Special",
                        "notice_preamble": "It is proposed to open a current account.",
                        "minutes_preamble": "The Chairperson informed the Board about the current account.",
                        "resolution_text": "RESOLVED THAT a current account be opened with HDFC Bank Limited."}], **extra}
    return s.ok(s.post(f"/minutes/board?company_id={BRIGHT}", body), 201)["meeting"]


def text_of(s, mdoc_id):
    r = s.get(f"/meeting-documents/{mdoc_id}/download?format=docx")
    assert r.status_code == 200, r.text[:300]
    from app.drafting.html_docx import docx_text
    d = docx.Document(io.BytesIO(r.content))
    return docx_text(d), d


def gen(s, mid, kind, status=201, **body):
    return s.ok(s.post(f"/meetings/{mid}/documents/{kind}/generate", body), status)["document"]


# ---------------------------------------------------------------- Phase 1
def test_board_documents_generate_and_carry_the_firm_wording(admin):
    m = make_board(admin)
    panel = admin.ok(admin.get(f"/meetings/{m['meeting_id']}/documents"))
    kinds = [d["doc_kind"] for d in panel["documents"]]
    assert kinds[:4] == ["notice", "agenda", "attendance", "minutes"] and "ctc" in kinds and "shorter_consent" not in kinds
    notice = gen(admin, m["meeting_id"], "notice")
    assert notice["version"] == 1 and notice["status"] == "Draft"
    t, _ = text_of(admin, notice["id"])
    assert "NOTICE is hereby given that the 02/2026-27 Meeting of the Board of Directors" in t
    assert "Wednesday, 08 July 2026" in t and "11:00 A.M. (IST)" in t and "DETAILED NOTES TO AGENDA" in t
    assert "It is proposed to open a current account." in t
    minutes = gen(admin, m["meeting_id"], "minutes")
    t, _ = text_of(admin, minutes["id"])
    assert "MINUTES OF THE 02/2026-27 MEETING OF THE BOARD OF DIRECTORS" in t and "HELD ON Wednesday, 8th July 2026" in t         # the client template (genDoc) keeps the date in mixed case
    assert "The Chairperson informed the Board about the current account." in t
    assert "The Board Members considered and approved the same by passing the following resolution unanimously:" in t
    for kind in ("agenda", "attendance"):
        gen(admin, m["meeting_id"], kind)
    item = next(d for d in panel["documents"] if d["doc_kind"] == "ctc")
    ctc = gen(admin, m["meeting_id"], "ctc", agenda_item_id=item["agenda_item_id"])
    t, _ = text_of(admin, ctc["id"])
    assert "CERTIFIED TRUE COPY OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS" in t and "//Certified True Copy//" in t


def test_shorter_notice_consent_one_per_director(admin):
    m = make_board(admin, "2026-08-20", "03/2026-27", shorter_notice=True, notice_date="2026-08-18", mode="Video conferencing")
    assert m["shorter_notice"] is True
    panel = admin.ok(admin.get(f"/meetings/{m['meeting_id']}/documents"))["documents"]
    consents = [d for d in panel if d["doc_kind"] == "shorter_consent"]
    assert consents and all(d["directorship_id"] for d in consents)
    doc = gen(admin, m["meeting_id"], "shorter_consent", directorship_id=consents[0]["directorship_id"])
    t, _ = text_of(admin, doc["id"])
    assert "Consent of Director" in t and t.count("Consent of Director") == 1 and "at a shorter notice" in t
    t, _ = text_of(admin, gen(admin, m["meeting_id"], "notice")["id"])
    assert "SHORTER NOTICE is hereby given" in t and "via Video Conferencing at the deemed venue" in t
    assert admin.post(f"/meetings/{m['meeting_id']}/documents/shorter_consent/generate", {}).status_code == 422


def test_letterhead_only_on_notice_agenda_attendance(admin):
    files = {"header": ("head.png", png(), "image/png"), "footer": ("foot.png", png(30, 6), "image/png")}
    lh = admin.ok(admin.http.put(f"/api/companies/{BRIGHT}/letterhead", files=files))
    assert lh["letterhead"]["header_document_id"] and lh["applies_to"] == ["agenda", "attendance", "notice"]
    assert admin.get(f"/companies/{BRIGHT}/letterhead/header").status_code == 200
    m = make_board(admin, "2026-09-10", "04/2026-27")
    for kind, want in (("notice", True), ("agenda", True), ("attendance", True), ("minutes", False)):
        _, d = text_of(admin, gen(admin, m["meeting_id"], kind)["id"])
        has = any("image" in rel.reltype for rel in d.sections[0].header.part.rels.values()) if not d.sections[0].header.is_linked_to_previous else False
        assert has is want, kind
    admin.ok(admin.http.put(f"/api/companies/{BRIGHT}/letterhead", data={"clear": "all"}))


def test_word_edited_upload_becomes_version_2_and_diff_marks_words(admin):
    m = make_board(admin, "2026-10-01", "05/2026-27")
    v1 = gen(admin, m["meeting_id"], "minutes")
    _, d = text_of(admin, v1["id"])
    d.add_paragraph("An extra sentence typed in Word.")
    buf = io.BytesIO()
    d.save(buf)
    v2 = admin.ok(admin.http.post(f"/api/meeting-documents/{v1['id']}/upload-version",
                                  files={"file": ("edited.docx", buf.getvalue(), "application/octet-stream")}), 201)["document"]
    assert v2["version"] == 2 and v2["origin"] == "uploaded"
    diff = admin.ok(admin.get(f"/meeting-documents/{v2['id']}/diff"))
    assert diff["added"] >= 5 and diff["removed"] == 0
    assert any(r["op"] == "ins" and "extra" in r["text"] for r in diff["runs"])
    slot = next(s for s in admin.ok(admin.get(f"/meetings/{m['meeting_id']}/documents"))["documents"] if s["doc_kind"] == "minutes")
    assert [v["version"] for v in slot["versions"]] == [1, 2] and slot["current"]["id"] == v2["id"]
    bad = admin.http.post(f"/api/meeting-documents/{v1['id']}/upload-version", files={"file": ("x.pdf", b"%PDF", "application/pdf")})
    assert bad.status_code == 422


def test_another_companys_user_gets_404(admin, client):
    m = make_board(admin, "2026-10-15", "06/2026-27")
    doc = gen(admin, m["meeting_id"], "notice")
    assert client.get(f"/meetings/{m['meeting_id']}/documents").status_code == 404
    assert client.get(f"/meeting-documents/{doc['id']}/download").status_code == 404
    assert client.get(f"/meeting-documents/{doc['id']}/preview").status_code == 404
    assert client.post(f"/meetings/{m['meeting_id']}/documents/notice/generate", {}).status_code == 404
    assert client.get(f"/companies/{BRIGHT}/letterhead").status_code == 404
    assert client.get("/resolutions").status_code == 403                 # the library is for staff


def test_preview_pdf_and_pack(admin):
    m = make_board(admin, "2026-11-05", "07/2026-27")
    doc = gen(admin, m["meeting_id"], "notice")
    pv = admin.ok(admin.get(f"/meeting-documents/{doc['id']}/preview"))
    assert "DETAILED NOTES TO AGENDA" in pv["html"] and "<script" not in pv["html"]
    r = admin.get(f"/meeting-documents/{doc['id']}/download?format=pdf")
    from app.drafting.pdf import find_command
    if find_command():
        assert r.status_code == 200 and r.content[:4] == b"%PDF"
    else:
        assert r.status_code == 503
    pack = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/pack"), 201)["document"]
    t, d = text_of(admin, pack["id"])
    assert "NOTICE is hereby given" in t and "ATTENDANCE SHEET" in t and "MINUTES OF THE" in t and len(d.sections) >= 3


def test_rls_and_archive_only_on_drafting_tables(owner, admin):
    """Every new company table carries the isolation policy; deletes are blocked (archive instead); writes are audited."""
    for t in ("meeting_document", "company_letterhead", "company_venue"):
        pol = owner.execute("SELECT 1 FROM pg_policies WHERE schemaname = 'core' AND tablename = %s AND policyname = 'bmp_app_company_isolation'", (t,)).fetchone()
        assert pol, t
    for t in ("model_resolution", "doc_template", "doc_settings", "meeting_document", "company_letterhead", "company_venue"):
        trg = {r["tgname"] for r in owner.execute("SELECT tgname FROM pg_trigger WHERE tgrelid = %s::regclass", (f"core.{t}",)).fetchall()}
        assert {"block_delete_trg", "block_truncate_trg", "audit_capture_trg"} <= trg, t
    n = owner.execute("SELECT count(*) AS n FROM audit.log WHERE table_name = 'meeting_document'").fetchone()["n"]
    assert n > 0
    with pytest.raises(Exception):
        with owner.transaction():
            owner.execute("SELECT set_config('app.current_user_id', '1', true)")
            owner.execute("DELETE FROM core.meeting_document")


# ---------------------------------------------------------------- Phase 2
def test_docket_loads_98_and_reloading_adds_nothing(library, admin):
    first, second = library
    assert first["added"]["docket"] in (98, 0) and second["added"] == {"docket": 0, "builtin": 0}
    res = admin.ok(admin.get("/resolutions?limit=200"))
    assert sum(1 for r in res["resolutions"] if r["source"] == "docket") == 98
    assert sum(1 for r in res["resolutions"] if r["source"] == "builtin") == 8


def test_search_insert_carries_both_preambles(library, admin):
    hits = admin.ok(admin.get("/resolutions?q=statutory auditor appointment"))["resolutions"]
    assert hits and "auditor" in hits[0]["title"].lower()
    assert admin.ok(admin.get("/resolutions?q=zzqqxx"))["resolutions"] == []
    item = admin.ok(admin.get(f"/resolutions/{hits[0]['id']}/agenda-item"))["item"]
    assert item["notice_preamble"] and item["minutes_preamble"] and item["notice_preamble"] != item["minutes_preamble"]
    m = make_board(admin, "2026-12-01", "08/2026-27", agenda=[item])
    notice, _ = text_of(admin, gen(admin, m["meeting_id"], "notice")["id"])
    minutes, _ = text_of(admin, gen(admin, m["meeting_id"], "minutes")["id"])
    first_line = lambda s: s.splitlines()[0][:80]                                      # noqa: E731
    assert first_line(item["notice_preamble"]) in notice and first_line(item["minutes_preamble"]) not in notice
    assert first_line(item["minutes_preamble"]) in minutes


def test_library_edit_of_a_builtin_saves_a_copy(library, admin, manager):
    r = admin.ok(admin.get("/resolutions?q=certificate incorporation"))["resolutions"][0]
    assert r["is_builtin"]
    out = admin.ok(admin.patch(f"/resolutions/{r['id']}", {"body": "RESOLVED THAT the firm's own wording applies."}))
    assert out["copied"] and out["resolution"]["copied_from_id"] == r["id"] and not out["resolution"]["is_builtin"]
    assert admin.ok(admin.get(f"/resolutions/{r['id']}"))["resolution"]["body"] != "RESOLVED THAT the firm's own wording applies."
    assert manager.patch(f"/resolutions/{r['id']}", {"body": "x"}).status_code == 403
    assert admin.post(f"/resolutions/{r['id']}/archive").status_code == 409
    assert admin.ok(admin.post(f"/resolutions/{out['resolution']['id']}/archive"))["archived"]


def test_resolution_import_reads_reviews_and_skips_duplicates(library, admin):
    text = ("1.1 To approve the opening of a branch office 5\n1.2 To approve a corporate guarantee 7\n"
            "1.1 To approve the opening of a branch office\nProposed Resolution: RESOLVED THAT the Company opens a branch office "
            "at Pune and the Directors be authorised to do all acts.\n"
            "1.2 To approve a corporate guarantee\nProposed Resolution: RESOLVED THAT a corporate guarantee of Rs. 1 crore be given.")
    read = admin.ok(admin.http.post("/api/resolutions/import", data={"text": text}))
    titles = [i["title"] for i in read["items"]]
    assert "To approve the opening of a branch office" in titles and all(i["notice_preamble"] for i in read["items"])
    saved = admin.ok(admin.post("/resolutions/import/save", {"items": read["items"]}), 201)
    assert len(saved["added"]) == 2
    again = admin.ok(admin.http.post("/api/resolutions/import", data={"text": text}))
    assert all(i["duplicate_of"] and not i["apply"] for i in again["items"])
    assert admin.ok(admin.post("/resolutions/import/save", {"items": [dict(i, apply=True) for i in again["items"]]}), 201)["added"] == []


def test_standard_and_pre_agm_items_are_not_added_twice(admin):
    body = {"company_id": BRIGHT, "register": "board", "meeting_date": "2026-05-20", "meeting_number": "01/2026-27", "agenda": []}
    one = admin.ok(admin.post("/meetings/0/agenda/standard-items", body))
    titles = [a["text"] for a in one["agenda"]]
    assert titles[0] == "To appoint the Chairperson of the meeting" and titles[-1].startswith("Any other matter")
    two = admin.ok(admin.post("/meetings/0/agenda/standard-items", dict(body, agenda=one["agenda"])))
    assert two["added"] == 0 and len(two["agenda"]) == len(one["agenda"])
    agm = admin.ok(admin.post("/meetings/0/agenda/pre-agm-items", dict(body, agenda=two["agenda"])))
    assert agm["added"] >= 6 and agm["agenda"][-1]["text"].startswith("Any other matter")
    assert not any("disclosure" in a["text"].lower() for a in agm["agenda"])
    assert admin.ok(admin.post("/meetings/0/agenda/pre-agm-items", dict(body, agenda=agm["agenda"])))["added"] == 0


def test_conflict_warnings(admin):
    agenda = [{"text": "To appoint Rahul Verma as Director", "item_type": "Special", "resolution_text": "RESOLVED THAT appointment of Rahul Verma (DIN: 01234567)"},
              {"text": "To note the resignation of Rahul Verma", "item_type": "Special", "resolution_text": "RESOLVED THAT resignation of Rahul Verma (DIN 01234567) is noted"}]
    w = admin.ok(admin.post("/meetings/0/conflicts", {"agenda": agenda}))["warnings"]
    assert any("appointment and a removal" in x for x in w) and any("DIN 01234567" in x for x in w)


# ---------------------------------------------------------------- Phase 3
@pytest.fixture(scope="module")
def csr_meeting(admin):
    r = roster(admin, "2026-05-08")
    k = admin.ok(admin.post("/entities/committee", {"company_id": BRIGHT, "name": "Corporate Social Responsibility Committee",
                                                     "constituted_on": "2020-04-01"}), 201)["row"]
    for i, x in enumerate(r[:3]):
        admin.ok(admin.post("/entities/committee_member", {"committee_id": k["id"], "directorship_id": x["directorship_id"],
                                                            "is_chairperson": i == 0, "start_date": "2020-04-01"}), 201)
    pack = admin.ok(admin.post("/meetings/0/agenda/standard-items", {"company_id": BRIGHT, "register": "csr", "agenda": []}))
    pack = admin.ok(admin.post("/meetings/0/agenda/csr-items", {"company_id": BRIGHT, "register": "csr", "agenda": pack["agenda"]}))
    body = {"meeting_date": "2026-05-08", "notice_date": "2026-04-30", "meeting_time": "09:45 AM to 10:30 AM", "mode": "Physical",
            "meeting_number": "01/2026-27", "agenda": pack["agenda"],
            "attendance": [{"directorship_id": x["directorship_id"], "attended": True} for x in r]}
    return admin.ok(admin.post(f"/minutes/csr?company_id={BRIGHT}", body), 201)["meeting"], k


def test_csr_committee_documents_and_acknowledgements(admin, csr_meeting, library):
    m, _ = csr_meeting
    titles = [a["text"] for a in m["agenda"]]
    assert titles[0] == "To elect the Chairman of the Meeting" and any("CSR budget" in t for t in titles)
    panel = admin.ok(admin.get(f"/meetings/{m['meeting_id']}/documents"))
    assert panel["meeting"]["committee"]
    kinds = {d["doc_kind"] for d in panel["documents"]}
    assert {"ack_notice", "ack_draft_minutes", "ack_signed_minutes"} <= kinds
    t, _ = text_of(admin, gen(admin, m["meeting_id"], "notice")["id"])
    assert "NOTICE OF CSR COMMITTEE MEETING" in t and "Corporate Social Responsibility (“CSR”) Committee" in t and "IST 9:45 Hours" in t
    t, _ = text_of(admin, gen(admin, m["meeting_id"], "minutes")["id"])
    assert "CORPORATE SOCIAL RESPONSIBILITY (CSR) COMMITTEE MEETING" in t and "MEMBER’S PRESENT" in t
    for kind, phrase in (("ack_notice", "RECEIPT OF NOTICE AND AGENDA"), ("ack_draft_minutes", "WE CONFIRM THAT WE DO NOT HAVE ANY COMMENTS"),
                         ("ack_signed_minutes", "RECEIPT OF SIGNED MINUTES")):
        t, d = text_of(admin, gen(admin, m["meeting_id"], kind)["id"])
        assert phrase in t and len(d.tables) == 1 and len(d.tables[0].rows) == 4      # header + three members
    board = make_board(admin, "2026-06-15", "09/2026-27")
    assert admin.post(f"/meetings/{board['meeting_id']}/documents/ack_notice/generate", {}).status_code == 422


def test_circular_resolutions_import_feeds_library_and_noting_item(admin, library):
    text = ("CIRCULAR RESOLUTION – 03/2026-27 DATED (16th June 2026) – APPROVAL OF THE QUARTERLY MIS "
            "\"RESOLVED THAT the MIS for the quarter ended 31st March 2026 be and is hereby noted.\" "
            "CIRCULAR RESOLUTION – 04/2026-27 DATED (20th June 2026) – OPENING OF A DEMAT ACCOUNT "
            "\"RESOLVED THAT a demat account be opened with NSDL.\" For BRIGHTMED PHARMA LIMITED")
    read = admin.ok(admin.http.post(f"/api/companies/{BRIGHT}/circular-resolutions/import", data={"text": text}))
    assert [r["ref"] for r in read["rows"]] == ["03/2026-27", "04/2026-27"]
    assert read["rows"][0]["date_iso"] == "2026-06-16" and "QUARTERLY MIS" in read["rows"][0]["subject"]
    assert "For BRIGHTMED" not in read["rows"][1]["resolution"]
    saved = admin.ok(admin.post(f"/companies/{BRIGHT}/circular-resolutions/import/save", {"rows": read["rows"]}), 201)
    assert len(saved["saved"]) == 2 and saved["saved"][0]["library_item"]["source"] == "circular"
    again = admin.ok(admin.post(f"/companies/{BRIGHT}/circular-resolutions/import/save", {"rows": read["rows"]}), 201)
    assert again["saved"] == [] and again["skipped"] == ["03/2026-27", "04/2026-27"]
    std = admin.ok(admin.post("/meetings/0/agenda/standard-items", {"company_id": BRIGHT, "register": "board",
                                                                     "meeting_date": "2026-07-01", "agenda": []}))
    m = make_board(admin, "2026-07-01", "10/2026-27", agenda=std["agenda"])
    t, _ = text_of(admin, gen(admin, m["meeting_id"], "notice")["id"])
    assert "CIRCULAR RESOLUTION – 03/2026-27 DATED (16TH JUNE 2026)" in t and "demat account" in t


# ---------------------------------------------------------------- Phase 4
def test_uploaded_template_is_used_on_next_generate(admin, manager):
    from app.drafting.build_templates import template_html
    from app.drafting.html_docx import html_to_docx_bytes
    tpl = html_to_docx_bytes("<p><b>FIRM TEMPLATE</b> for {{ COMPANY_UC }} on {{ DATE_LONG }}</p><p>{{p ATTENDANCE_TABLE }}</p>")
    assert "{{p ATTENDANCE_TABLE }}" in template_html("attendance")
    assert manager.http.post("/api/doc-templates", data={"doc_kind": "attendance"},
                             files={"file": ("t.docx", tpl, "application/octet-stream")}).status_code == 403
    bad = html_to_docx_bytes("<p>{{ NOT_A_TOKEN }}</p>")
    assert admin.http.post("/api/doc-templates", data={"doc_kind": "attendance"}, files={"file": ("b.docx", bad, "x")}).status_code == 422
    up = admin.ok(admin.http.post("/api/doc-templates", data={"doc_kind": "attendance", "applies_to": "board"},
                                  files={"file": ("firm attendance.docx", tpl, "application/octet-stream")}), 201)
    assert up["template"]["is_active"] and set(up["tokens_used"]) == {"COMPANY_UC", "DATE_LONG", "ATTENDANCE_TABLE"}
    m = make_board(admin, "2027-01-12", "11/2026-27")
    doc = gen(admin, m["meeting_id"], "attendance")
    t, d = text_of(admin, doc["id"])
    assert "FIRM TEMPLATE for BRIGHTMED" in t and "12 January 2027" in t and len(d.tables) == 1 and doc["template_id"] == up["template"]["id"]
    admin.ok(admin.post("/doc-templates/board/attendance/use-default"))
    t, _ = text_of(admin, gen(admin, m["meeting_id"], "attendance")["id"])
    assert "FIRM TEMPLATE" not in t and "ATTENDANCE SHEET" in t
    listing = admin.ok(admin.get("/doc-templates"))
    att = next(x for x in listing["templates"] if x["doc_kind"] == "attendance" and x["applies_to"] == "board")
    assert att["active"] is None and len(att["versions"]) == 1
    assert admin.get("/doc-templates/default/board/minutes/download").status_code == 200


def test_use_as_template_shows_replacements_then_keeps_formatting(admin):
    from app.drafting.html_docx import html_to_docx_bytes
    sample = html_to_docx_bytes("<p><b>OLDCO PRIVATE LIMITED</b></p><p>Meeting 05/2025-26 held on Monday, 3rd March 2025 at 10:30 A.M.</p>"
                                "<table><tr><td><b>OLDCO PRIVATE LIMITED</b></td></tr></table>")
    m = make_board(admin, "2027-02-10", "12/2026-27")
    doc = gen(admin, m["meeting_id"], "notice")
    prop = admin.ok(admin.http.post(f"/api/meeting-documents/{doc['id']}/apply-template",
                                    files={"file": ("old.docx", sample, "application/octet-stream")}))
    olds = {p["old"]: p for p in prop["pairs"]}
    assert "05/2025-26" in olds and olds["05/2025-26"]["new"] == "12/2026-27"
    assert olds["OLDCO PRIVATE LIMITED"]["found"] == 2 and olds["Monday"]["new"] == "Wednesday"
    out = admin.ok(admin.http.post(f"/api/meeting-documents/{doc['id']}/apply-template", data={"pairs": json.dumps(prop["pairs"])},
                                   files={"file": ("old.docx", sample, "application/octet-stream")}), 201)
    assert out["replacements"] >= 4 and out["document"]["origin"] == "template" and out["document"]["version"] == 2
    t, d = text_of(admin, out["document"]["id"])
    assert "OLDCO" not in t and "12/2026-27" in t
    assert d.paragraphs[0].runs[0].bold and d.tables[0].cell(0, 0).paragraphs[0].runs[0].bold


# ---------------------------------------------------------------- Phase 5
def test_reviewer_and_maker_checker(admin, manager):
    m = make_board(admin, "2027-03-03", "13/2026-27")
    doc = gen(admin, m["meeting_id"], "minutes")
    rv = admin.ok(admin.post(f"/meeting-documents/{doc['id']}/review"))
    titles = {f["title"] for f in rv["findings"]}
    assert "Minutes signing window" in titles and rv["summary"]["fail"] == 0
    assert all(f["level"] in ("fail", "warning", "note") and f["ref"] for f in rv["findings"])
    sent = manager.ok(manager.post(f"/meeting-documents/{doc['id']}/send-for-review"))
    assert sent["document"]["status"] == "Under review" and sent["confirmation"]["status"] == "pending"
    assert manager.post(f"/meeting-documents/{doc['id']}/decision", {"decision": "approve"}).status_code == 403
    admin.ok(admin.post(f"/meeting-documents/{doc['id']}/decision", {"decision": "return", "note": "Once more."}))
    admin.ok(admin.post(f"/meeting-documents/{doc['id']}/send-for-review"))
    assert manager.post(f"/meeting-documents/{doc['id']}/decision", {"decision": "return"}).status_code == 422
    queue = manager.ok(manager.get("/drafting/reviews"))["reviews"]
    assert any(r["id"] == doc["id"] for r in queue)
    back = manager.ok(manager.post(f"/meeting-documents/{doc['id']}/decision", {"decision": "return", "note": "Fix the venue."}))
    assert back["document"]["status"] == "Draft" and back["document"]["review_note"] == "Fix the venue."
    admin.ok(admin.post(f"/meeting-documents/{doc['id']}/send-for-review"))
    ok_ = manager.ok(manager.post(f"/meeting-documents/{doc['id']}/decision", {"decision": "approve"}))
    assert ok_["document"]["status"] == "Approved"
    signed = admin.ok(admin.patch(f"/meeting-documents/{doc['id']}", {"status": "Signed", "physical_copy_held": True,
                                                                      "physical_location": "Minutes book, shelf 2"}))
    assert signed["document"]["status"] == "Signed" and signed["document"]["physical_copy_held"]


def test_standalone_review_of_an_uploaded_document(admin):
    from app.drafting.html_docx import html_to_docx_bytes
    data = html_to_docx_bytes("<p>MINUTES OF THE MEETING held at ____ on TBD</p>")
    r = admin.ok(admin.http.post("/api/review", data={"company_id": str(BRIGHT)}, files={"file": ("m.docx", data, "x")}))
    titles = {f["title"] for f in r["findings"]}
    assert {"1 blank left to fill", "Placeholder text found", "CIN not found", "Quorum not recorded"} <= titles


# ---------------------------------------------------------------- Phase 6 and settings
def test_mca_import_reads_company_and_directors(admin):
    text = ("Company Master Data CIN U72900KA2019PTC123456 Company Name ACME ROBOTICS PRIVATE LIMITED ROC Name ROC Bangalore "
            "Registration Number 123456 Date of Incorporation 15/04/2019 Email Id info[at]acme[dot]in "
            "Registered Address NO 5, HOSUR ROAD, BENGALURU 560068 Class of Company Private Listed in Stock Exchange(s) (Y/N) No "
            "Authorised Capital(Rs) 1,00,000 Paid up Capital(Rs) 1,00,000 Director/Signatory Details "
            "Sr. No DIN/PAN Name Designation 1 01234567 RAVI KUMAR Director 2 07654321 ANITA SHARMA Managing Director")
    r = admin.ok(admin.http.post("/api/companies/import-mca", data={"text": text}))
    c = r["company"]
    assert c["cin"] == "U72900KA2019PTC123456" and c["name"] == "ACME ROBOTICS PRIVATE LIMITED" and c["email"] == "info@acme.in"
    assert c["date_of_incorporation"] == "2019-04-15" and c["category"] == "Private" and "Hosur Road" in c["registered_address"]
    assert [(d["name"], d["din"], d["designation"]) for d in r["directors"]] == [
        ("RAVI KUMAR", "01234567", "Director"), ("ANITA SHARMA", "07654321", "Managing Director")]
    saved = admin.ok(admin.post("/companies/import-mca/save", {"company": c, "directors": r["directors"]}), 201)
    assert len(saved["directors"]) == 2
    assert admin.ok(admin.get(f"/companies/{saved['company']['id']}/years"))


def test_calendar_next_meeting_due_venues_and_search(admin):
    m = make_board(admin, "2027-03-20", "14/2026-27", venue="Taj West End, Bengaluru")
    cal = admin.ok(admin.get(f"/calendar?company_id={BRIGHT}&from=2027-03-01&to=2027-07-31"))
    kinds = {e["kind"] for e in cal["events"] if e["meeting_id"] == m["meeting_id"]}
    assert {"meeting", "draft_minutes_due", "signing_due", "next_meeting_due"} <= kinds
    nxt = next(e for e in cal["events"] if e["kind"] == "next_meeting_due" and e["meeting_id"] == m["meeting_id"])
    assert str(nxt["date"]) == "2027-07-08"
    board = admin.ok(admin.get(f"/minutes/board?company_id={BRIGHT}&fy=2026-27"))
    assert board["next_meeting_due"]["due_by"] >= "2027-07-08"
    admin.ok(admin.post(f"/companies/{BRIGHT}/venues", {"venue": "Taj West End, Bengaluru"}))
    v = admin.ok(admin.get(f"/companies/{BRIGHT}/venues"))
    assert v["venues"].count("Taj West End, Bengaluru") == 1
    hits = admin.ok(admin.get("/drafting/search?q=hdfc"))["results"]
    assert any(h["meeting_id"] == m["meeting_id"] and h["register"] == "board" for h in hits)


def test_standard_wording_override_reaches_the_minutes(admin, manager):
    assert manager.http.put("/api/doc-settings", json={"signing_place": "Mumbai"}).status_code == 403
    s = admin.ok(admin.put("/doc-settings", {"signing_place": "Mysuru", "font_size": 12,
                                             "wording": {"minutes.voteOfThanks": "The meeting ended with thanks to the Chair.",
                                                         "notice.chair": "The members of the Board attending the meeting can amongst themselves appoint a chairperson to conduct the proceedings of the meeting."}}))
    custom = {w["key"] for w in s["wording"] if w["customised"]}
    assert custom == {"minutes.voteOfThanks"} and s["settings"]["signing_place"] == "Mysuru"
    m = make_board(admin, "2027-03-25", "15/2026-27")
    t, d = text_of(admin, gen(admin, m["meeting_id"], "minutes")["id"])
    assert "The meeting ended with thanks to the Chair." in t and "Place: Mysuru" in t
    assert d.styles["Normal"].font.size.pt == 12
    admin.ok(admin.put("/doc-settings", {"signing_place": "Bengaluru", "font_size": 11, "wording": {}}))


# ---------------------------------------------------------------- sending the notice (Draft notice on the card)
class FakeSMTP:
    sent: list = []

    def __init__(self, host, port, timeout=None):
        self.host = host

    def send_message(self, msg):
        FakeSMTP.sent.append(msg)

    def quit(self):
        pass


@pytest.fixture
def mailbox(app, monkeypatch, tmp_path):
    """A fake mail server, and AI switched off whatever the local .env says (sending must not need it)."""
    from app.drafting import dispatch
    from tests.ai.helpers import make_ai
    FakeSMTP.sent = []
    monkeypatch.setattr(dispatch, "SMTP", FakeSMTP)
    app.state.ai_settings = make_ai(tmp_path, enabled=False)
    yield FakeSMTP.sent
    app.state.ai_settings = None


def approve_notice(admin, manager, mid):
    doc = gen(admin, mid, "notice")
    admin.ok(admin.post(f"/meeting-documents/{doc['id']}/send-for-review"))
    manager.ok(manager.post(f"/meeting-documents/{doc['id']}/decision", {"decision": "approve"}))
    return doc


def send_body(prep, **extra):
    return {"approve": True, "cover": prep["cover"], "formats": prep["formats"], "include_forms": prep["include_forms"],
            "fingerprint": prep["fingerprint"], **extra}


def test_notice_send_needs_an_approved_notice_and_attaches_it(admin, manager, client, owner, mailbox):
    m = make_board(admin, "2027-04-21", "16/2027-28", notice_date=None)
    mid = m["meeting_id"]
    prep = admin.ok(admin.post(f"/meetings/{mid}/notice/prepare", {}))
    assert [b["code"] for b in prep["blocked"]] == ["no_notice"]
    gen(admin, mid, "notice")
    prep = admin.ok(admin.post(f"/meetings/{mid}/notice/prepare", {}))
    assert [b["code"] for b in prep["blocked"]] == ["not_approved"]
    assert admin.post(f"/meetings/{mid}/notice/send", send_body(prep)).status_code == 409
    doc = approve_notice(admin, manager, mid)                      # a new version (v2), approved
    prep = admin.ok(admin.post(f"/meetings/{mid}/notice/prepare", {"formats": ["pdf", "docx"]}))
    assert prep["blocked"] == [] and prep["notice"]["version"] == doc["version"] and prep["notice"]["status"] == "Approved"
    assert prep["cover_by"] == "standard" and "{recipient_name}" in prep["cover"]       # AI is off: standard wording
    assert prep["recipients"] and all("Notice & Agenda (PDF and Word)" in r["attachments"] for r in prep["recipients"])
    assert prep["sandbox"] is True and prep["recorded"] is True
    assert "Date and time: Wednesday, 21 April 2027 at 11:00 A.M. (IST)" in prep["summary"]
    assert client.post(f"/meetings/{mid}/notice/prepare", {}).status_code == 404
    assert admin.post(f"/meetings/{mid}/notice/send", send_body(prep, approve=False)).status_code == 422
    out = admin.ok(admin.post(f"/meetings/{mid}/notice/send", send_body(prep)))
    with_email = [r for r in prep["recipients"] if r["has_email"]]
    assert out["sent"] == len(with_email) and out["total"] == len(prep["recipients"]) and out["recorded"]
    assert out["notice_date_set"]                                                    # the meeting had no notice date
    msg = mailbox[0]
    names = [a.get_filename() for a in msg.iter_attachments()]
    assert any(n.endswith(".pdf") for n in names) and any(n.endswith(".docx") for n in names)
    assert msg["Subject"].startswith("Notice of Board Meeting - BrightMed") and "Dear " in msg.get_body(("plain",)).get_content()
    rows = owner.execute("SELECT status, meeting_document_id, attachments FROM core.notice_dispatch WHERE meeting_id = %s",
                         (mid,)).fetchall()
    assert len(rows) == len(prep["recipients"]) and {r["meeting_document_id"] for r in rows} == {prep["notice"]["id"]}
    assert all(any(a["doc_kind"] == "notice" for a in r["attachments"]) for r in rows if r["status"] == "sent")
    assert admin.post(f"/meetings/{mid}/notice/send", send_body(prep)).status_code == 409     # reviewed again before resending
    panel = admin.ok(admin.get(f"/meetings/{mid}/documents"))["documents"]
    sent = next(d for d in panel if d["doc_kind"] == "notice")["dispatch"]
    assert sent["sent"] == out["sent"] and sent["notice_version"] == prep["notice"]["version"]
    hist = admin.ok(admin.get(f"/meetings/{mid}/notice/dispatches"))["dispatches"]
    assert len(hist) == 1 and hist[0]["total"] == len(prep["recipients"])


def test_short_notice_must_be_acknowledged(admin, manager, mailbox):
    from datetime import date, timedelta
    day = (date.today() + timedelta(days=3)).isoformat()
    m = make_board(admin, day, "17/2027-28", notice_date=date.today().isoformat())
    approve_notice(admin, manager, m["meeting_id"])
    prep = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/prepare", {"formats": ["docx"]}))
    assert [w["code"] for w in prep["warnings"]] == ["short_notice"] and prep["warnings"][0]["needs_ack"]
    r = admin.post(f"/meetings/{m['meeting_id']}/notice/send", send_body(prep))
    assert r.status_code == 422 and "acknowledge_short_notice" in r.json()["error"]["fields"]
    assert admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/send", send_body(prep, acknowledge_short_notice=True)))["total"] > 0


def test_shorter_notice_sends_each_director_their_own_consent(admin, manager, mailbox):
    m = make_board(admin, "2027-05-12", "18/2027-28", shorter_notice=True, notice_date="2027-05-10")
    approve_notice(admin, manager, m["meeting_id"])
    prep = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/prepare", {"formats": ["docx"]}))
    assert prep["warnings"] == [] and prep["consents"]                              # shorter notice: no 7-day warning
    assert all("Shorter-Notice Consent (Word, to sign)" in r["attachments"] for r in prep["recipients"])
    out = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/send", send_body(prep)))
    for r in out["results"]:
        assert len([n for n in r["attachments"] if "Shorter-Notice Consent" in n]) == 1   # their own, generated on the way
    panel = admin.ok(admin.get(f"/meetings/{m['meeting_id']}/documents"))["documents"]
    assert all(d["current"] for d in panel if d["doc_kind"] == "shorter_consent")
    no_forms = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/prepare", {"formats": ["docx"], "include_forms": False}))
    assert not no_forms["consents"]


def test_committee_notice_goes_to_members_with_the_acknowledgement(admin, manager, csr_meeting, mailbox):
    m, _ = csr_meeting
    approve_notice(admin, manager, m["meeting_id"])
    prep = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/prepare", {"formats": ["docx"]}))
    assert prep["subject"].startswith("Notice of Corporate Social Responsibility Committee Meeting")
    assert len(prep["recipients"]) == 3 and {r["role"] for r in prep["recipients"]} == {"Chairman", "Member"}
    assert any(a["doc_kind"] == "ack_notice" for a in prep["attachments"])
    out = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/send", send_body(prep, acknowledge_short_notice=True)))
    assert all(any("Acknowledgement" in n for n in r["attachments"]) for r in out["results"])


def test_ai_writes_the_covering_paragraph_when_it_is_on(app, admin, manager, mailbox, tmp_path):
    from app.ai import llm
    from app.ai.schemas import NoticeCover
    from tests.ai.helpers import make_ai
    m = make_board(admin, "2027-06-09", "19/2027-28", notice_date="2027-05-25")
    approve_notice(admin, manager, m["meeting_id"])
    seen = []
    llm.set_runner(lambda purpose, system, user, schema: seen.append(user) or NoticeCover(cover="Dear {recipient_name}, Kindly find the notice attached."))
    app.state.ai_settings = make_ai(tmp_path)
    try:
        prep = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/prepare", {"formats": ["docx"]}))
    finally:
        llm.set_runner(None)
    assert prep["cover_by"] == "ai" and "Kindly find the notice attached." in prep["cover"]
    assert seen == ["Kind of meeting: Board Meeting"]                       # the model sees no names, dates or agenda
    out = admin.ok(admin.post(f"/meetings/{m['meeting_id']}/notice/send", send_body(prep)))
    assert "Kindly find the notice attached." in mailbox[0].get_body(("plain",)).get_content() and out["sent"] >= 1
