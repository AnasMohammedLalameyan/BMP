"""The firm's requisition list for the five PCS certificates of an IPO, word for word as in its tracker workbook."""

# certificate -> (title, documents / information requested)
CERTIFICATES: dict[str, tuple[str, tuple[str, ...]]] = {
    "A": ("Certificate on Articles of Association (AoA)", (
        "Certified copy of the Memorandum of Association (MoA) and Articles of Association (AoA) of the Company, as amended to date.",
        "Certified copies of the board resolution(s) approving the AoA and any subsequent amendments thereto.",
        "Certified copies of the shareholders’ (special) resolution(s) approving the AoA and amendments, together with the notice and explanatory statement.",
        "Copies of relevant RoC form filings (e.g., Form MGT-14) and payment challans in relation to adoption of / alterations to the AoA.",
    )),
    "B": ("Certificate on Compliance with the Companies Act, 2013", (
        "Minutes of all board meetings, committee meetings and general meetings (AGMs/EGMs) held since incorporation up to date.",
        "Copies of all statutory forms filed with the Registrar of Companies (RoC) since incorporation, together with acknowledgements/challans.",
        "Statutory registers maintained under the Companies Act (register of members, register of directors and KMP, register of charges, register of contracts, etc.) since incorporation.",
        "Audited financial statements of the Company since incorporation.",
        "Details of any penalty, show-cause notice or instance of non-compliance under the Companies Act since incorporation, together with current status/remedial action taken, if any.",
    )),
    "C": ("Certificate on Corporate Governance", (
        "Register of Directors, Key Managerial Personnel (KMP) and Senior Management, and their shareholding in the Company.",
        "Register of contracts / related-party transactions and other bodies corporate in which directors are interested.",
        "Independence declarations from independent directors and disclosure-of-interest forms (e.g., Form MBP-1 / DIR-8) from all directors.",
        "Details of related-party transactions, including evidence of audit committee and shareholder approvals obtained, as applicable.",
        "Details of credit ratings obtained by the Company, if any.",
        "Relevant RoC filings pertaining to appointment/cessation of directors and constitution of Board committees (e.g., Form DIR-12).",
    )),
    "D": ("Certificate on Employee Stock Option Scheme (ESOP)", (
        "Copy of the ESOP scheme document(s), as amended from time to time.",
        "Certified copies of board resolutions approving the ESOP scheme and any amendments thereto.",
        "Certified copies of shareholders’ (special) resolutions approving the ESOP scheme and amendments, together with the notice and explanatory statement.",
        "Grant letters issued to employees under the ESOP scheme.",
        "Employee-wise details of options granted, vested, exercised, forfeited and lapsed.",
        "Independent valuer’s report on the fair value of options granted.",
        "Register maintained by the Company for tracking issuance of options.",
        "Relevant RoC filings (e.g., Form PAS-3) in relation to allotment of shares pursuant to exercise of options.",
        "Confirmation that no options have been granted to promoters or members of the promoter group.",
    )),
    "E": ("Certificate on Share Capital Build-up", (
        "Certified copies of board and shareholders’ resolutions for all issuances and allotments of shares since incorporation.",
        "Register of members and other statutory registers relevant to share capital.",
        "Return of allotment (Form PAS-3) and other relevant RoC filings and challans since incorporation.",
        "Copies of the Memorandum and Articles of Association, as amended, applicable at the time of each issuance.",
        "Bank statements / ledgers evidencing receipt of share application / consideration money.",
        "Depository statements and BENPOS statement(s) as of the relevant dates.",
        "Share transfer forms and DIS slips for all transfers of shares, including transfers by/to promoters, promoter group and selling shareholders.",
        "Demat statements of the promoters and selling shareholders.",
        "Details and documents relating to foreign investment filings (Form FC-GPR, FIRC, Form FC-TRS), as applicable.",
        "Annual returns filed with the RoC for every financial year since incorporation.",
        "Details and supporting documents for any bonus issue, buy-back or other corporate action affecting share capital.",
    )),
}
