"""The wording of the private placement documents: word for word the client's own drafts on recorded issues, except for the
differences listed in app/placement/documents.py, each of which is applied to the recording here or tested below. No database."""
import html
import json
import re
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from app.placement.documents import B, KINDS, STATEMENTS, Source, draft, fingerprint, in_words, unanswered

RECORDED = json.loads((Path(__file__).parent / "fixtures" / "client_documents.json").read_text(encoding="utf-8"))
TODAY = date.fromisoformat(RECORDED["today"])
STANDARD = {k: {"standard": True} if s.standard else {"text": "None"} for k, s in STATEMENTS.items()}


def text(markup: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", markup))).strip()


def _d(v):
    return date.fromisoformat(v) if v else None


def _n(v):
    return None if v in (None, "") else Decimal(str(v))


def source(t, disclosures=STANDARD) -> Source:
    """The client's record of an issue, as our tables hold it."""
    m, b, v, o, dates = t["master"], t["master"]["bank"], t["master"]["valuer"], t["master"]["officer"], t["master"]["dates"]
    row = {"security_type": "Equity Shares", "start_date": _d(t["start"]), "number_of_securities": m["numSecurities"] or None, "issue_price": _n(m["pricePerShare"]),
           "face_value": _n(m["faceValue"]), "premium": _n(m["premium"]), "total_amount": _n(m["totalInvestment"]), "offer_serial_no": m["serialNo"],
           "application_no": m["applicationNo"], "security_terms": m["securityTerms"], "securities_premium_before": _n(m["premiumPre"]),
           "securities_premium_after": _n(m["premiumPost"]), "bank_account_no": b["acctNo"], "bank_swift": b["swift"], "bank_name": b["name"], "bank_branch": b["branch"],
           "bank_ifsc": b["ifsc"], "bank_micr": b["micr"], "valuer_name": v["name"], "valuer_ibbi_no": v["ibbi"], "valuation_method": v["method"],
           "valuation_report_date": _d(v["reportDate"]), "valuation_relevant_date": _d(v["relevantDate"]), "value_per_security": _n(v["perShare"]),
           **{f"officer_{k}": o[k] for k in ("name", "designation", "address", "phone", "email")}, "disclosures": disclosures}
    for key, auth, prior in zip(("equity", "preference"), m["capAuthorized"], m["capPrior"]):
        row.update({f"authorised_{key}_shares": auth["shares"] or 0, f"authorised_{key}_value": _n(auth["fv"]) or Decimal(0),
                    f"existing_{key}_shares": prior["shares"] or 0, f"existing_{key}_value": _n(prior["fv"]) or Decimal(0)})
    return Source(
        row, {"name": t["company"], "cin": t["cin"], "registered_address": m["regdOffice"], "email": m["email"], "website": m["website"], "phone": m["contact"],
              "date_of_incorporation": _d(m["incorporationDate"]), "business": m["business"], "roc": "RoC-Bengaluru"}, TODAY,
        directors=[{"id": 1, **x} for x in m["directors"]],
        allottees=[{"id": n, "name": a["name"], "address": a["address"], "email": a["email"], "pan": a["pan"], "phone": a["phone"], "father_or_spouse_name": a["fatherSpouse"],
                    "occupation": a["occupation"], "nationality": a["nationality"], "number_of_securities": a["numSecurities"], "due": _n(a["amount"]), "percent_after": a["pctPost"]}
                   for n, a in enumerate(m["allottees"], 1)],
        members=[{"cls": x["cls"], "folio": x["folio"], "name": x["name"], "address": x["address"], "category": x["status"], "pan": x["pan"], "since": _d(x["dateBecomingMember"]),
                  "shares": x["sharesHeld"], "face_value": _n(x["nominalValue"]), "distinctive_from": x["distFrom"], "distinctive_to": x["distTo"]} for x in m["members"]],
        board_date=_d(dates["boardMeeting"]), general_date=_d(dates["specialResolution"]), allotment_date=_d(dates["allotment"]))


# what the client prints -> what we print on purpose, on every recorded issue
EVERYWHERE = [("shall mean the Registrar of Companies, the Registrar of Companies.", "shall mean the Registrar of Companies, Bengaluru.")]
DIFFERENT = {
    "pas4": [(f"2026-27: {B} · 2025-26: {B} · 2024-25: {B}", f"2025-26: {B} · 2024-25: {B} · 2023-24: {B}"),
             (f"during the year {B} (refer", "during the year None (refer"),
             ("Particulars FY 2026-27 FY 2025-26 FY 2024-25", "Particulars FY 2025-26 FY 2024-25 FY 2023-24"),
             ("Designation FY 2026-27 FY 2025-26 FY 2024-25", "Designation FY 2026-27 FY 2025-26 FY 2024-25 FY 2023-24"),
             ("Managing Director — — — Related", f"Managing Director {B} {B} {B} {B} Related"), (f"{B} Director — — — Related", f"{B} Director {B} {B} {B} {B} Related"),
             ("(Name and signature of the investor) Date: 30 Jun 2026", f"(Name and signature of the investor) Date: {B}"),
             ("2026-03-15", "15 Mar 2026")],
    "egm_notice": [("2026-03-15", "15 Mar 2026")],
    "pas5": [("Date of the offer 05 Apr 2026", f"Date of the offer {B}")],
    "mgt1": [("10,000 1–10000 —", "10,000 1–10000")],
}


@pytest.mark.parametrize("kind", list(KINDS))
@pytest.mark.parametrize("name", ["full", "crores"])
def test_the_wording_is_the_clients(name, kind):
    case = RECORDED["cases"][name]
    want = text(case["documents"][kind])
    for a, b in EVERYWHERE + DIFFERENT.get(kind, []):
        want = want.replace(a, b)
    if name == "crores":                                   # the recorded pattern was typed for the smaller issue
        want = want.split("PRE-ISSUE AND POST-ISSUE")[0]
    src = source(case["issue"])
    got = text(draft(src, kind, src.allottees[0] if kind in ("pas4", "covering_letter") else None)[0])
    assert (got.split("PRE-ISSUE AND POST-ISSUE")[0] if name == "crores" else got) == want


@pytest.mark.parametrize("kind", list(KINDS))
def test_an_empty_issue_drafts_with_lines_to_fill_in(kind):
    src = source(RECORDED["cases"]["empty"]["issue"], None)
    markup, missing = draft(src, kind)
    out = text(markup)
    assert missing and "None" not in out
    if kind == "pas4":
        assert f"1 {B} {B} {B} Total {B} {B} This Offer Letter" in out          # an unknown amount is a blank, never nil


# ---- what deliberately differs --------------------------------------------------------------------
@pytest.fixture
def src():
    return source(json.loads(json.dumps(RECORDED["cases"]["full"]["issue"])))


def body(src, kind, who=None):
    return text(draft(src, kind, who)[0])


def test_no_statement_of_fact_is_printed_until_it_is_answered(src):
    src.issue["disclosures"] = None
    markup, missing = draft(src, "pas4", src.allottees[0])
    for s in STATEMENTS.values():
        assert f"Statement: {s.label}" in missing
        if len(s.standard) > 5:
            assert s.standard not in text(markup)
    assert "NIL" not in text(markup)
    assert unanswered(src.issue, "pas4") == [s.label for s in STATEMENTS.values()]
    assert unanswered(src.issue, "egm_notice") == ["Change in control"] and unanswered(src.issue, "pas5") == []
    src.issue["disclosures"] = STANDARD
    assert unanswered(src.issue, "pas4") == [] and not [m for m in draft(src, "pas4", src.allottees[0])[1] if m.startswith("Statement")]


def test_an_answer_that_differs_is_printed_as_typed(src):
    src.issue["disclosures"] = {**STANDARD, "litigation": {"text": "One suit <pending>"}, "default_loans": {"text": "₹ 5,00,000, 30 days, since repaid"}}
    out = body(src, "pas4", src.allottees[0])
    assert "One suit <pending>" in out and "does not have any litigation" not in out
    assert "Loan from any bank or financial institution ₹ 5,00,000, 30 days, since repaid As stated As stated" in out


def two(src):
    src.allottees.append({**src.allottees[0], "id": 2, "name": "Second Person", "pan": "PQRST1234U", "number_of_securities": 500, "due": Decimal(50000), "nationality": None})
    return src


@pytest.mark.parametrize("kind", ["board_offer", "egm_notice", "board_allotment", "pas5", "allottee_list"])
def test_every_allottee_is_named(src, kind):
    out = body(two(src), kind)
    assert "Asha <Rao> & Co" in out and "Second Person" in out and "PQRST1234U" in out and "1,500" in out and "₹ 1,50,000" in out


def test_a_letter_names_only_its_own_addressee(src):
    two(src)
    for kind in ("pas4", "covering_letter"):
        out = body(src, kind, src.allottees[1])
        assert "Second Person" in out and "Asha" not in out and "500 (Five Hundred) Equity Shares" in out
    assert "total Subscription Amount of ₹ 1,50,000 " in body(src, "covering_letter", src.allottees[1])


def test_the_specimen_is_addressed_to_nobody(src):
    out = body(src, "pas4")
    assert f"To, {B} Dear Investor" in out and f"i) Name of the applicant {B}" in out


def test_the_list_of_allottees_is_complete_and_does_not_assume_a_nationality(src):
    src.allottees = [{**src.allottees[0], "id": n, "name": f"Person {n}", "nationality": None} for n in range(1, 251)]
    markup, missing = draft(src, "allottee_list")
    assert "Person 250" in markup and "Indian" not in markup and "Nationality of an allottee" in missing


def test_an_unknown_amount_is_a_blank_and_so_is_the_total(src):
    two(src).allottees[1].update(number_of_securities=None, due=None)
    markup, missing = draft(src, "allottee_list")
    assert f"Total {B} {B}" in text(markup) and "Amount payable by an allottee" in missing


def test_letters_are_dated_when_the_offer_was_issued(src):
    assert "DATED: 30 Jun 2026" in body(src, "pas4", src.allottees[0])
    src.issue["offer_letter_date"] = date(2026, 5, 2)
    assert "DATED: 02 May 2026" in body(src, "pas4", src.allottees[0]) and "Date of the offer 02 May 2026" in body(src, "pas5")


def test_figures_on_record_fill_the_financial_tables(src):
    src.financials = {"2025-26": {"net_worth": Decimal(28000000), "net_profit": Decimal(-400000)}}
    src.remuneration = {(1, "2025-26"): Decimal(1200000)}
    out = body(src, "pas4", src.allottees[0])
    assert "2025-26: ₹ 2,80,00,000 · 2024-25: " + B in out and "₹ -4,00,000" in out and "₹ 12,00,000" in out


def test_a_register_that_does_not_agree_with_the_capital_is_pointed_out(src):
    assert not [m for m in draft(src, "pas4")[1] if "register of members" in m]
    src.issue["existing_equity_shares"] = 12000
    assert [m for m in draft(src, "pas4")[1] if "(10,000) does not agree with the existing shares (12,000)" in m]


def test_only_a_changed_detail_makes_a_version_out_of_date(src):
    first = fingerprint(src, "pas4", src.allottees[0])
    src.today = date(2026, 7, 15)
    assert fingerprint(src, "pas4", src.allottees[0]) == first and src.today == date(2026, 7, 15)
    src.issue["premium"] = Decimal(91)
    assert fingerprint(src, "pas4", src.allottees[0]) != first


def test_amounts_in_words():
    assert [in_words(v) for v in (0, 15, 100, 90.5, 1234567, 10**10)] == \
        ["Zero", "Fifteen", "One Hundred", "Ninety and Fifty Paise", "Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven", "One Thousand Crore"]
    assert in_words(Decimal("100.05"), " Rupees") == "One Hundred Rupees and Five Paise"
