"""The wording of a private placement's documents: pure functions from a Source to HTML, no database.

Ported from the client's generators (genPAS4, genCoveringLetter, genBoardOffer, genEGMNotice, genBoardAllotment, genPAS5,
genListAllottees, genMGT1, genShareholding); tests/placement/test_placement_documents.py compares the two word for word.
Deliberate differences, each with its own test:
  * a statement of fact (no defaults, no litigation, no change in control ...) is printed only once it has been answered
    for this issue; until then it is a blank;
  * the resolutions, the EGM notice and Form PAS-5 name every allottee, not one investor;
  * the List of Allottees is never cut short, and a nationality that is not recorded is left blank, not "Indian";
  * PAS-5 gives the date of the offer letter, not of the Board Meeting;
  * "last 3 financial years" are the three completed years before the issue; remuneration shows the current year as well;
  * amounts in words keep the paise;
  * a letter is dated the day the offer letter was issued, when that is recorded.
A detail that is not recorded prints as a line to fill in, and its name is collected in Draft.missing."""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from ..drafting.fmt import esc, fmt_date, fy_of
from .compliance import SHARE_CLASS, inr

B = "__________"
KINDS = {
    "pas4": "Form PAS-4 - Offer cum Application Letter",
    "covering_letter": "Covering Letter",
    "board_offer": "Board Resolution - Approve Offer",
    "egm_notice": "EGM Notice and Explanatory Statement",
    "board_allotment": "Board Resolution - Allotment",
    "pas5": "Form PAS-5 - Record of Offer",
    "allottee_list": "List of Allottees (PAS-3 enclosure)",
    "mgt1": "Form MGT-1 - Register of Members",
    "capital_statement": "Share Capital Statement",
}
LETTERS = ("pas4", "covering_letter")                     # one for each allottee
NEEDS_STATEMENTS = {"pas4": None, "egm_notice": ("change_in_control",)}   # None: all of them


@dataclass(frozen=True)
class Statement:
    label: str
    standard: str = ""                                    # the usual wording; blank: there is none, it must be typed


STATEMENTS: dict[str, Statement] = {
    "annual_filing": Statement("Default in annual filing under the Act", "NIL"),
    "risk_factors": Statement("Management's perception of risk factors",
                              "The management does not foresee any risks that are exclusively associated with the Company."),
    "default_statutory_dues": Statement("Default: statutory dues", "NIL"),
    "default_debentures": Statement("Default: debentures and interest thereon", "NIL"),
    "default_deposits": Statement("Default: deposits and interest thereon", "NIL"),
    "default_loans": Statement("Default: loan from any bank or financial institution", "NIL"),
    "intention_to_subscribe": Statement("Intention of promoters / directors / KMP to subscribe",
        "No contribution is being made by the promoters, directors or KMP as part of the Offer or separately in furtherance of its objects."),
    "change_in_control": Statement("Change in control", "There will be no change in control consequent to the private placement."),
    "prior_allotments": Statement("Number of persons to whom allotment has already been made during the year"),
    "objects": Statement("Purposes and objects of the Offer", "To augment the long-term financial resources of the Company."),
    "promoter_contribution": Statement("Contribution by promoters or directors", "No contribution is being made by the promoters or directors."),
    "charged_assets": Statement("Principal terms of assets charged as security", "N.A."),
    "material_orders": Statement("Significant / material orders of regulators, courts, tribunals", "N.A."),
    "directors_interest": Statement("Financial / material interest of directors, promoters or KMP in the Offer",
        "None of the promoters, directors or KMP have any financial or material interest in the Issue."),
    "litigation": Statement("Litigation against any promoter in the last 3 years",
        "The Company does not have any litigation or legal action pending or taken by any Ministry/Department/statutory authority "
        "against any promoter in the last 3 years."),
    "investigations": Statement("Inquiries / inspections / investigations in the last 3 years", "NIL"),
    "frauds": Statement("Material frauds against the Company in the last 3 years", "NIL"),
    "dividends": Statement("Dividends declared", "NIL for each of the said 3 financial years."),
    "accounting_policies": Statement("Changes in accounting policies", "There have been no changes in accounting policies during the last three years."),
}
TO_ATTACH = ["Annexure B: related party transactions", "Annexure C: cash flow statement", "Annexure D: auditor's reservations / qualifications",
             "Annexure E: terms of the security", "Copy of the Board resolution", "Copy of the shareholders' resolution", "Copy of the valuation report"]


@dataclass
class Source:
    """Everything the documents draw on. Rows are plain dicts, as read from the database."""
    issue: dict
    company: dict                                          # name, cin, registered_address, email, website, phone, date_of_incorporation, roc, business
    today: date | None                                     # None while taking a fingerprint
    directors: list[dict] = field(default_factory=list)    # the signing director first: name, designation, address, din, occupation
    allottees: list[dict] = field(default_factory=list)    # rows of core.placement_allottee with `due` and `percent_after`
    members: list[dict] = field(default_factory=list)      # the company's register: cls, folio, name, address, category, pan, since, shares, ...
    members_before: list[dict] | None = None               # the register before this allotment, once it has been posted
    financials: dict[str, dict] = field(default_factory=dict)       # by financial year: net_worth, net_profit
    remuneration: dict[tuple, Decimal] = field(default_factory=dict)  # (director id, financial year) -> total
    board_date: date | None = None
    general_date: date | None = None
    general_at: str = ""                                   # " at 11:00 A.M. at <venue>", when a meeting is linked
    allotment_date: date | None = None


# ---- numbers -------------------------------------------------------------------------------------
_ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen",
         "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"]
_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]


def _words(n: int) -> str:
    if n < 20:
        return _ONES[n]
    if n < 100:
        return (_TENS[n // 10] + " " + _ONES[n % 10]).strip()
    for size, name in ((10_000_000, "Crore"), (100_000, "Lakh"), (1000, "Thousand"), (100, "Hundred")):
        if n >= size:
            return f"{_words(n // size)} {name} {_words(n % size)}".strip()
    return ""


def in_words(value, unit: str = "") -> str:
    """1050.5 -> 'One Thousand Fifty and Fifty Paise'; with unit=' Rupees' -> 'One Thousand Fifty Rupees and Fifty Paise'."""
    paise = int((Decimal(value) * 100).quantize(Decimal(1), ROUND_HALF_UP))
    whole, rest = divmod(paise, 100)
    return (_words(whole) or "Zero") + unit + (f" and {_words(rest)} Paise" if rest else "")


def group(n) -> str:
    return inr(n or 0)[2:]


# ---- the drafter ---------------------------------------------------------------------------------
class Draft:
    """One document. Values are asked for by name, so what is missing from the finished text is known."""

    def __init__(self, src: Source, who: dict | None = None):
        self.s, self.who, self.i = src, who, src.issue
        self.missing: list[str] = []
        kind = self.i["security_type"]
        self.cls = {"equity": "Equity", "preference": "Preference"}.get(SHARE_CLASS.get(kind, ""), kind)
        self.sec = "securities" if kind == "Other" else esc(kind)

    # values: the text, or a line to fill in
    def _miss(self, label: str, blank: str = B) -> str:
        if label not in self.missing:
            self.missing.append(label)
        return blank

    def txt(self, value, label: str, blank: str = B) -> str:
        return esc(str(value).strip()) if value is not None and str(value).strip() else self._miss(label, blank)

    def money(self, value, label: str) -> str:
        return inr(value) if value is not None else self._miss(label)

    def day(self, value, label: str) -> str:
        return fmt_date(value) if value else self._miss(label)

    def words(self, value, label: str, unit: str = "") -> str:
        return in_words(value, unit) if value is not None else self._miss(label)

    def said(self, key: str, standard: str | None = None) -> str:
        """The answer given for one statement of fact."""
        st, answer = STATEMENTS[key], (self.i.get("disclosures") or {}).get(key) or {}
        if answer.get("standard") and st.standard:
            return standard or st.standard
        return esc(answer["text"]).replace("\n", "<br>") if answer.get("text") else self._miss(f"Statement: {st.label}")

    # shorthands used by several documents
    company = property(lambda d: d.txt(d.s.company.get("name"), "Company name"))
    cin = property(lambda d: d.txt(d.s.company.get("cin"), "CIN"))
    regd = property(lambda d: d.txt(d.s.company.get("registered_address"), "Registered office"))
    num = property(lambda d: d.txt(d.i.get("number_of_securities"), "Number of securities"))
    num_words = property(lambda d: d.words(d.i.get("number_of_securities"), "Number of securities"))
    price = property(lambda d: d.money(d.i.get("issue_price"), "Issue price"))
    fv = property(lambda d: d.money(d.i.get("face_value"), "Face value"))
    prem = property(lambda d: d.money(d.i.get("premium"), "Premium"))
    prem_words = property(lambda d: d.words(d.i.get("premium"), "Premium"))
    total = property(lambda d: d.money(d.i.get("total_amount"), "Total amount"))
    total_words = property(lambda d: d.words(d.i.get("total_amount"), "Total amount", " Rupees"))
    v_name = property(lambda d: d.txt(d.i.get("valuer_name"), "Valuer's name"))
    v_ibbi = property(lambda d: d.txt(d.i.get("valuer_ibbi_no"), "Valuer's IBBI registration no."))
    v_method = property(lambda d: d.txt(d.i.get("valuation_method"), "Valuation method"))
    v_report = property(lambda d: d.day(d.i.get("valuation_report_date"), "Date of the valuation report"))
    v_per = property(lambda d: d.money(d.i.get("value_per_security"), "Value per security"))
    v_relevant = property(lambda d: d.day(d.i.get("valuation_relevant_date"), "Relevant date"))
    d_board = property(lambda d: d.day(d.s.board_date, "Date of the Board Meeting approving the offer"))
    d_egm = property(lambda d: d.day(d.s.general_date, "Date of the general meeting"))
    d_allot = property(lambda d: d.day(d.s.allotment_date, "Date of allotment"))
    dated = property(lambda d: fmt_date(d.i.get("offer_letter_date") or d.s.today))
    has_officer = property(lambda d: bool(d.i.get("officer_name")))

    def officer(self) -> str:
        return f'{esc(self.i["officer_name"])}, {self.txt(self.i.get("officer_designation"), "Designation of the officer")}' if self.has_officer \
            else self._miss("Officer named in the offer letter")

    def signatory(self) -> tuple[str, str]:
        first = self.s.directors[0] if self.s.directors else {}
        return self.txt(first.get("name"), "Signing director"), self.txt(first.get("din"), "DIN of the signing director", "______")

    def head(self) -> str:
        return (f'<h3 style="text-align:center">{self.company}</h3>\n'
                f'<p style="text-align:center">CIN: {self.cin} · Registered Office: {self.regd}</p>')

    def person(self, a: dict, name: str, label: str) -> str:
        return self.txt(a.get(name), label if self.who else f"{label} of an allottee")

    def names(self, *, pan: bool, bold: bool) -> str:
        """The one allottee by name, or a pointer to the table that names them all."""
        people = self.s.allottees
        b = (lambda x: f"<b>{x}</b>") if bold else (lambda x: x)
        if len(people) > 1:
            return b(f"the {len(people)} persons named in the table below")
        one = people[0] if people else {}
        return b(self.txt(one.get("name"), "Allottee")) + (f' (PAN {self.txt(one.get("pan"), "PAN of the allottee")})' if pan else "")

    def people_table(self) -> str:
        if len(self.s.allottees) < 2:
            return ""
        rows = "".join(f'<tr><td>{n}</td><td>{esc(a["name"])}</td><td>{self.person(a, "pan", "PAN")}</td><td>{self.count(a)}</td>'
                       f'<td>{self.amount(a)}</td></tr>' for n, a in enumerate(self.s.allottees, 1))
        return ('<p><b>PERSONS TO WHOM THE SECURITIES ARE OFFERED</b></p>\n<table><tr><th>Sl. No.</th><th>Name</th><th>PAN</th>'
                f'<th>No. of securities</th><th>Amount</th></tr>{rows}{self._totals(3)}</table>')

    def count(self, a: dict) -> str:
        n = a.get("number_of_securities")
        return group(n) if n is not None else self._miss("Number of securities of an allottee")

    def amount(self, a: dict) -> str:
        return self.money(a.get("due"), "Amount payable by an allottee")

    def _totals(self, before: int, people: list[dict] | None = None) -> str:
        """The total row; a line to fill in while any part of it is not known."""
        people = (self.s.allottees or [{}]) if people is None else people
        counts, dues = [a.get("number_of_securities") for a in people], [a.get("due") for a in people]
        n = B if None in counts else group(sum(counts))
        amount = B if None in dues else inr(sum(dues, Decimal(0)))
        return "<tr>" + "<td></td>" * (before - 1) + f"<td><b>Total</b></td><td><b>{n}</b></td><td><b>{amount}</b></td></tr>"

    def years(self, count: int, current: bool = False) -> list[str]:
        start = int(fy_of(self.i["start_date"])[:4]) - (0 if current else 1)
        return [f"{y}-{str(y + 1)[2:]}" for y in range(start, start - count, -1)]

    def capital(self) -> dict:
        """Share capital by class: authorised, before and after the issue."""
        out = {}
        for cls, key in (("Equity", "equity"), ("Preference", "preference")):
            auth, have = self.i.get(f"authorised_{key}_shares") or 0, self.i.get(f"existing_{key}_shares") or 0
            avalue = self.i.get(f"authorised_{key}_value")
            hvalue = self.i.get(f"existing_{key}_value")
            added = (self.i.get("number_of_securities") or 0) if self.cls == cls else 0
            hvalue = hvalue if hvalue is not None else (self.i.get("face_value") if added else avalue)
            out[cls] = {"auth": (auth, avalue or 0), "before": (have, hvalue or 0), "after": (have + added, hvalue or 0)}
        if not any(r["auth"][0] for r in out.values()):
            self._miss("Authorised share capital")
        if not any(r["before"][0] for r in out.values()):
            self._miss("Existing share capital")
        return out

    # ---- Form PAS-4 (Sec 42 r/w Sec 62 and Rule 14(3)), addressed to one allottee or, without one, a specimen
    def offered(self) -> tuple[str, str, str, str]:
        a = self.who or {}
        n, amount = a.get("number_of_securities"), a.get("due")
        if self.who:
            return (self.txt(n, "Number of securities offered"), self.words(n, "Number of securities offered"),
                    self.money(amount, "Amount payable"), self.words(amount, "Amount payable", " Rupees"))
        return self.num, self.num_words, self.total, self.total_words

    def pas4(self) -> str:
        i, c = self.i, self.s.company
        a0 = self.who or {}
        shown = [self.who] if self.who else (self.s.allottees or [{}])
        num, num_words, total, total_words = self.offered()
        sig, din = self.signatory()
        cash = (i.get("consideration_type") or "Cash") == "Cash"
        y3, y4 = self.years(3), self.years(4, current=True)
        cap = self.capital()
        line = lambda cls, r: f"<tr><td>{cls} — {group(r[0])} shares of {inr(r[1])} each</td><td>{inr(r[0] * r[1])}</td></tr>"   # noqa: E731
        summed = lambda key: sum((r[key][0] * r[key][1] for r in cap.values()), Decimal(0))                                     # noqa: E731
        directors = self.s.directors or [{}]
        dir_rows = "".join(f'<tr><td>{n}</td><td>{self.txt(x.get("name"), "Directors")}{" — " + esc(x["designation"]) if x.get("designation") else ""}</td>'
                           f'<td>{self.txt(x.get("address"), "Address of a director")}</td><td>{self.txt(x.get("din"), "DIN of a director", "______")}</td>'
                           f'<td>{self.txt(x.get("occupation"), "Occupation of a director", "______")}</td></tr>' for n, x in enumerate(directors, 1))
        paid = lambda x, y: (inr(self.s.remuneration[x.get("id"), y]) if (x.get("id"), y) in self.s.remuneration                 # noqa: E731
                             else self._miss("Remuneration of a director"))
        remun = "".join(f'<tr><td>{self.txt(x.get("name"), "Directors")}</td><td>{esc(x.get("designation") or "Director")}</td>'
                        + "".join(f"<td>{paid(x, y)}</td>" for y in y4) + "</tr>" for x in directors)
        fin = lambda name, y, label: self.money((self.s.financials.get(y) or {}).get(name), f"{label}, {y}")                      # noqa: E731
        subs = "".join(f'<tr><td>{n}</td><td>{self.txt(x.get("name"), "Allottee")}</td><td>{self.count(x)}</td><td>{self.amount(x)}</td></tr>'
                       for n, x in enumerate(shown, 1))
        proposed = "".join(f'<tr><td>{self.txt(x.get("name"), "Allottee")}</td><td>'
                           f'{str(x["percent_after"]) + "%" if x.get("percent_after") is not None else self._miss("% held after the issue") + "%"}</td></tr>' for x in shown)
        brk = '<hr style="page-break-before:always">'
        default = lambda key, name: (f"<tr><td>{name}</td><td>{self.said(key)}</td>" + "".join(                                  # noqa: E731
            f'<td>{"NIL" if ((i.get("disclosures") or {}).get(key) or {}).get("standard") else ("As stated" if self.answered(key) else B)}</td>' for _ in range(2)) + "</tr>")
        address = self.person(a0, "address", "Address") if self.who else B
        return f"""<p style="text-align:center"><b>{self.company}</b><br>CIN: {self.cin}<br>REGISTERED OFFICE: {self.regd}</p>
<h2 style="text-align:center">FORM PAS – 4</h2>
<p style="text-align:center"><b>PRIVATE PLACEMENT OFFER CUM APPLICATION LETTER</b><br>DATED: {self.dated}</p>
<p style="text-align:right"><b>PRIVATE AND CONFIDENTIAL</b><br>APPLICATION NUMBER: {self.txt(i.get("application_no"), "Application no.")}</p>
<p>To,<br><b>{self.txt(a0.get("name"), "Allottee") if self.who else B}</b></p>
<p>Dear Investor,</p>
<p>We are happy to inform you that the Board of Directors and Members of <b>{self.company}</b> (the “Company”) at the Board Meeting
held on {self.d_board}, and the Extraordinary General Meeting held on {self.d_egm} have approved (in case of the Members, by means of a
special resolution) to offer you on preferential basis through private placement, <b>{num} ({num_words}) {self.sec}</b> of face
value of {self.fv} each at a premium of {self.prem} ({self.prem_words} only) each aggregating to <b>{total}</b> ({total_words} only).</p>
<p>Your attention is drawn to Rule 14 of the Companies (Prospectus &amp; Allotment of Securities) Rules, 2014 which makes it
mandatory that the payment must be made from your bank account only. This application form is accompanied by the private
placement offer cum application letter (Form No. PAS-4). We request you to return, within the offer period, the duly executed
Share Application Form appended in Part B, and wire the investment amount to the following account of the Company:</p>
<table>
<tr><td>Pay to (A/c No.)</td><td>{self.txt(i.get("bank_account_no"), "Bank account number")}</td></tr>
<tr><td>SWIFT code</td><td>{self.txt(i.get("bank_swift"), "SWIFT code")}</td></tr>
<tr><td>Ultimate Beneficiary</td><td>{self.company}</td></tr>
<tr><td>Bank</td><td>{self.txt(i.get("bank_name"), "Bank")}</td></tr>
<tr><td>Branch / Address</td><td>{self.txt(i.get("bank_branch"), "Bank branch")}</td></tr>
<tr><td>IFSC Code</td><td>{self.txt(i.get("bank_ifsc"), "IFSC")}</td></tr>
<tr><td>MICR Code</td><td>{self.txt(i.get("bank_micr"), "MICR code")}</td></tr>
</table>
<p>By order of the Board<br>For <b>{self.company}</b><br><br>____________________<br>{sig}, Director (DIN: {din})</p>

<h3>DISCLAIMER</h3>
<p>This private placement offer cum application letter (“Offer Letter”) has been prepared to provide general information about
the Company and the terms and conditions including the nature of the securities to be issued to the following investor, as
required under Section 42 of the Companies Act, 2013 read with Rule 14(3) of the Companies (Prospectus and Allotment of
Securities) Rules, 2014.</p>
<table><tr><th>Sl. No.</th><th>Subscribers</th><th>No. of {self.sec}</th><th>Subscription Price (Rs.)</th></tr>
{subs}
{self._totals(2, shown)}</table>
<p>This Offer Letter does not constitute an offer to the public generally to subscribe for or otherwise acquire the securities
of the Company. This Offer Letter is not intended to be circulated to more than 200 (Two Hundred) persons in the aggregate in
financial year {fy_of(i["start_date"])}. The Offer Letter is for the exclusive use of the investor to whom it is delivered and shall not be
circulated or distributed to third parties. Any application by a person to whom this Offer Letter has not been addressed shall
be rejected.</p>

<h3>DEFINITIONS AND ABBREVIATIONS</h3>
<table><tr><th>Term</th><th>Description</th></tr>
<tr><td>Act or Companies Act</td><td>shall mean the Companies Act, 2013, as amended, modified or re-enacted from time to time.</td></tr>
<tr><td>“We”, “us”, “our”, “the Company”, “Issuer”</td><td>{self.company}</td></tr>
<tr><td>Articles / Articles of Association</td><td>shall mean the articles of association of the Company, as amended.</td></tr>
<tr><td>Board / Board of Directors</td><td>shall mean the board of directors of the Company as constituted from time to time, including any committees thereof.</td></tr>
<tr><td>Director(s)</td><td>shall mean director(s) on the Board of the Company, as appointed from time to time.</td></tr>
<tr><td>Financial Year / FY</td><td>shall mean the period of twelve months commencing from April 1 and ending on March 31, unless otherwise stated.</td></tr>
<tr><td>Rs. / INR</td><td>shall mean Indian Rupees.</td></tr>
<tr><td>Investor</td><td>shall mean the person named in the disclaimer to this Offer Letter.</td></tr>
<tr><td>Memorandum of Association</td><td>shall mean the Memorandum of Association of the Company.</td></tr>
<tr><td>RoC / ROC</td><td>shall mean the Registrar of Companies, {self.roc()}.</td></tr>
</table>

{brk}<h2 style="text-align:center">FORM NO. PAS-4</h2>
<p style="text-align:center"><b>PRIVATE PLACEMENT OFFER CUM APPLICATION LETTER</b><br>
<i>[Pursuant to section 42 read with section 62 of the Companies Act, 2013 and rule 14(3) of the Companies (Prospectus and Allotment of Securities) Rules, 2014]</i></p>
<p style="text-align:center"><b>ISSUE OF {self.num} ({self.num_words}) {self.sec.upper()} OF FACE VALUE OF {self.fv} AT A PREMIUM OF {self.prem} EACH AGGREGATING TO {self.total} ON A PREFERENTIAL BASIS THROUGH PRIVATE PLACEMENT.</b></p>

<h3>GENERAL INFORMATION</h3>
<table>
<tr><td>Name, registered &amp; corporate office</td><td>Name: {self.company}<br>Registered Office: {self.regd}<br>Email: {self.txt(c.get("email"), "Company e-mail")} · Website: {self.txt(c.get("website"), "Company website")} · Contact: {self.txt(c.get("phone"), "Company phone")}</td></tr>
<tr><td>CIN</td><td>{self.cin}</td></tr>
<tr><td>Date of incorporation of the Company</td><td>{self.day(c.get("date_of_incorporation"), "Date of incorporation")}</td></tr>
<tr><td>Business carried on by the Company and its subsidiaries</td><td>{self.txt(c.get("business"), "Business of the company")}</td></tr>
<tr><td>Default in annual filing under the Act</td><td>{self.said("annual_filing")}</td></tr>
</table>
<p><b>Brief particulars of the management of the Company.</b> The management is carried out by the Board of Directors duly
constituted under the Articles of Association and the relevant provisions of the Companies Act. Details of the Directors:</p>
<table><tr><th>Sl No.</th><th>Name</th><th>Address</th><th>DIN</th><th>Occupation</th></tr>{dir_rows}</table>
<p><b>Management's perception of risk factors.</b> {self.said("risk_factors")}</p>
<p><b>Details of default (statutory dues, debentures, deposits, bank/FI loans):</b></p>
<table><tr><th>Particulars</th><th>Amount (INR)</th><th>Duration of default</th><th>Present status</th></tr>
{default("default_statutory_dues", "Statutory dues")}
{default("default_debentures", "Debentures and interest thereon")}
{default("default_deposits", "Deposits and interest thereon")}
{default("default_loans", "Loan from any bank or financial institution")}</table>
<p><b>Nodal / compliance officer:</b> {self.officer() if self.has_officer else self.officer() + ", " + B}; Address: {self.txt(i.get("officer_address"), "Officer's address")}; Phone: {self.txt(i.get("officer_phone"), "Officer's phone")}; E-mail: {self.txt(i.get("officer_email"), "Officer's e-mail")}.</p>

<h3>PARTICULARS OF THE OFFER</h3>
<table><tr><th>Particulars</th><th>Details</th></tr>
<tr><td>Financial position (Net Worth) for the last 3 financial years</td><td>{" · ".join(f'{y}: {fin("net_worth", y, "Net worth")}' for y in y3)}</td></tr>
<tr><td>Date of passing of Board resolution</td><td>{self.d_board}</td></tr>
<tr><td>Date of passing of resolution in the general meeting authorizing the offer</td><td>{self.d_egm}</td></tr>
<tr><td>Kinds of securities offered, class and total number</td><td>Kind: {self.sec}; Class: {esc(self.cls)}; Total: {self.num} ({self.num_words})</td></tr>
<tr><td>Price (including premium) and justification of price</td><td>Issued at a premium of {self.prem}, total consideration {self.total}. The price has been arrived at by the Board on the basis of the valuation report dated {self.v_report} issued by {self.v_name} (Registration No. {self.v_ibbi}), undertaken as per the {self.v_method}.</td></tr>
<tr><td>Name &amp; address of the valuer and basis</td><td>{self.v_name}; value per security {self.v_per}; {self.v_method}</td></tr>
<tr><td>Relevant date with reference to which the price has been arrived at</td><td>{self.v_relevant}</td></tr>
<tr><td>Class of persons to whom the allotment is proposed</td><td>{"; ".join(self.txt(x.get("name"), "Allottee") for x in shown)}</td></tr>
<tr><td>Intention of promoters/directors/KMP to subscribe</td><td>{self.said("intention_to_subscribe")}</td></tr>
<tr><td>Proposed time within which the allotment shall be completed</td><td>Within 60 (sixty) days from the date of receipt of funds.</td></tr>
<tr><td>Names of the proposed allottees and % of post-placement capital</td><td><table><tr><th>Name of the investor</th><th>% of post private placement capital*</th></tr>{proposed}</table>*on a fully diluted basis</td></tr>
<tr><td>Change in control, if any</td><td>{self.said("change_in_control")}</td></tr>
<tr><td>No. of persons to whom allotment already made during the year</td><td>{self.said("prior_allotments")} (refer the existing share-capital allotment history below).</td></tr>
<tr><td>Justification for allotment for consideration other than cash</td><td>{"N.A." if cash else self.txt(i.get("consideration_details"), "Details of consideration other than cash")}</td></tr>
<tr><td>Amount which the Company intends to raise</td><td>{self.total} ({self.total_words} only)</td></tr>
<tr><td>Terms of raising of securities</td><td>As per Annexure E (terms of {self.sec}).</td></tr>
<tr><td>Proposed time schedule for which the Offer Letter is valid</td><td>{i.get("offer_validity_days") or 30} days from the date of circulation of the offer.</td></tr>
<tr><td>Purposes and objects of the Offer</td><td>{self.said("objects")}</td></tr>
<tr><td>Contribution by promoters or directors</td><td>{self.said("promoter_contribution")}</td></tr>
<tr><td>Principal terms of assets charged as security</td><td>{self.said("charged_assets")}</td></tr>
<tr><td>Significant / material orders of regulators, courts, tribunals</td><td>{self.said("material_orders")}</td></tr>
<tr><td>Pre-issue and post-issue shareholding pattern</td><td>Enclosed as Annexure A.</td></tr>
</table>

<h3>MODE OF PAYMENT FOR SUBSCRIPTION</h3>
<p>☐ Cheque &nbsp;&nbsp; ☐ Demand Draft &nbsp;&nbsp; ☐ Other Banking Channels</p>

{brk}<h3>DISCLOSURES WITH REGARD TO INTEREST OF DIRECTORS, LITIGATION ETC.</h3>
<table><tr><th>Particulars</th><th>Details</th></tr>
<tr><td>Financial / material interest of directors, promoters or KMP in the Offer</td><td>{self.said("directors_interest")}</td></tr>
<tr><td>Litigation against any promoter in the last 3 years</td><td>{self.said("litigation")}</td></tr>
<tr><td>Auditor reservations / qualifications in the last 5 years</td><td>Please refer Annexure D.</td></tr>
<tr><td>Inquiries / inspections / investigations in the last 3 years</td><td>{self.said("investigations")}</td></tr>
<tr><td>Material frauds against the Company in the last 3 years</td><td>{self.said("frauds")}</td></tr>
</table>
<p><b>Remuneration of Directors (current year and last 3 financial years):</b></p>
<table><tr><th>Name</th><th>Designation</th>{"".join(f"<th>FY {y}</th>" for y in y4)}</tr>{remun}</table>
<p>Related party transactions for the preceding 3 years are enclosed as Annexure B.</p>

{brk}<h3>FINANCIAL POSITION OF THE COMPANY</h3>
<p><b>(i) Authorised Share Capital</b></p>
<table><tr><th>Particulars</th><th>Nominal Value (INR)</th></tr>{"".join(line(k, r["auth"]) for k, r in cap.items())}
<tr><td><b>Total</b></td><td><b>{inr(summed("auth"))}</b></td></tr></table>
<p><b>(ii) Issued, subscribed &amp; paid-up share capital before the Offer</b></p>
<table><tr><th>Particulars</th><th>Nominal Value (INR)</th></tr>{"".join(line(k, r["before"]) for k, r in cap.items())}
<tr><td><b>Total</b></td><td><b>{inr(summed("before"))}</b></td></tr></table>
<p><b>(iii) Size of the present Offer:</b> {self.num} ({self.num_words}) {self.sec} of face value {self.fv} each at a premium of {self.prem} each, aggregating to {self.total} ({self.total_words} only).</p>
<p><b>(iv) Paid-up capital after the Offer:</b> {inr(summed("after"))}. <b>Securities Premium Account</b> — before the Offer: {self.money(i.get("securities_premium_before"), "Securities premium before the issue")}; after the Offer: {self.money(i.get("securities_premium_after"), "Securities premium after the issue")}.</p>
<p><b>Profits of the Company (before &amp; after tax) for the last 3 financial years:</b></p>
<table><tr><th>Particulars</th>{"".join(f"<th>FY {y}</th>" for y in y3)}</tr><tr><td>Profit/(loss) before tax</td>{"".join(f'<td>{self._miss("Profit before tax, last 3 years")}</td>' for _ in y3)}</tr><tr><td>Profit/(loss) after tax</td>{"".join(f'<td>{fin("net_profit", y, "Profit after tax")}</td>' for y in y3)}</tr></table>
<p><b>Dividends declared:</b> {self.said("dividends")} <b>Cash flow statements</b> are enclosed as Annexure C.
{self.said("accounting_policies")}</p>

<h3>DECLARATION</h3>
<p>The Directors of the Company hereby declare that (a) the Company has complied with the provisions of the Act and the rules
made thereunder; (b) compliance with the Act and the rules does not imply that payment of dividend or interest or repayment of
debentures, if applicable, is guaranteed by the Central Government; and (c) the monies received under the offer shall be used
only for the purposes and objects indicated in this Offer Letter. I, the undersigned, am authorised by the Board of Directors
vide resolution dated {self.d_board} to sign this form and declare that all the requirements of the Companies Act, 2013 and the
rules made thereunder in respect of the subject matter of this form have been complied with, and that whatever is stated herein
is true, correct and complete.</p>
<p>____________________<br>{sig}, Director (DIN: {din})<br>Date: {self.dated}</p>
<p><b>Attachments:</b> Annexure A — pre-issue &amp; post-issue shareholding pattern; Annexure B — related party transactions; Annexure C — cash flow statement; Annexure D — auditor reservations/qualifications; Annexure E — terms of {self.sec}; Copy of Board resolution; Copy of shareholders' resolution; Copy of valuation report.</p>

{brk}<h2 style="text-align:center">PART – B &nbsp; APPLICATION FORM</h2>
<table>
<tr><td>i) Name of the applicant</td><td>{self.txt(a0.get("name"), "Allottee") if self.who else B}</td></tr>
<tr><td>ii) Father's name</td><td>{esc(a0["father_or_spouse_name"]) if a0.get("father_or_spouse_name") else ("NA" if self.who else B)}</td></tr>
<tr><td>iii) Address</td><td>{address}</td></tr>
<tr><td>iv) Phone number</td><td>{self.person(a0, "phone", "Phone") if self.who else B}</td></tr>
<tr><td>v) Email ID</td><td>{self.person(a0, "email", "E-mail") if self.who else B}</td></tr>
<tr><td>vi) PAN</td><td>{self.person(a0, "pan", "PAN") if self.who else B}</td></tr>
<tr><td>vii) Bank account details</td><td>Name: {B} · A/c No.: {B} · IFSC: {B}</td></tr>
<tr><td>viii) FEMA (Non-Debt Instruments) Rules, 2019</td><td>☐ not required &nbsp;&nbsp; ☐ required and obtained (enclosed)</td></tr>
</table>
<p>To,<br>The Board of Directors, {self.company}</p>
<p>Pursuant to the Letter of Offer dated {self.dated} enclosing this application form, I/we accept to subscribe for
<b>{num} ({num_words}) {self.sec}</b> of face value {self.fv} at a premium of {self.prem} each, forming total consideration of
{total} ({total_words} only). The application/subscription money will be paid by electronic banking channels / cheque to
the Company's bank account no. {self.txt(i.get("bank_account_no"), "Bank account number")} with {self.txt(i.get("bank_name"), "Bank")}.</p>
<p>(Name and signature of the investor)<br>Date: {self.applied()}<br><br>Initial of the officer of the Company designated to keep the record: {self.officer()}</p>

{brk}<h2 style="text-align:center">ANNEXURE A</h2>
<p style="text-align:center"><b>PRE-ISSUE AND POST-ISSUE SHAREHOLDING PATTERN OF THE COMPANY</b></p>
<p><b>Equity Shares</b></p>
{self.pattern("Equity")}
<p><b>Preference Shares</b></p>
{self.pattern("Preference")}"""

    def answered(self, key: str) -> bool:
        a = (self.i.get("disclosures") or {}).get(key) or {}
        return bool(a.get("text") or (a.get("standard") and STATEMENTS[key].standard))

    @staticmethod
    def applied() -> str:
        return B                                           # the investor dates the form on signing it

    def roc(self) -> str:
        city = re.sub(r"^\s*(registrar of companies|roc)\b[\s,:-]*", "", str(self.s.company.get("roc") or ""), flags=re.I)
        return esc(city) if city.strip() else self._miss("Registrar of Companies")

    def pattern(self, cls: str) -> str:
        """Holdings by category before and after: the register of members, then the proposed allottees on top."""
        before: dict[str, int] = {}
        for m in self.s.members if self.s.members_before is None else self.s.members_before:
            if m["cls"] == cls:
                before[m.get("category") or "Others"] = before.get(m.get("category") or "Others", 0) + (m["shares"] or 0)
        after = dict(before)
        if self.cls == cls:
            people = self.s.allottees or [{"number_of_securities": self.i.get("number_of_securities")}]
            for a in people:
                name = next((k for k in before if k.lower() == str(a.get("category") or "").strip().lower()), a.get("category") or "Proposed allottees")
                after[name] = after.get(name, 0) + (a.get("number_of_securities") or 0)
        have = self.i.get(f"existing_{cls.lower()}_shares") or 0
        if have != sum(before.values()):
            self._miss(f"{cls} shareholding pattern: the register of members ({group(sum(before.values()))}) does not agree with the existing shares ({group(have)})")
        head = "<table><tr><th>Category</th><th>Pre-Issue (No.)</th><th>Pre %</th><th>Post-Issue (No.)</th><th>Post %</th></tr>"
        t0, t1 = sum(before.values()), sum(after.values())
        if not t1:
            return head + f"<tr><td>{B}</td><td>______</td><td>____%</td><td>______</td><td>____%</td></tr></table>"
        pct = lambda n, t: f"{round(100 * n / t, 2):g}%" if t else "—"                                                           # noqa: E731
        rows = "".join(f"<tr><td>{esc(k)}</td><td>{group(before.get(k, 0))}</td><td>{pct(before.get(k, 0), t0)}</td><td>{group(n)}</td><td>{pct(n, t1)}</td></tr>"
                       for k, n in after.items())
        return head + rows + f"<tr><td><b>Grand Total</b></td><td><b>{group(t0)}</b></td><td></td><td><b>{group(t1)}</b></td><td></td></tr></table>"

    # ---- the letter that goes with it
    def covering_letter(self) -> str:
        a = self.who or {}
        sec = self.sec if re.search(r"share|ccps|debenture|securit|warrant", self.cls, re.I) or self.cls == "Other" else self.cls + " Shares"
        num, num_words, total, total_words = self.offered()
        everyone = sum((x.get("due") or 0 for x in self.s.allottees), Decimal(0)) or self.i.get("total_amount")
        sig, din = self.signatory()
        name = self.txt(a.get("name"), "Allottee")
        serial = esc(self.i["offer_serial_no"]) if self.i.get("offer_serial_no") else self._miss("Offer letter serial no.", "____") + " / " + fy_of(self.i["start_date"])
        return f"""<p>Sr. No. {serial}</p>
<p>To,<br>Name: <b>{name}</b><br>Address: {self.person(a, "address", "Address")}</p>
<p>Dear Sir/Madam,</p>
<p>We are happy to inform you that the Board of Directors and Members of <b>{self.company}</b> (the “Company”) at the Board Meeting held on {self.d_board}, and the Extra-Ordinary General Meeting held on {self.d_egm} have approved (in case of the Members, by means of a Special Resolution) to offer you on a private placement basis <b>{num} ({num_words}) {sec}</b> (the “Subscription Shares”) at an Issue Price of {self.price} per share having Face Value of {self.fv} each with a premium of {self.prem} ({self.prem_words} only) per share, for a consideration of <b>{total}</b> ({total_words} only). Copies of board resolutions and extra-ordinary resolutions are annexed to this private placement offer and application letter (“Offer Letter”).</p>
<p>This Offer Letter has been prepared to provide general information about the Company and other terms and conditions including the nature of the securities to be issued to the following investor, as required under Section 42 of the Companies Act, 2013, read with Rule 14(3) of the Companies (Prospectus and Allotment of Securities) Rules, 2014.</p>
<p>Please note that this Offer Letter is being issued in respect of the proposed issuance of securities to various Investors aggregating to a total Subscription Amount of <b>{self.money(everyone, "Total amount")}</b> ({self.words(everyone, "Total amount", " Rupees")} only) (the “Total Issue”).</p>
<p>The proposed allocation in the Total Issue is as set out in the table below:</p>
<table>
<tr><td><b>Sr. No.</b></td><td><b>Investor</b></td><td><b>Subscription Consideration (Amount in INR)</b></td><td><b>Subscription Securities</b></td></tr>
<tr><td>1</td><td>{name}</td><td>{total} ({total_words} only)</td><td>{num} ({num_words}) {sec}</td></tr>
</table>
<p>If you wish to subscribe to the above securities basis the disclosures and terms set out in this Offer Letter, kindly return, within the offer period, duly executed Part B, appended in Form PAS-4, herewith.</p>
<p>For <b>{self.company}</b></p>
<p>________________________________________<br><b>{sig}</b><br>DIRECTOR<br>(DIN: {din})<br>Date: {self.dated}<br>Place: {B}</p>
<p>[Form PAS-4 Follows]</p>"""

    # ---- resolutions and notice
    def board_offer(self) -> str:
        investor = "investors" if len(self.s.allottees) > 1 else "investor"
        return f"""{self.head()}
<p style="text-align:center"><b>EXTRACT OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS HELD ON {self.d_board}</b></p>
<p><b>OFFER OF SECURITIES ON A PRIVATE PLACEMENT BASIS</b></p>
<p>"<b>RESOLVED THAT</b> pursuant to the provisions of Section 42 and Section 62(1)(c) of the Companies Act, 2013 read with
Rule 14 of the Companies (Prospectus and Allotment of Securities) Rules, 2014, and subject to the approval of the members,
the consent of the Board be and is hereby accorded to offer, issue and allot <b>{self.num} ({self.num_words}) {self.sec}</b> of face
value {self.fv} each at a price of {self.price} per security (including a premium of {self.prem}), aggregating to {self.total}, on a
private placement basis to the identified {investor} {self.names(pan=False, bold=True)}.</p>
<p>"<b>RESOLVED FURTHER THAT</b> the valuation report issued by {self.v_name} (IBBI Reg. {self.v_ibbi}) dated {self.v_report} determining
the value per security at {self.v_per} by the {self.v_method} be and is hereby taken on record, and that the draft Private Placement
Offer cum Application Letter in Form PAS-4 be and is hereby approved.</p>
<p>"<b>RESOLVED FURTHER THAT</b> a separate bank account be opened with a scheduled bank for the receipt of the application
money, and that an Extraordinary General Meeting of the members be convened to seek approval by way of a special resolution."</p>
{self.people_table()}
<p>Certified to be true.<br><br>For {self.company}<br><br>____________________<br>Director (DIN: ______)</p>"""

    def egm_notice(self) -> str:
        many = len(self.s.allottees) > 1
        return f"""{self.head()}
<p style="text-align:center"><b>NOTICE OF EXTRAORDINARY GENERAL MEETING</b></p>
<p>Notice is hereby given that an Extraordinary General Meeting of the members of {self.company} will be held on {self.d_egm}{esc(self.s.general_at)
    or self._miss("Time and place of the general meeting (link the meeting under Details)", "")} to
transact the following business:</p>
<p><b>SPECIAL BUSINESS</b></p>
<p><b>Item 1 — Offer of securities on a private placement basis (Special Resolution):</b></p>
<p>"<b>RESOLVED THAT</b> pursuant to Section 42 and 62(1)(c) of the Companies Act, 2013 read with Rule 14 of the Companies
(Prospectus and Allotment of Securities) Rules, 2014, the consent of the members be and is hereby accorded to the Board to
offer, issue and allot <b>{self.num} {self.sec}</b> of face value {self.fv} each at {self.price} per security (premium {self.prem}),
aggregating to {self.total}, on a private placement basis to {self.names(pan=False, bold=False)}."</p>
{self.people_table()}
<h4>EXPLANATORY STATEMENT (Pursuant to Section 102 of the Companies Act, 2013)</h4>
<table><tr><th>Particulars</th><th>Details</th></tr>
<tr><td>Particulars of the offer / date of board approval</td><td>{self.num} {self.sec}; approved by the Board on {self.d_board}</td></tr>
<tr><td>Kind of security / price</td><td>{self.sec}; {self.price} per security (face value {self.fv}, premium {self.prem})</td></tr>
<tr><td>Basis / justification of price</td><td>Valuation report of {self.v_name} (IBBI Reg. {self.v_ibbi}) dated {self.v_report}; {self.v_per} per security by the {self.v_method} (relevant date {self.v_relevant})</td></tr>
<tr><td>Amount to be raised</td><td>{self.total} ({self.total_words})</td></tr>
<tr><td>{"Names of the proposed allottees" if many else "Name of the proposed allottee"}</td><td>{self.names(pan=True, bold=False).replace("table below", "table above")}</td></tr>
<tr><td>Change in control, if any</td><td>{self.said("change_in_control", "There will be no change in control pursuant to this offer.")}</td></tr>
</table>
<p>By order of the Board, for {self.company}<br><br>____________________<br>Director (DIN: ______)</p>"""

    def board_allotment(self) -> str:
        return f"""<h3 style="text-align:center">{self.company}</h3>
<p style="text-align:center"><b>EXTRACT OF THE RESOLUTION PASSED AT THE MEETING OF THE BOARD OF DIRECTORS HELD ON {self.d_allot}</b></p>
<p><b>ALLOTMENT OF SECURITIES ON A PRIVATE PLACEMENT BASIS</b></p>
<p>"<b>RESOLVED THAT</b> pursuant to Section 42 of the Companies Act, 2013 read with Rule 14, and the special resolution of the
members passed on {self.d_egm}, and the application money having been received in the separate bank account, the Board hereby
allots <b>{self.num} ({self.num_words}) {self.sec}</b> of face value {self.fv} each at {self.price} per security (premium {self.prem}),
aggregating to {self.total}, to {self.names(pan=True, bold=True)}.</p>
<p>"<b>RESOLVED FURTHER THAT</b> the return of allotment in Form PAS-3 be filed with the Registrar of Companies within fifteen
days of this allotment, and that the share certificates be issued within two months of allotment, and the Register of Members
(Form MGT-1) be updated accordingly."</p>
{self.people_table().replace("ARE OFFERED", "ARE ALLOTTED")}
<p>Certified to be true.<br><br>For {self.company}<br><br>____________________<br>Director (DIN: ______)</p>"""

    # ---- records and lists
    def pas5(self) -> str:
        i, people = self.i, self.s.allottees
        rows = [("Date of the offer", self.day(i.get("offer_letter_date"), "Date the offer letter was issued")),
                ("Securities offered", f"{self.num} {self.sec} ({self.sec})"), ("Price per security / total", f"{self.price} / {self.total}")]
        if len(people) < 2:
            one = people[0] if people else {}
            rows += [("Name of person to whom offer is made", self.txt(one.get("name"), "Allottee")), ("Address", self.txt(one.get("address"), "Address of the allottee")),
                     ("PAN / E-mail", f'{self.txt(one.get("pan"), "PAN of the allottee")} / {self.txt(one.get("email"), "E-mail of the allottee")}')]
        rows.append(("Bank account for application money", self.txt(i.get("bank_account_no"), "Bank account number")))
        table = ""
        if len(people) > 1:
            table = "<p><b>Persons to whom the offer is made</b></p>\n<table><tr><th>Sl. No.</th><th>Name</th><th>Address</th><th>PAN / E-mail</th><th>Securities offered</th><th>Amount</th></tr>" + "".join(
                f'<tr><td>{n}</td><td>{esc(a["name"])}</td><td>{self.person(a, "address", "Address")}</td><td>{self.person(a, "pan", "PAN")} / {self.person(a, "email", "E-mail")}</td>'
                f'<td>{self.count(a)}</td><td>{self.amount(a)}</td></tr>' for n, a in enumerate(people, 1)) + self._totals(4) + "</table>"
        return f"""<h2 style="text-align:center">FORM PAS-5</h2>
<p style="text-align:center"><i>[Record of a private placement offer kept under Rule 14(3)]</i></p>
<p><b>{self.company}</b> — CIN: {self.cin}</p>
<table><tr><th>Particulars</th><th>Details</th></tr>
{"".join(f"<tr><td>{k}</td><td>{x}</td></tr>" for k, x in rows)}
</table>
{table}
<p>This record is maintained at the registered office of the Company.</p>"""

    def allottee_list(self) -> str:
        people = self.s.allottees or [{}]

        def details(a: dict) -> str:
            bits = [f'<b>{self.txt(a.get("name"), "Allottee")}</b>', self.person(a, "address", "Address")]
            bits += [f"{label}: {esc(a[k])}" for k, label in (("occupation", "Occupation"), ("pan", "PAN"), ("email", "Email")) if a.get(k)]
            if a and not a.get("pan"):
                self._miss("PAN of an allottee")
            return "<br>".join(bits)
        rows = "".join(f'<tr><td>{n}.</td><td>{details(a)}</td><td>{self.person(a, "nationality", "Nationality")}</td><td>{self.count(a)}</td>'
                       f'<td>{self.amount(a)}</td></tr>' for n, a in enumerate(people, 1))
        cash = (self.i.get("consideration_type") or "Cash") == "Cash"
        return f"""<h3 style="text-align:center">List of Allottees</h3>
<p style="text-align:center"><b>Table A</b></p>
<table>
<tr><td>Name of the Company</td><td><b>{self.company}</b></td></tr>
<tr><td>Date of allotment</td><td>{self.d_allot}</td></tr>
<tr><td>Type of share allotted (Equity or Preference)</td><td>{esc(self.cls)}</td></tr>
<tr><td>Nominal Amount per share (in Rs.)</td><td>{self.fv}</td></tr>
<tr><td>Premium / (Discount) amount per share (in Rs.)</td><td>{self.prem}</td></tr>
<tr><td>Total number of allottees</td><td>{len(self.s.allottees)}</td></tr>
<tr><td>Brief particulars in respect of terms and condition, voting rights etc.</td><td>{esc(self.i["security_terms"]).replace(chr(10), "<br>") if self.i.get("security_terms") else self._miss("Terms of the security", "Annexure ______")}</td></tr>
</table>
<p style="margin-top:12px"><b>Table-B</b><br>(List of allottees, applicable in case of allotment of shares payable {"in cash" if cash else "for consideration other than cash"})</p>
<table>
<tr><th>Sl. No</th><th>Name, address, occupation of Allottee, PAN and email ID</th><th>Nationality of the Allottee</th><th>Number of shares allotted</th><th>Total amount Paid (including premium) (Rs.)</th></tr>
{rows}
{self._totals(3)}
</table>
<p style="margin-top:14px">For <b>{self.company}</b><br><br>____________________<br>Director (DIN: ________)<br>Address: {B}</p>"""

    def capital_statement(self) -> str:
        cap = self.capital()

        def table(key: str) -> str:
            rows = "".join(f"<tr><td>{k}</td><td>{group(r[key][0])}</td><td>{inr(r[key][1])}</td><td>{inr(r[key][0] * r[key][1])}</td></tr>" for k, r in cap.items())
            n, amount = self._sum(cap, key)
            return (f"<table><tr><th>Class</th><th>No. of shares</th><th>Face value</th><th>Amount</th></tr>{rows}\n"
                    f"<tr><td><b>Total</b></td><td><b>{group(n)}</b></td><td></td><td><b>{inr(amount)}</b></td></tr></table>")
        (n0, a0), (n1, a1) = self._sum(cap, "before"), self._sum(cap, "after")
        return f"""<h3 style="text-align:center">{self.company} — SHARE CAPITAL STATEMENT</h3>
<h4>Prior to the private placement</h4>
{table("before")}
<h4>Post the private placement</h4>
{table("after")}
<p>Authorized capital: {inr(self._sum(cap, "auth")[1])}. Increase pursuant to this issue: {group(n1 - n0)} securities ({inr(a1 - a0)}).</p>"""

    @staticmethod
    def _sum(cap: dict, key: str) -> tuple[int, Decimal]:
        return sum(r[key][0] for r in cap.values()), sum((r[key][0] * r[key][1] for r in cap.values()), Decimal(0))

    def mgt1(self) -> str:
        classes = list(dict.fromkeys(m["cls"] for m in self.s.members)) or ["Equity"]
        if not self.s.members:
            self._miss("Register of members (no shareholding is recorded for the company)")
        out = []
        for cls in classes:
            mine = [m for m in self.s.members if m["cls"] == cls]
            total = sum(m["shares"] or 0 for m in mine)
            body = "".join(f"""<tr><td>{esc(m.get("folio") or "")}</td><td>{esc(m["name"])}<br>{esc(m.get("address") or "")}</td><td>{esc(m.get("category") or "")}</td>
<td>{esc(m.get("pan") or "")}</td><td>{fmt_date(m.get("since"))}</td><td>{group(m["shares"])}</td>
<td>{esc(m["distinctive_from"]) + "–" + esc(m.get("distinctive_to") or "") if m.get("distinctive_from") else ""}</td><td>{esc(m.get("certificate_no") or "")}</td>
<td></td><td></td><td></td><td></td></tr>""" for m in mine) or "<tr><td>" + B + "</td>" + "<td></td>" * 11 + "</tr>"
            out.append(f"""<h3>Class of shares: {esc(cls)}</h3>
<p>Nominal value per share: {inr(mine[0]["face_value"]) if mine else B} &nbsp;·&nbsp; Total shares held (this class): <b>{group(total)}</b></p>
<table><tr><th>Folio</th><th>Name &amp; address of member</th><th>Status / Occupation</th><th>PAN / CIN</th><th>Member since</th><th>Shares</th><th>Distinctive Nos.</th><th>Cert. No.</th><th>Amount paid</th><th>Beneficial owner</th><th>Nominee</th><th>Remarks</th></tr>{body}</table>""")
        return f"""<h2 style="text-align:center">FORM NO. MGT-1</h2>
<p style="text-align:center"><b>REGISTER OF MEMBERS</b><br>
<i>[Pursuant to section 88(1)(a) of the Companies Act, 2013 and rule 3(1) of the Companies (Management and Administration) Rules, 2014]</i></p>
<p><b>Name of the company:</b> {self.company}<br><b>Registered office address:</b> {self.regd}</p>
<p><i>(To be maintained separately for each class of shares.)</i></p>
{"".join(out)}
<p style="margin-top:14px">Authenticated for and on behalf of <b>{self.company}</b><br><br>____________________<br>{self.officer() if self.has_officer else "Authorised Signatory"}</p>"""


def draft(src: Source, kind: str, who: dict | None = None) -> tuple[str, list[str]]:
    """(HTML, the names of the details it leaves blank)."""
    d = Draft(src, who)
    html = getattr(d, kind)()
    return html, d.missing


def fingerprint(src: Source, kind: str, who: dict | None = None) -> str:
    """Of everything but the day it is drafted on, so a version goes out of date only when a detail changes."""
    on, src.today = src.today, None
    try:
        return hashlib.sha256(draft(src, kind, who)[0].encode()).hexdigest()
    finally:
        src.today = on


def unanswered(issue: dict, kind: str) -> list[str]:
    """The statements this document makes that nobody has answered yet."""
    if kind not in NEEDS_STATEMENTS:
        return []
    d = Draft(Source(issue, {}, None))
    return [STATEMENTS[k].label for k in (NEEDS_STATEMENTS[kind] or STATEMENTS) if not d.answered(k)]
