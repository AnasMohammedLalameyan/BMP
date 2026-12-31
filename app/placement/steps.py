"""What the firm's checklist sheet says about each step beyond what activity.step_template can hold: the firm's own step
number, its section, the law it answers to, the sheet's relative-day notation, and the date it records.

Keyed by step_template.step_key (migration 020); a test keeps the two in step."""
from __future__ import annotations

from dataclasses import dataclass

SECTIONS = {
    "VAL": "Valuation",
    "BM1": "Board Meeting: offer approval",
    "EGM": "Shareholders' approval (EGM)",
    "FILE": "ROC filings",
    "OFFER": "Offer and subscription (PAS-4 / PAS-5)",
    "ALLOT": "Allotment",
    "POST": "Post-allotment and registers",
}


@dataclass(frozen=True)
class Step:
    number: str                     # the firm's own numbering; blank for the notice step it does not number
    section: str
    law: str
    timeline: str = ""              # x = the day of the special resolution
    date_field: str | None = None   # core.private_placement column holding the actual date
    date_label: str | None = None
    meeting_field: str | None = None  # column linking the meeting whose date can stand in for it


STEPS: dict[str, Step] = {
    "APPOINT_VALUER": Step("1", "VAL", "Sec 247 · Rule 14"),
    "OFFER_BOARD_NOTICE": Step("", "BM1", "Sec 173(3)"),
    "OFFER_BOARD_MEETING": Step("2", "BM1", "Sec 173/179 · SS-1", "", "board_meeting_date",
                                "Board Meeting approving the offer", "board_meeting_id"),
    "EGM_NOTICE": Step("3", "EGM", "Sec 101/102 · SS-2"),
    "EGM": Step("4", "EGM", "Sec 42(2) · Sec 13/14/62", "X-7", "special_resolution_date",
                "Special resolution passed", "general_meeting_id"),
    "FILE_MGT14": Step("5", "FILE", "Sec 117 · Sec 64", "X+3", "mgt14_filed_date", "Form MGT-14 filed"),
    "ISSUE_PAS4": Step("6", "OFFER", "Rule 14(1) & 14(3)", "X+4", "offer_letter_date", "Offer letter (PAS-4) issued"),
    "RECEIVE_MONEY": Step("7", "OFFER", "Sec 42(4) & 42(6)", "X+7", "money_received_date", "Application money received"),
    "ALLOTMENT_NOTICE": Step("8", "ALLOT", "Sec 173(3) · SS-1", "X+7"),
    "ALLOTMENT_MEETING": Step("9", "ALLOT", "Sec 42(6) · Sec 179(3)", "X+8", "allotment_date", "Securities allotted",
                              "allotment_meeting_id"),
    "FILE_PAS3": Step("10", "FILE", "Sec 42(8) · Rule 14(6)", "X+9", "pas3_filed_date", "Form PAS-3 filed"),
    "SHARE_CERTIFICATES": Step("11", "POST", "Sec 56(4) · Indian Stamp Act", "X+15", "certificates_issued_date",
                               "Share certificates issued"),
    "REGISTER_MGT1": Step("12", "POST", "Sec 88 · Rule 14", "X+15"),
}

DATE_FIELDS = [s.date_field for s in STEPS.values() if s.date_field] + ["fcgpr_filed_date"]

BMP, COMPANY = "BMP and Co.", "Company"
# The firm's "Documents Required" sheet: (document, prepared by, executed by)
REQUIRED_DOCUMENTS = [
    ("For Board Meeting for appointment of Registered Valuer:\nNotice, Agenda, Attendance sheet and Minutes; "
     "Shorter notice consents, if applicable", BMP, COMPANY),
    ("MOA, AOA; SSA and SSHA, if any; Registered Valuer Valuation Report", COMPANY, "NA"),
    ("For Board Meeting for issue of shares:\nNotice, Agenda, Attendance sheet and Minutes; Shorter notice consents, "
     "if applicable", BMP, COMPANY),
    ("For EGM for issue of shares:\nNotice of EGM, Attendance Sheet, Minutes; Shorter notice consents, if applicable",
     BMP, COMPANY),
    ("For filing Form MGT-14 for passing special resolution:\n1. CTC of the EGM resolution and explanatory statement\n"
     "2. Shorter notice consents of shareholders for convening EGM, if applicable", BMP, COMPANY),
    ("Draft of Offer letter in Form PAS-4, PAS-5 and acceptance letter", BMP, COMPANY),
    ("For Board Meeting for allotment of shares:\nNotice, Agenda, Attendance sheet, Minutes", BMP, COMPANY),
    ("For filing Form PAS-3:\n1. CTC of the Board resolution for allotment of shares and list of allottees\n"
     "2. Information of debt structure of the Company on the date of allotment\n3. Form PAS-5\n"
     "4. Note: select whether the complete list of allottees is enclosed as an attachment; if not, the details must be "
     "uploaded via the MCA 'Upload Details of Security Holders' service. Do not submit details on CD at the RoC office; "
     "the eForm will not be approved until details are uploaded on the MCA21 portal.", BMP, COMPANY),
    ("Share Certificates and payment of stamp duty", BMP, COMPANY),
    ("Statutory register in Form MGT-1", BMP, COMPANY),
]
