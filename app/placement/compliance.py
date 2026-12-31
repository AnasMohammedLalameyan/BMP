"""The private placement compliance check: a pure function over one issue, no database and no AI.

Ported from runCompliance() in the client's dashboard; tests/placement compares the two on recorded cases. Deliberate
differences, each with its own test:
  * share certificates are due two CALENDAR months after allotment (Sec 56(4)(b)); the client counted 60 days;
  * the 200-person limit counts the listed allottees, leaves out QIBs / ESOP, and adds the company's other issues of the
    same kind of security in the same financial year;
  * PAN is checked for every allottee, not one investor;
  * FC-GPR follows from allottees marked non-resident;
  * an action dated before the event it must follow is reported as that, not as exceeding the limit;
  * debentures and warrants do not add to the share capital.
Levels: fail, warn, pass, note (not applicable / for information)."""
from __future__ import annotations

import calendar
import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal

from ..drafting.fmt import fmt_date

PAN_PATTERN = r"^[A-Z]{5}[0-9]{4}[A-Z]$"
_PAN = re.compile(PAN_PATTERN)
_TBP = re.compile(r"to be provided", re.I)
PERSON_LIMIT = 200
SHARE_CLASS = {"Equity Shares": "equity", "Preference Shares (CCPS)": "preference"}


@dataclass
class Event:
    actual: date | None = None
    planned: date | None = None
    skipped: bool = False          # the step was marked not applicable

    @property
    def best(self) -> date | None:
        return self.actual or self.planned


@dataclass
class Allottees:
    listed: int = 0                # rows on the list
    counted: int = 0               # of those, the ones the 200-person limit counts
    securities: int = 0
    without_pan: int = 0
    bad_pan: int = 0
    non_resident: int = 0
    elsewhere: int = 0             # counted persons in the company's other issues, same security and financial year


@dataclass
class Facts:
    issue: dict                                       # the core.private_placement row
    events: dict[str, Event]                          # by step_key
    allottees: Allottees = field(default_factory=Allottees)
    mismatched: list[tuple[str, date, date]] = field(default_factory=list)   # (event, typed date, linked meeting's date)


def add_months(d: date, months: int) -> date:
    y, m = divmod(d.year * 12 + d.month - 1 + months, 12)
    return date(y, m + 1, min(d.day, calendar.monthrange(y, m + 1)[1]))


def inr(value) -> str:
    """Rupees with Indian digit grouping: 1234567.5 -> '₹ 12,34,567.50'."""
    n = Decimal(value or 0)
    whole, _, paise = f"{abs(n):.2f}".partition(".")
    head, tail = whole[:-3], whole[-3:]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    text = ",".join([*groups, tail]) + ("" if paise == "00" else "." + paise)
    return f"₹ {'-' if n < 0 else ''}{text}"


def capital_position(p: dict) -> dict:
    """Share capital before and after the issue, by class. Only equity and preference shares change it."""
    target = SHARE_CLASS.get(p.get("security_type") or "")
    added = int(p.get("number_of_securities") or 0) if target else 0
    out = {"classes": [], "authorised_shares": 0, "authorised_amount": Decimal(0), "before_shares": 0,
           "before_amount": Decimal(0), "after_shares": 0, "after_amount": Decimal(0), "added_shares": added}
    for cls in ("equity", "preference"):
        auth, held = int(p.get(f"authorised_{cls}_shares") or 0), int(p.get(f"existing_{cls}_shares") or 0)
        auth_value, value = Decimal(p.get(f"authorised_{cls}_value") or 0), Decimal(p.get(f"existing_{cls}_value") or 0)
        new = added if cls == target else 0
        if new and not value:
            value = Decimal(p.get("face_value") or 0)        # the first shares of this class
        row = {"cls": cls, "authorised_shares": auth, "authorised_amount": auth * auth_value, "before_shares": held,
               "before_amount": held * value, "after_shares": held + new, "after_amount": (held + new) * value}
        out["classes"].append(row)
        for k, v in row.items():
            if k != "cls":
                out[k] += v
    return out


def _days(a: date, b: date) -> int:
    return (b - a).days


def check(facts: Facts, today: date) -> list[dict]:
    p, ev, people = facts.issue, facts.events, facts.allottees
    out: list[dict] = []

    def add(level: str, title: str, detail: str, ref: str) -> None:
        out.append({"level": level, "title": title, "detail": detail, "ref": ref})

    def verdict(ok: bool, title: str, detail: str, ref: str, otherwise: str = "fail") -> None:
        add("pass" if ok else otherwise, title, detail, ref)

    price, face, premium = p.get("issue_price"), p.get("face_value"), p.get("premium")
    number, total, valuation = p.get("number_of_securities"), p.get("total_amount"), p.get("value_per_security")

    # ---- price and amounts
    if price is not None and valuation is not None:
        ok = price >= valuation
        verdict(ok, "Issue price vs. registered valuer's value",
                f"Issue price {inr(price)} {'is at or above' if ok else 'is BELOW'} the valuation of {inr(valuation)} per security.",
                "Sec 62(1)(c) · Sec 247 · Rule 14")
    else:
        add("warn", "Issue price vs. registered valuer's value",
            "Enter the issue price and the value per security to check the price against the valuation.", "Sec 247 · Rule 14")
    if None not in (price, face, premium):
        ok = abs((price - face) - premium) < 1
        verdict(ok, "Premium agrees with the price",
                f"Price {inr(price)} − face value {inr(face)} {'=' if ok else '≠'} stated premium {inr(premium)}.", "Sec 52 / 42")
    if None not in (price, number, total):
        ok = abs(price * number - total) < 2
        verdict(ok, "Total amount agrees with the price",
                f"Price × {number} securities = {inr(price * number)}, which {'matches' if ok else 'does NOT match'} "
                f"the stated total of {inr(total)}.", "Sec 42")

    # ---- the people
    offered = people.counted if people.listed else (p.get("identified_persons") or 0)
    if people.listed or p.get("identified_persons") is not None or people.elsewhere:
        persons = offered + people.elsewhere
        ok = persons <= PERSON_LIMIT
        more = f" (including {people.elsewhere} in this company's other issues of the same security this year)" if people.elsewhere else ""
        verdict(ok, "No more than 200 persons in a financial year",
                f"{persons} person(s){more}: {'within' if ok else 'EXCEEDS'} the limit of {PERSON_LIMIT}, "
                "which leaves out QIBs and employee stock options.", "Sec 42(2) · Rule 14(2)(b)")
    if people.listed and number is not None:
        ok = people.securities == number
        verdict(ok, "Allottee list adds up to the issue",
                f"The {people.listed} allottee(s) listed take {people.securities} securities; the issue is for {number}.",
                "Rule 14(6) (PAS-3)", "warn")
    if not people.listed:
        add("warn", "Allottee PAN", "No allottee is listed yet.", "KYC · Rule 14(6) (PAS-3)")
    else:
        bad = [f"{n} {what}" for n, what in ((people.without_pan, "without a PAN"), (people.bad_pan, "not in the PAN format")) if n]
        verdict(not bad, "Allottee PAN",
                f"Of {people.listed} allottee(s): {', '.join(bad)}. A person without a PAN gives a passport or CIN." if bad
                else f"All {people.listed} allottee(s) have a valid PAN.", "KYC · Rule 14(6) (PAS-3)", "warn")

    # ---- share capital
    cap = capital_position(p)
    if cap["authorised_amount"]:
        ok = cap["after_amount"] <= cap["authorised_amount"]
        verdict(ok, "Authorised capital is enough",
                f"Paid-up capital after allotment {inr(cap['after_amount'])} {'is within' if ok else 'EXCEEDS'} the authorised "
                f"capital {inr(cap['authorised_amount'])}.{'' if ok else ' Increase the authorised capital (Sec 61) before allotment.'}",
                "Sec 61 · Sec 13/14")
    elif cap["added_shares"]:
        add("warn", "Authorised capital is enough", "Enter the authorised capital to check that this issue fits within it.",
            "Sec 61 · Sec 13/14")

    # ---- valuation
    relevant = p.get("valuation_relevant_date")
    if relevant:
        days = abs(_days(relevant, p["start_date"]))
        ok = days <= 90
        verdict(ok, "Valuation is recent",
                f"The relevant date of the valuation ({fmt_date(relevant)}) is {days} day(s) from the start date: "
                f"{'within' if ok else 'beyond'} the 90 days generally relied upon.{'' if ok else ' Consider a fresh valuation.'}",
                "Rule 14 · FEMA pricing norms", "warn")
    pan = (p.get("valuer_pan") or "").strip().upper()
    verdict(bool(_PAN.match(pan)), "Valuer's PAN",
            (f"{pan} is {'valid' if _PAN.match(pan) else 'NOT in the PAN format'}." if pan else "The valuer's PAN is not recorded."),
            "Sec 247", "warn")
    bank = (p.get("bank_account_no") or "").strip()
    recorded = bool(bank) and not _TBP.search(bank)
    verdict(recorded, "Separate bank account",
            "A separate bank account for the application money is recorded." if recorded else
            "Record the separate scheduled-bank account that will receive the application money.", "Sec 42(6)", "warn")

    # ---- time limits: the actual date where there is one, otherwise the checklist's due date
    def within(title: str, anchor: Event, action: Event, ref: str, days: int = 0, months: int = 0) -> None:
        start, limit = anchor.best, f"{months} months" if months else f"{days} days"
        if (action.skipped and not action.actual) or (anchor.skipped and not start):
            add("note", title, "Not applicable: the step is marked not applicable in the checklist.", ref)
            return
        if start is None:
            add("warn", title, f"Enter the earlier date to check the limit of {limit}.", ref)
            return
        deadline = add_months(start, months) if months else start + timedelta(days=days)
        done = action.actual or (None if anchor.actual else action.planned)
        if done:
            gap = _days(start, done)
            ok = gap >= 0 and done <= deadline
            where = (f"{gap} day(s) after {fmt_date(start)}" if gap >= 0 else f"{-gap} day(s) BEFORE {fmt_date(start)}, which it must follow")
            if action.actual:
                tail = ("within" if ok else "too early for" if gap < 0 else f"{_days(deadline, done)} day(s) over")
                verdict(ok, title, f"{'Fulfilled' if ok else 'Breached'}: done on {fmt_date(done)}, {where}"
                                   f"{'' if anchor.actual else ' (planned)'}; {tail} the limit of {limit} (due by {fmt_date(deadline)}).", ref)
            else:
                verdict(ok, title, f"Scheduled: planned for {fmt_date(done)}, {where}; {'within' if ok else 'OUTSIDE'} the limit of "
                                   f"{limit}. Record the actual dates to confirm.", ref)
        elif anchor.actual:
            left = _days(today, deadline)
            verdict(False, title, f"Pending: to be done by {fmt_date(deadline)} ({left} day(s) left)." if left >= 0 else
                    f"Overdue: the limit of {limit} ended on {fmt_date(deadline)}, {-left} day(s) ago, and nothing is recorded.",
                    ref, "warn" if left >= 0 else "fail")
        else:
            add("warn", title, f"Enter the later date to check the limit of {limit} (due by {fmt_date(deadline)}).", ref)

    none = Event()
    get = lambda key: ev.get(key, none)                                                               # noqa: E731
    board, egm, mgt14, pas4 = get("OFFER_BOARD_MEETING"), get("EGM"), get("FILE_MGT14"), get("ISSUE_PAS4")
    money, allot = get("RECEIVE_MONEY"), get("ALLOTMENT_MEETING")
    within("MGT-14 within 30 days of the special resolution", egm, mgt14, "Sec 117(3)(a)", days=30)
    within("Offer letter (PAS-4) within 30 days of board approval", board, pas4, "Rule 14(1)/(3)", days=30)
    within("Allotment within 60 days of receiving the application money", money, allot, "Sec 42(6)", days=60)
    within("PAS-3 within 15 days of allotment", allot, get("FILE_PAS3"), "Sec 42(8) · Rule 14(6)", days=15)
    within("Share certificates within 2 months of allotment", allot, get("SHARE_CERTIFICATES"), "Sec 56(4)(b)", months=2)
    if mgt14.best and pas4.best:
        ok = pas4.best >= mgt14.best
        verdict(ok, "Offer letter issued only after MGT-14 is filed",
                f"PAS-4 ({fmt_date(pas4.best)}) {'follows' if ok else 'PRECEDES'} the MGT-14 filing ({fmt_date(mgt14.best)}).", "Rule 14 · Sec 117")
    report = p.get("valuation_report_date")
    if report and board.best:
        ok = report <= board.best
        verdict(ok, "Valuation report precedes the Board Meeting",
                f"The report ({fmt_date(report)}) is dated {'on or before' if ok else 'AFTER'} the Board Meeting "
                f"({fmt_date(board.best)}){'.' if ok else ', so the Board could not have considered it.'}", "Rule 14 · Sec 247")
    fcgpr, title, ref = p.get("fcgpr_filed_date"), "FC-GPR within 30 days of allotment", "FEMA NDI Rules"
    if fcgpr or people.non_resident:
        within(title, allot, Event(fcgpr), ref, days=30)
    elif people.listed:
        add("note", title, "Not applicable: no allottee is marked non-resident.", ref)
    elif allot.best:
        add("warn", title, f"If any allottee is a non-resident, file Form FC-GPR by {fmt_date(allot.best + timedelta(days=30))}.", ref)

    for label, typed, held in facts.mismatched:
        add("warn", f"{label}: two dates", f"The date entered is {fmt_date(typed)}, but the linked meeting is dated {fmt_date(held)}. "
            "The date entered is used.", "Records")
    return out
