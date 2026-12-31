"""The private placement compliance rules: the same verdicts as the client's own dashboard on recorded cases, plus each
rule that deliberately differs from it (see app/placement/compliance.py). No database."""
import json
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest

from app.placement.compliance import Allottees, Event, Facts, add_months, capital_position, check, inr

RECORDED = json.loads((Path(__file__).parent / "fixtures" / "client_compliance.json").read_text(encoding="utf-8"))
TODAY = date.fromisoformat(RECORDED["today"])

TITLES = {          # the client's title -> ours
    "Issue price vs. registered-valuer value": "Issue price vs. registered valuer's value",
    "Issue price vs. valuation": "Issue price vs. registered valuer's value",
    "Premium reconciliation": "Premium agrees with the price",
    "Total consideration reconciliation": "Total amount agrees with the price",
    "Allottee cap (≤ 200 in a financial year)": "No more than 200 persons in a financial year",
    "Authorized capital sufficiency": "Authorised capital is enough",
    "Valuation recency": "Valuation is recent",
    "Investor PAN format": "Allottee PAN",
    "Valuer PAN format": "Valuer's PAN",
    "Separate bank account": "Separate bank account",
    "MGT-14 within 30 days of the special resolution": "MGT-14 within 30 days of the special resolution",
    "Offer letter (PAS-4) within 30 days of recording names / board approval": "Offer letter (PAS-4) within 30 days of board approval",
    "Allotment within 60 days of receipt of application money": "Allotment within 60 days of receiving the application money",
    "PAS-3 within 15 days of allotment": "PAS-3 within 15 days of allotment",
    "Share certificates within 2 months (60 days) of allotment": "Share certificates within 2 months of allotment",
    "Offer letter (PAS-4) issued only after MGT-14 filing": "Offer letter issued only after MGT-14 is filed",
    "Valuation report precedes the board meeting": "Valuation report precedes the Board Meeting",
    "FC-GPR within 30 days of allotment (foreign investment)": "FC-GPR within 30 days of allotment",
}
# always true in the client (it adds the securities, then checks that they were added), so it is not ported
NOT_PORTED = {"Capital increase matches proposed issue"}
CLIENT_FCGPR_REMINDER = "FC-GPR reporting (foreign investment)"      # ours follows from the allottee list
STEP_BY_NUMBER = {"2": ("OFFER_BOARD_MEETING", "boardMeeting"), "4": ("EGM", "specialResolution"), "5": ("FILE_MGT14", "mgt14Filed"),
                  "6": ("ISSUE_PAS4", "offerLetter"), "7": ("RECEIVE_MONEY", "moneyReceipt"), "9": ("ALLOTMENT_MEETING", "allotment"),
                  "10": ("FILE_PAS3", "pas3Filed"), "11": ("SHARE_CERTIFICATES", "shareCerts")}


def _d(v):
    return date.fromisoformat(v) if v else None


def _n(v):
    return None if v in (None, "") else Decimal(str(v))


def facts_of(t) -> Facts:
    m, v = t["master"], t["master"]["valuer"]
    issue = {"security_type": "Equity Shares" if m["capType"] == "Equity" else "Preference Shares (CCPS)", "start_date": _d(t["start"]),
             "issue_price": _n(m["pricePerShare"]), "face_value": _n(m["faceValue"]), "premium": _n(m["premium"]),
             "number_of_securities": m["numSecurities"], "total_amount": _n(m["totalInvestment"]), "identified_persons": t["investors"],
             "value_per_security": _n(v.get("perShare")), "valuer_pan": v["pan"], "valuation_relevant_date": _d(v["relevantDate"]),
             "valuation_report_date": _d(v["reportDate"]), "bank_account_no": m["bankAccount"], "fcgpr_filed_date": _d(m["dates"].get("fcGpr"))}
    for cls, row, prior in zip(("equity", "preference"), m["capAuthorized"], m["capPrior"]):
        issue.update({f"authorised_{cls}_shares": row["shares"], f"authorised_{cls}_value": _n(row["fv"]),
                      f"existing_{cls}_shares": prior["shares"], f"existing_{cls}_value": _n(prior["fv"])})
    events = {key: Event(_d(m["dates"].get(name)), _d(t["due"][no])) for no, (key, name) in STEP_BY_NUMBER.items()}
    valid = m["investorPAN"] == "ABCDE1234F"
    return Facts(issue, events, Allottees(listed=t["investors"], counted=t["investors"], securities=m["numSecurities"], bad_pan=0 if valid else 1))


@pytest.mark.parametrize("name", sorted(RECORDED["cases"]))
def test_the_verdicts_match_the_clients_dashboard(name):
    case = RECORDED["cases"][name]
    client = {TITLES[title]: level for level, title in case["client"] if title not in NOT_PORTED and title != CLIENT_FCGPR_REMINDER}
    ours = {f["title"]: f["level"] for f in check(facts_of(case["issue"]), TODAY)}
    assert {t: ours.get(t) for t in client} == client
    extra = set(ours) - set(client)                     # only the checks the client does not have
    assert extra <= {"Allottee list adds up to the issue", "FC-GPR within 30 days of allotment"}


# ---- what deliberately differs ------------------------------------------------------------------
def issue(**over):
    return {"security_type": "Equity Shares", "start_date": date(2026, 4, 1), **over}


def level(facts, title, today=TODAY):
    return next((f["level"] for f in check(facts, today) if f["title"] == title), None)


def detail(facts, title):
    return next(f["detail"] for f in check(facts, TODAY) if f["title"] == title)


def test_share_certificates_are_due_two_calendar_months_after_allotment():
    title = "Share certificates within 2 months of allotment"
    done = lambda allotted, issued: Facts(issue(), {"ALLOTMENT_MEETING": Event(allotted), "SHARE_CERTIFICATES": Event(issued)})   # noqa: E731
    assert level(done(date(2026, 7, 1), date(2026, 9, 1)), title) == "pass"             # 62 days, but within two months
    assert level(done(date(2026, 7, 1), date(2026, 9, 2)), title) == "fail"
    assert level(done(date(2025, 12, 31), date(2026, 2, 28)), title) == "pass"          # month end
    assert level(done(date(2025, 12, 31), date(2026, 3, 1)), title) == "fail"           # 60 days, but past two months
    assert add_months(date(2025, 12, 31), 2) == date(2026, 2, 28) and add_months(date(2026, 11, 30), 2) == date(2027, 1, 30)


def test_the_200_person_limit_leaves_out_qibs_and_adds_the_years_other_issues():
    title = "No more than 200 persons in a financial year"
    assert level(Facts(issue(), {}, Allottees(listed=230, counted=200)), title) == "pass"
    assert level(Facts(issue(), {}, Allottees(listed=230, counted=201)), title) == "fail"
    assert level(Facts(issue(), {}, Allottees(listed=100, counted=100, elsewhere=101)), title) == "fail"
    assert level(Facts(issue(identified_persons=500), {}, Allottees(listed=10, counted=10)), title) == "pass"     # the list wins
    assert level(Facts(issue(), {}), title) is None                                                               # nothing to check yet


def test_the_allottee_list_must_add_up():
    title = "Allottee list adds up to the issue"
    assert level(Facts(issue(number_of_securities=100), {}, Allottees(listed=2, counted=2, securities=100)), title) == "pass"
    assert level(Facts(issue(number_of_securities=100), {}, Allottees(listed=2, counted=2, securities=90)), title) == "warn"


def test_fc_gpr_follows_from_the_allottee_list():
    title, allotted = "FC-GPR within 30 days of allotment", {"ALLOTMENT_MEETING": Event(date(2026, 5, 8))}
    assert level(Facts(issue(), allotted, Allottees(listed=2, counted=2)), title) == "note"
    assert level(Facts(issue(), allotted, Allottees(listed=2, counted=2, non_resident=1)), title) == "fail"       # 7 June has passed
    assert level(Facts(issue(), allotted, Allottees(listed=2, counted=2, non_resident=1)), title, date(2026, 6, 7)) == "warn"
    assert level(Facts(issue(), allotted), title) == "warn"                                                       # nobody listed yet: a reminder


def test_an_action_before_its_event_is_named_as_that():
    f = Facts(issue(), {"EGM": Event(date(2026, 5, 10)), "FILE_MGT14": Event(date(2026, 5, 1))})
    title = "MGT-14 within 30 days of the special resolution"
    assert level(f, title) == "fail" and "9 day(s) BEFORE" in detail(f, title)


def test_a_step_marked_not_applicable_is_not_chased():
    f = Facts(issue(), {"OFFER_BOARD_MEETING": Event(date(2026, 1, 5)), "ISSUE_PAS4": Event(skipped=True)})
    assert level(f, "Offer letter (PAS-4) within 30 days of board approval") == "note"


def test_debentures_and_warrants_do_not_add_to_the_share_capital():
    held = dict(authorised_equity_shares=1000, authorised_equity_value=Decimal(10), existing_equity_shares=900, existing_equity_value=Decimal(10),
                number_of_securities=500)
    assert capital_position(issue(**held))["after_shares"] == 1400
    assert level(Facts(issue(**held), {}), "Authorised capital is enough") == "fail"
    for kind in ("Non-Convertible Debentures (NCD)", "Warrants"):
        assert capital_position(issue(**{**held, "security_type": kind}))["after_shares"] == 900
        assert level(Facts(issue(**{**held, "security_type": kind}), {}), "Authorised capital is enough") == "pass"


def test_the_first_shares_of_a_class_use_the_issues_face_value():
    cap = capital_position(issue(security_type="Preference Shares (CCPS)", number_of_securities=50, face_value=Decimal(100)))
    assert cap["after_amount"] == 5000


def test_two_dates_for_one_meeting_are_pointed_out():
    f = Facts(issue(), {}, mismatched=[("Special resolution passed", date(2026, 5, 1), date(2026, 5, 2))])
    assert level(f, "Special resolution passed: two dates") == "warn"


def test_an_empty_issue_only_asks_for_information():
    assert {f["level"] for f in check(Facts(issue(), {}), TODAY)} == {"warn"}


def test_rupees_use_indian_grouping():
    assert [inr(v) for v in (0, 999, 1000, Decimal("1234567.5"), 1000000000, Decimal("-1500"))] == \
        ["₹ 0", "₹ 999", "₹ 1,000", "₹ 12,34,567.50", "₹ 1,00,00,00,000", "₹ -1,500"]
