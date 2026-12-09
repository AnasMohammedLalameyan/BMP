"""The Document Reviewer: clerical mistakes, missing elements and SS-1 / Companies Act points in a finished document.

A Python port of reviewDocument() in app.js (every rule, same titles and references), followed - when the document
belongs to a recorded meeting - by our own SS-1 checks for that meeting (minutes_compliance.compute). Each finding
carries a level: fail (the client's 'error'), warning ('warn') or note ('info').
"""
from __future__ import annotations

import re

from ..minutes_compliance import compute
from .fmt import add_days, days_between, fmt_date

LEVEL = {"error": "fail", "warn": "warning", "info": "note"}
CIN = re.compile(r"\b[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}\b")


def review(text: str, company: dict | None = None, meeting: dict | None = None, *, present: int | None = None,
           quorum: int | None = None) -> list[dict]:
    """company {name, cin}; meeting {date, noticeDate, shorterNotice} (client shape); present / quorum from attendance."""
    t = (text or "").replace(" ", " ")
    low = t.lower()
    out: list[dict] = []

    def F(level, title, detail, ref):
        out.append({"level": LEVEL[level], "title": title, "detail": detail, "ref": ref})

    def has(rx):
        return re.search(rx, t, re.I) is not None

    # ---- clerical
    blanks = len(re.findall(r"_{3,}", t))
    if blanks:
        F("warn", f"{blanks} blank{'s' if blanks > 1 else ''} left to fill", "Placeholder underscores (____) remain in the document.", "Clerical")
    ph = re.search(r"\bTBD\b|\bTBC\b|\bXXXX?\b|\[[^\]]{2,40}\]|lorem ipsum", t, re.I)
    if ph:
        F("warn", "Placeholder text found", f"Unresolved placeholder: “{ph[0][:40]}”.", "Clerical")
    flat = re.sub(r"\s+", " ", t)
    d = re.search(r"\b(\w+)\s+\1\b", flat, re.I)
    if d and len(d[1]) > 2:
        F("info", "Possible repeated word", f"“{d[0]}” — check for an accidental repetition.", "Clerical")

    # ---- letterhead / identity
    if not CIN.search(t):
        F("warn", "CIN not found", "A company's CIN should appear on its documents (letterhead particulars).", "Sec 12(3)")
    if company and company.get("name"):
        toks = [w for w in re.sub(r"private|limited|ltd|pvt|llp|\.", "", company["name"], flags=re.I).split() if len(w) > 3]
        if toks and not any(w.lower() in low for w in toks):
            F("error", "Company name mismatch", f"The selected client “{company['name']}” doesn't appear in the document — verify it's the right company.", "Consistency")
    if company and company.get("cin") and company["cin"].lower() not in low:
        F("info", "CIN differs from client record", f"The client's CIN ({company['cin']}) was not found verbatim — check the printed CIN.", "Consistency")

    is_minutes = "minutes of the" in low
    is_notice = re.search(r"notice of (the )?board meeting|to transact the following business", low) is not None

    if is_notice:
        if not has(r"\bA\.?M\.?\b|\bP\.?M\.?\b|\d\s*[:.]\s*\d|\d\s*(hours|hrs)"):
            F("warn", "Meeting time not stated", "State the time at which the meeting will be held.", "SS-1 1.2.1")
        if not re.search(r"(mon|tues|wednes|thurs|fri|satur|sun)day", low):
            F("info", "Day of week not stated", "Notices usually state the day (e.g. Monday) as well as the date.", "SS-1 1.2.1")
        if not has(r"to transact the following business|following business"):
            F("warn", "Business clause missing", "A notice should set out the business to be transacted.", "SS-1 1.2.1")
        if not has(r"by order of the board|for and on behalf"):
            F("warn", "Authentication line missing", "Notice should be issued “By Order of the Board”, signed by the Company Secretary or a Director.", "SS-1 1.3.1")
        if meeting and meeting.get("noticeDate") and meeting.get("date"):
            g = days_between(meeting["noticeDate"], meeting["date"])
            if g is not None and g < 7 and not meeting.get("shorterNotice"):
                F("error", "Notice period short", f"Only {g} day(s) between notice and meeting (7 days required).", "Sec 173(3)")

    if is_minutes:
        if not has(r"directors?\s+present|present\s*:"):
            F("warn", "‘Directors Present’ missing", "Minutes should record the directors present.", "SS-1 7.1")
        if not has(r"quorum"):
            F("warn", "Quorum not recorded", "Record that the requisite quorum was present.", "Sec 174 · SS-1 4")
        if not has(r"chair(man|person)"):
            F("warn", "Chairperson not recorded", "Minutes should name who chaired the meeting.", "SS-1 3")
        if not has(r"leave of absence"):
            F("info", "Leave of absence not noted", "Where a director is absent, grant of leave of absence is usually recorded.", "SS-1 1.3.6")
        if not has(r"disclosure[s]? of interest|mbp.?1|section 184"):
            F("info", "Disclosure of interest not noted", "Note the directors' disclosures of interest (Form MBP-1) where applicable.", "Sec 184(1)")
        if not has(r"resolved that"):
            F("info", "No resolution language", "Operative decisions are usually recorded as “RESOLVED THAT …”.", "SS-1 7.1")
        if not has(r"vote of thanks|meeting concluded|there being no other business"):
            F("info", "Conclusion missing", "Minutes usually close with a vote of thanks / conclusion.", "SS-1 7.1")
        if meeting and present is not None and quorum is not None and 0 < present < quorum:
            F("error", "Quorum not met (per attendance)", f"{present} director(s) recorded present; quorum is {quorum}.", "Sec 174(1)")
        if meeting and meeting.get("date"):
            F("info", "Minutes signing window", f"Enter & sign within 30 days — by {fmt_date(add_days(meeting['date'], 30))}.", "Sec 118 · SS-1 7.4")
    if not is_minutes and not is_notice:
        F("info", "Document type not recognised", "Couldn't tell if this is a Notice or Minutes — only generic clerical and identity checks were run.", "—")
    return out


STATUS = {"attention": "warning", "unknown": "note"}


def meeting_checks(register: str, legacy_meeting: dict) -> list[dict]:
    """Our SS-1 checks (minutes_compliance) for the one meeting the document belongs to; passing checks are dropped."""
    out = []
    for chip in compute(register, [legacy_meeting]):
        if chip["key"] == "min" or chip["status"] == "ok":
            continue
        out.append({"level": STATUS.get(chip["status"], "note"), "title": chip["label"], "detail": chip["detail"],
                    "ref": "SS-1 / Companies Act (meeting record)"})
    return out


def summary(findings: list[dict]) -> dict:
    return {k: sum(1 for f in findings if f["level"] == k) for k in ("fail", "warning", "note")}
