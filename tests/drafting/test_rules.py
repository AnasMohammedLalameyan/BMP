"""Unit tests (no database) for the drafting rules: formats, wording overrides, quorum, standard / pre-AGM items, conflict
rules, the run-safe .docx replace, resolution import and duplicate keys, every reviewer rule (a passing and a failing
document each), the version diff, the MCA parser and the circular-resolution parser."""
import io

import docx
import pytest

from app.drafting import agenda_rules as R
from app.drafting import circular_import, docx_replace, fmt, reviewer, template_apply, versions
from app.drafting.generators import Drafter, venue_list, venue_worth_saving
from app.drafting.html_docx import docx_text, html_to_docx_bytes
from app.drafting.resolutions import extract_resolutions, preamble_of, title_key, to_agenda_item
from app.drafting.wording import DEFAULT_WORDING, Wording, clean_overrides
from app import mca_import


# ---------------------------------------------------------------- formats
@pytest.mark.parametrize("n,want", [(1, "1st"), (2, "2nd"), (3, "3rd"), (4, "4th"), (11, "11th"), (12, "12th"), (13, "13th"),
                                    (21, "21st"), (22, "22nd"), (23, "23rd"), (101, "101st"), (111, "111th"), (0, "0th")])
def test_ordinal(n, want):
    assert fmt.ordinal(n) == want


def test_dates_and_times():
    assert fmt.fmt_date_long("2026-07-08") == "08 July 2026"
    assert fmt.fmt_date_ordinal("2026-07-08") == "8th July 2026"
    assert fmt.day_name("2026-07-08") == "Wednesday"
    assert fmt.fmt_date_long("") == fmt.BLANK
    from datetime import time
    assert fmt.std_time(time(16, 30)) == "04:30 P.M." and fmt.std_time(time(0, 5)) == "12:05 A.M." and fmt.std_time("9:45 am") == "09:45 A.M."
    assert fmt.parse_loose_date("16th June 2026") == "2026-06-16" and fmt.parse_loose_date("05/12/2025") == "2025-12-05"
    assert fmt.fy_of("2026-03-31") == "2025-26" and fmt.fy_of("2026-04-01") == "2026-27"
    assert Drafter.cmt_time_hrs("04:30 P.M.") == "16:30" and Drafter.cmt_time_hrs("12:15 A.M.") == "0:15"


def test_names_and_title_case():
    assert fmt.person_name("PRIYA MENON") == "Priya Menon" and fmt.person_name("Priya deSouza") == "Priya deSouza"
    assert fmt.smart_title_case("TO APPOINT THE CFO OF THE LLP") == "To Appoint the Cfo of the LLP"
    assert fmt.names_match("V S Mahadevan", "Venganellur Subramaniam Mahadevan")
    assert not fmt.names_match("Rahul Verma", "Rahul Sharma")


def test_quorum_counts_directors_not_kmps():
    c = {"directors": [{"id": i, "designation": "Director"} for i in range(7)] + [{"id": 99, "designation": "Company Secretary"}]}
    assert Drafter(c, []).quorum() == 3
    assert Drafter({"directors": [{"id": 1}]}, []).quorum() == 2


def test_wording_overrides_store_only_real_changes():
    assert clean_overrides({"minutes.leadIn": DEFAULT_WORDING["minutes.leadIn"], "minutes.voteOfThanks": " Thanks. ", "bogus": "x"}) == {
        "minutes.voteOfThanks": "Thanks."}
    w = Wording({"minutes.voteOfThanks": "Thanks."})
    assert w("minutes.voteOfThanks") == "Thanks." and w("minutes.quorum") == DEFAULT_WORDING["minutes.quorum"]


def test_venue_list_drops_duplicates_and_fragments():
    regd = "No. 12, MG Road, Bengaluru 560001"
    assert venue_list(regd, ["Taj West End", "taj west end.", "MG Road", "Registered Office of the Company", regd]) == ["Taj West End"]
    assert venue_worth_saving(regd, ["Taj West End"], "Taj West End ") is None
    assert venue_worth_saving(regd, [], "MG Road, Bengaluru") is None
    assert venue_worth_saving(regd, [], "ITC Gardenia") == "ITC Gardenia"


# ---------------------------------------------------------------- agenda rules
def board(mid, number, date):
    return {"id": mid, "number": number, "date": date, "agenda": []}


def test_disclosure_item_only_at_the_first_board_meeting_of_the_year():
    a, b = board(1, "01/2026-27", "2026-05-01"), board(2, "02/2026-27", "2026-07-01")
    assert R.add_general_agenda(a, [a, b])["first"] is True
    assert any(R.routine_kind(x["title"]) == "disclosure" for x in a["agenda"])
    assert R.add_general_agenda(b, [a, b])["first"] is False
    assert not any(R.routine_kind(x["title"]) == "disclosure" for x in b["agenda"])
    misdated = board(3, "04/2026-27", "2026-04-02")                     # a 4th meeting is never first, even mis-dated
    assert R.is_first_bm_of_fy(misdated, [a, b, misdated]) is False


def test_standard_items_not_twice_and_any_other_matter_stays_last():
    m = board(1, "01/2026-27", "2026-05-01")
    R.add_general_agenda(m, [m])
    n = len(m["agenda"])
    assert R.add_general_agenda(m, [m])["added"] == 0 and len(m["agenda"]) == n
    R.insert_agenda_item(m["agenda"], {"title": "To open a bank account", "type": "Special"})
    assert R.routine_kind(m["agenda"][-1]["title"]) == "anyother"
    res = R.add_pre_agm_agenda(m, csr_applicable=False)
    assert res["added"] == 6 and res["removed_disclosure"] == 1
    assert R.routine_kind(m["agenda"][-1]["title"]) == "anyother"
    assert R.add_pre_agm_agenda(m, csr_applicable=False)["added"] == 0
    titles = [x["title"] for x in m["agenda"]]
    assert "To approve the Board's Report for the financial year ended 31 March 2026" in titles
    assert not any("CSR" in t for t in titles)
    m2 = board(2, "05/2026-27", "2026-08-01")
    R.add_pre_agm_agenda(m2, csr_applicable=True)
    assert any(t["title"] == "To approve the CSR Annual Action Plan for the financial year 2026-27" for t in m2["agenda"])


def test_committee_and_csr_packs():
    m = {"id": 9, "agenda": []}
    assert R.add_committee_general_agenda(m)["added"] == 6
    assert R.add_csr_agenda(m)["added"] == 5 and R.add_csr_agenda(m)["added"] == 0
    assert R.routine_kind(m["agenda"][-1]["title"]) == "anyother"
    budget = next(a for a in m["agenda"] if "CSR budget" in a["title"])
    assert budget["resolutionTables"] and budget["noticePreamble"] != budget["minutesPreamble"]


@pytest.mark.parametrize("agenda,expect", [
    ([{"title": "To appoint Rahul Verma", "resolution": "x"}, {"title": "To note the resignation of Rahul Verma", "resolution": "y"}], "appointment and a removal"),
    ([{"id": 1, "title": "A", "resolution": "DIN: 01234567"}, {"id": 2, "title": "B", "resolution": "DIN 01234567"}], "DIN 01234567"),
    ([{"title": "To approve the accounts"}, {"title": "To approve accounts"}], "Possible duplicate"),
])
def test_conflict_rules_fire(agenda, expect):
    assert any(expect in w for w in R.detect_conflicts(agenda))


def test_conflict_rules_quiet_on_a_clean_agenda():
    assert R.detect_conflicts([{"title": "Appointment of Rahul Verma", "resolution": "DIN: 01234567"},
                               {"title": "To open a bank account", "resolution": "RESOLVED"}]) == []


# ---------------------------------------------------------------- library
def test_preamble_topics_and_fallback():
    assert preamble_of("To appoint the Internal Auditor").startswith("It is proposed to appoint the Internal Auditor")
    assert preamble_of("Grant of leave of absence") .endswith("inability to attend the Meeting.")
    assert preamble_of("Something unusual", kind="Noting").endswith("The Board may take note of the same.")
    assert preamble_of("x", preamble="Kept as given") == "Kept as given"


def test_title_key_for_duplicates():
    assert title_key("To Approve: the  ACCOUNTS!") == title_key("to approve the accounts") == "to approve the accounts"


def test_resolution_import_from_a_compendium():
    text = ("1.1 To approve the opening of a branch office 5\n1.2 To approve a corporate guarantee 7\n"
            "1.1 To approve the opening of a branch office\nProposed Resolution: RESOLVED THAT a branch be opened at Pune.\n"
            "1.2 To approve a corporate guarantee\nProposed Resolution: RESOLVED THAT a guarantee be given as a special resolution.")
    items = extract_resolutions(text)
    assert [i["title"] for i in items] == ["To approve the opening of a branch office", "To approve a corporate guarantee"]
    assert items[1]["kind"] == "Special" and items[0]["body"].startswith("RESOLVED THAT a branch")
    assert extract_resolutions("To grant a loan to XYZ\nThe Board discussed. RESOLVED THAT a loan of Rs 1 lakh be granted to XYZ Limited.")


def test_inserted_resolution_carries_both_preambles():
    item = to_agenda_item({"id": 5, "title": "T", "kind": "Resolution", "notice_preamble": "N", "minutes_preamble": "M",
                           "body": "RESOLVED THAT", "resolution_tables": ["<table></table>"]})
    assert item == {"text": "T", "item_type": "Special", "resolution_id": 5, "notice_preamble": "N", "minutes_preamble": "M",
                    "resolution_text": "RESOLVED THAT", "resolution_tables": ["<table></table>"]}
    noting = to_agenda_item({"id": 6, "title": "To note the minutes of the previous meeting", "kind": "Noting", "body": "x"})
    assert noting["item_type"] == "Routine" and noting["resolution_text"] == "" and noting["minutes_preamble"] == noting["notice_preamble"]


# ---------------------------------------------------------------- run-safe .docx replace
def test_replace_keeps_bold_tables_and_handles_split_runs():
    d = docx.Document()
    p = d.add_paragraph()
    r = p.add_run("OLDCO PRIVATE LIMITED")
    r.bold = True
    p2 = d.add_paragraph()
    p2.add_run("Meeting no. 05/20")
    p2.add_run("25-26 held on Monday")                               # the number is split across two runs
    t = d.add_table(rows=1, cols=1)
    t.cell(0, 0).paragraphs[0].add_run("OLDCO PRIVATE LIMITED").italic = True
    hdr = d.sections[0].header.paragraphs[0]
    hdr.text = "OLDCO PRIVATE LIMITED letterhead"
    buf = io.BytesIO()
    d.save(buf)
    out, n = docx_replace.docx_replace(buf.getvalue(), [{"old": "OLDCO PRIVATE LIMITED", "new": "NEWCO LIMITED"},
                                                         {"old": "05/2025-26", "new": "02/2026-27"}, {"old": "Monday", "new": "Wednesday"}])
    assert n == 5
    d2 = docx.Document(io.BytesIO(out))
    assert d2.paragraphs[0].runs[0].text == "NEWCO LIMITED" and d2.paragraphs[0].runs[0].bold
    assert d2.paragraphs[1].text == "Meeting no. 02/2026-27 held on Wednesday"
    assert d2.tables[0].cell(0, 0).paragraphs[0].runs[0].italic
    assert d2.sections[0].header.paragraphs[0].text == "NEWCO LIMITED letterhead"


def test_numbering_survives_replace():
    data = html_to_docx_bytes("<ol><li>OLD item</li><li>Second</li></ol>")
    out, n = docx_replace.docx_replace(data, [{"old": "OLD", "new": "NEW"}])
    assert n == 1 and docx_text(docx.Document(io.BytesIO(out))).splitlines()[0] == "1.\tNEW item"


def test_template_pairs_and_kind_detection():
    text = "OLDCO PRIVATE LIMITED CIN U72200KA2015PTC112001 Meeting 05/2025-26 on Monday, 3rd March 2025 at 10:30 A.M."
    company = {"name": "NEWCO LIMITED", "cin": "L24100MH2010PLC178002"}
    m = {"number": "02/2026-27", "date": "2026-07-08", "startTime": "11:00 A.M."}
    pairs = {p["old"]: p["new"] for p in template_apply.template_pairs(text, company, m, "Regd")}
    assert pairs["OLDCO PRIVATE LIMITED"] == "NEWCO LIMITED" and pairs["U72200KA2015PTC112001"] == "L24100MH2010PLC178002"
    assert pairs["05/2025-26"] == "02/2026-27" and pairs["Monday"] == "Wednesday" and pairs["3rd March 2025"] == "8th July 2026"
    assert pairs["10:30 A.M."] == "11:00 A.M."
    assert template_apply.detect_kind("MINUTES OF THE 5th MEETING") == "minutes"
    assert template_apply.detect_kind("NOTICE is hereby given ... DETAILED NOTES TO AGENDA") == "notice"
    assert template_apply.detect_kind("ATTENDANCE SHEET") == "attendance"


# ---------------------------------------------------------------- the reviewer: every rule passes and fails
GOOD_NOTICE = ("NOTICE OF THE BOARD MEETING of NEXAGEN SOLUTIONS PRIVATE LIMITED (CIN U72200KA2015PTC112001) to be held on "
               "Wednesday, 8th July 2026 at 11:00 A.M. to transact the following business: 1. Accounts. For and on behalf of the Board")
GOOD_MINUTES = ("MINUTES OF THE 2nd MEETING of NEXAGEN SOLUTIONS PRIVATE LIMITED CIN U72200KA2015PTC112001. Directors present: A, B. "
                "The Chairperson took the chair. Leave of absence was granted. The quorum was present. Disclosures of interest in MBP-1 "
                "were noted. RESOLVED THAT the accounts be approved. There being no other business, the meeting concluded.")
CO = {"name": "Nexagen Solutions Private Limited", "cin": "U72200KA2015PTC112001"}

RULES = [  # (finding title fragment, a document that triggers it, a document that does not, review kwargs)
    ("blank", GOOD_NOTICE + " ____", GOOD_NOTICE, {}),
    ("Placeholder text found", GOOD_NOTICE + " TBD", GOOD_NOTICE, {}),
    ("Possible repeated word", GOOD_NOTICE + " the the meeting", GOOD_NOTICE, {}),
    ("CIN not found", GOOD_NOTICE.replace("U72200KA2015PTC112001", ""), GOOD_NOTICE, {}),
    ("Company name mismatch", GOOD_NOTICE.replace("NEXAGEN SOLUTIONS", "OTHERCO"), GOOD_NOTICE, {"company": CO}),
    ("CIN differs from client record", GOOD_NOTICE.replace("U72200KA2015PTC112001", "U72200KA2015PTC999999"), GOOD_NOTICE, {"company": CO}),
    ("Meeting time not stated", GOOD_NOTICE.replace("at 11:00 A.M.", ""), GOOD_NOTICE, {}),
    ("Day of week not stated", GOOD_NOTICE.replace("Wednesday, ", ""), GOOD_NOTICE, {}),
    ("Authentication line missing", GOOD_NOTICE.replace("For and on behalf of the Board", ""), GOOD_NOTICE, {}),
    ("Notice period short", GOOD_NOTICE, GOOD_NOTICE, {"meeting": {"noticeDate": "2026-07-05", "date": "2026-07-08"},
                                                       "_ok_meeting": {"noticeDate": "2026-06-30", "date": "2026-07-08"}}),
    ("‘Directors Present’ missing", GOOD_MINUTES.replace("Directors present: A, B.", ""), GOOD_MINUTES, {}),
    ("Quorum not recorded", GOOD_MINUTES.replace("The quorum was present.", ""), GOOD_MINUTES, {}),
    ("Chairperson not recorded", GOOD_MINUTES.replace("The Chairperson took the chair.", ""), GOOD_MINUTES, {}),
    ("Leave of absence not noted", GOOD_MINUTES.replace("Leave of absence was granted.", ""), GOOD_MINUTES, {}),
    ("Disclosure of interest not noted", GOOD_MINUTES.replace("Disclosures of interest in MBP-1 were noted.", ""), GOOD_MINUTES, {}),
    ("No resolution language", GOOD_MINUTES.replace("RESOLVED THAT", "It was decided that"), GOOD_MINUTES, {}),
    ("Conclusion missing", GOOD_MINUTES.replace("There being no other business, the meeting concluded.", ""), GOOD_MINUTES, {}),
    ("Quorum not met (per attendance)", GOOD_MINUTES, GOOD_MINUTES, {"meeting": {"date": "2026-07-08"}, "present": 1, "quorum": 2,
                                                                     "_ok_present": 2}),
    ("Minutes signing window", GOOD_MINUTES, GOOD_NOTICE, {"meeting": {"date": "2026-07-08"}}),
    ("Document type not recognised", "A letter to the bank. CIN U72200KA2015PTC112001", GOOD_NOTICE, {}),
]


def _titles(text, kw):
    kw = {k: v for k, v in kw.items() if not k.startswith("_")}
    return [f["title"] for f in reviewer.review(text, kw.pop("company", None), kw.pop("meeting", None), **kw)]


@pytest.mark.parametrize("title,bad,good,kw", RULES, ids=[r[0] for r in RULES])
def test_reviewer_rule_fails_and_passes(title, bad, good, kw):
    assert any(title in t for t in _titles(bad, kw)), "rule did not fire"
    ok_kw = dict(kw)
    if "_ok_meeting" in kw:
        ok_kw["meeting"] = kw["_ok_meeting"]
    if "_ok_present" in kw:
        ok_kw["present"] = kw["_ok_present"]
    assert not any(title in t for t in _titles(good, ok_kw)), "rule fired on a good document"


def test_reviewer_shorter_notice_is_not_short_notice():
    assert not any("Notice period short" in t for t in _titles(GOOD_NOTICE, {"meeting": {"noticeDate": "2026-07-07", "date": "2026-07-08", "shorterNotice": True}}))


def test_reviewer_levels_and_meeting_checks():
    f = reviewer.review(GOOD_NOTICE.replace("NEXAGEN SOLUTIONS", "OTHERCO"), CO, None)
    assert {x["level"] for x in f} <= {"fail", "warning", "note"} and reviewer.summary(f)["fail"] == 1
    late = reviewer.meeting_checks("board", {"meeting_date": "2026-07-08", "notice_date": "2026-07-06", "attendance": [],
                                             "signing_date": "2026-09-30"})
    assert {x["title"] for x in late} >= {"Notice of 7 days", "Minutes signed within 30 days"}


# ---------------------------------------------------------------- versions
def test_word_diff_marks_added_and_removed_words():
    d = versions.word_diff("The Board approved the accounts.", "The Board unanimously approved the audited accounts.")
    assert d["added"] == 2 and d["removed"] == 0
    assert [r["text"] for r in d["runs"] if r["op"] == "ins"] == ["unanimously", "audited"]
    d2 = versions.word_diff("Place: Mumbai", "Place: Pune")
    assert d2["added"] == 1 and d2["removed"] == 1
    assert versions.word_diff("a " * 5000, "b")["too_large"]


def test_a_long_document_is_compared_too():
    old = "".join(f"Clause {n} stays as it is.\n" for n in range(3000))
    d = versions.line_diff(old, old.replace("Clause 1500 stays", "Clause 1500 changes"))
    assert not d["too_large"] and (d["added"], d["removed"]) == (1, 1) and [r["text"] for r in d["runs"] if r["op"] != "same"] == ["stays", "changes"]
    long = versions.line_diff("one " * 5000, "two " * 5000)
    assert (long["added"], long["removed"]) == (5000, 5000) and versions.line_diff("a\n", "a\n")["added"] == 0


# ---------------------------------------------------------------- MCA and circular resolutions
MCA_ROW = ("CIN U72900KA2019PTC123456 Company Name ACME ROBOTICS PRIVATE LIMITED ROC Name ROC Bangalore Date of Incorporation 15/04/2019 "
           "Email Id info[at]acme[dot]in Registered Address NO 5, HOSUR ROAD, BENGALURU 560068 Class of Company Private "
           "Director/Signatory Details Sr. No DIN/PAN Name Designation 1 01234567 RAVI KUMAR Director 2 07654321 ANITA SHARMA "
           "Managing Director 3 *****4548L SURESH NAIR Company Secretary")


def test_mca_parser_row_major():
    r = mca_import.parse(MCA_ROW)
    assert r["company"]["name"] == "ACME ROBOTICS PRIVATE LIMITED" and r["company"]["email"] == "info@acme.in"
    assert [(d["name"], d["din"], d["designation"], d["is_director"]) for d in r["directors"]] == [
        ("RAVI KUMAR", "01234567", "Director", True), ("ANITA SHARMA", "07654321", "Managing Director", True),
        ("SURESH NAIR", "", "Company Secretary", False)]


def test_mca_parser_column_major_and_unread_fields_stay_blank():
    text = ("Company Name BETA LLP Director/Signatory Details DIN/PAN 11111111 22222222 Name ANIL RAO Designated Partner "
            "MEERA IYER Designated Partner Date of Appointment")
    r = mca_import.parse(text)
    assert [(d["name"], d["din"]) for d in r["directors"]] == [("ANIL RAO", "11111111"), ("MEERA IYER", "22222222")]
    assert "email" not in r["company"] and "date_of_incorporation" not in r["company"]
    assert mca_import.normalise_designation("CHAIRMAN AND MANAGING DIRECTOR") == "Chairperson & Managing Director"
    assert mca_import.clean_director_name("RAVI KUMAR 01/04/2020 Director 01234567") == "RAVI KUMAR"


def test_circular_parser_both_formats_and_trailers():
    a = circular_import.parse("CIRCULAR RESOLUTION (07/2025-26) PASSED ON 16th September 2025 : APPOINTMENT OF CFO : "
                              "\"RESOLVED THAT Mr. X be appointed CFO.\" Name of the Director Assent / Dissent")
    assert a[0]["ref"] == "07/2025-26" and a[0]["date_iso"] == "2025-09-16" and a[0]["resolution"].endswith("appointed CFO.")
    assert "Assent" not in a[0]["resolution"]
    b = circular_import.parse("Date: 2nd May 2026 SL. No. 10/2025-26: Opening of bank account The Board noted the proposal. "
                              "RESOLVED THAT an account be opened. For ACME PRIVATE LIMITED Director")
    assert b[0]["ref"] == "10/2025-26" and b[0]["subject"] == "Opening of bank account" and "For ACME" not in b[0]["resolution"]
    c = circular_import.parse("\"RESOLVED THAT one.\" \"RESOLVED THAT two. RESOLVED FURTHER THAT three.\"")
    assert len(c) == 2 and "RESOLVED FURTHER THAT three" in c[1]["resolution"]
