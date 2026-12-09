"""Use a document as a template, and update a pack: proposed find -> replace pairs that re-point a sample (another
meeting's Notice, Minutes, pack ...) to this meeting. Ported from detectDocIdentifiers, buildTemplatePairs,
detectDocKind, meetingValues and buildMeetingPairs. Every pair is shown for review before docx_replace applies it.
"""
from __future__ import annotations

import re

from .fmt import day_name, fmt_date, fmt_date_long, fmt_date_ordinal, fy_of, ordinal

CIN_RE = r"\b[LUu]\d{5}[A-Za-z]{2}\d{4}[A-Za-z]{3}\d{6}\b"


def detect_identifiers(text: str) -> list[dict]:
    out, seen = [], set()

    def push(o, kind):
        o = re.sub(r"\s+", " ", str(o or "")).strip()
        if o and len(o) > 1 and o not in seen:
            seen.add(o)
            out.append({"old": o, "kind": kind})
    for s in re.findall(CIN_RE, text):
        push(s, "cin")
    for s in re.findall(r"\b\d{1,2}/\d{4}-\d{2}\b", text):
        push(s, "number")
    for s in re.findall(r"(?:[A-Z][A-Za-z0-9&.'’\-]*[^\S\n]+){1,8}(?:PRIVATE LIMITED|Private Limited|PVT\.?\s*LTD\.?|LIMITED|Limited|LLP)", text):
        push(re.sub(r"^(?:For|By)\s+", "", s, flags=re.I), "company")
    for s in re.findall(r"\b\d{1,2}(?:st|nd|rd|th)?\s+[A-Z][a-z]+\s+\d{4}\b", text):
        push(s, "date")
    for s in re.findall(r"\b(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b", text):
        push(s, "weekday")
    for s in re.findall(r"\b\d{1,2}[:.]\d{2}\s*[AaPp]\.?\s?[Mm]\.?", text):
        push(s, "time")
    return out


def detect_kind(text: str, name: str = "") -> str:
    t, n = str(text or ""), str(name or "").lower()
    if re.search(r"minutes of the", t, re.I) or "minutes" in n:
        return "minutes"
    if re.search(r"detailed notes to agenda|notes to agenda|agenda point\b|agenda of the board", t, re.I) or "agenda" in n:
        if re.search(r"notice is hereby given|convening the|following business", t, re.I):
            return "notice"
        return "agenda"
    if re.search(r"notice is hereby given|convening the|following business|shorter notice is hereby", t, re.I) or "notice" in n:
        return "notice"
    if re.search(r"attendance sheet|register of attendance", t, re.I):
        return "attendance"
    if re.search(r"certified true copy", t, re.I):
        return "ctc"
    if re.search(r"consent of (director|committee member)", t, re.I):
        return "shorter_consent"
    return "document"


def _venue_in(text: str) -> str:
    """The registered-office / venue address the sample names (the part of parseMeetingFromDoc the pairs need)."""
    m = re.search(r"(?:registered office of the company situated at|held at|at the registered office at|venue\s*:)\s*([^\n]{8,160}?)(?:\.\s|\n|,?\s+to transact|$)",
                  text, re.I)
    return m[1].strip(" ,.") if m else ""


def template_pairs(text: str, company: dict, meeting: dict, regd: str) -> list[dict]:
    """buildTemplatePairs: identifiers found IN THE SAMPLE mapped to this meeting's values."""
    pairs, seen = [], set()

    def add(o, n, kind):
        o = "" if o is None else str(o)
        if o.strip() and o not in seen:
            seen.add(o)
            pairs.append({"old": o, "new": "" if n is None else str(n), "kind": kind})
    venue = _venue_in(text)
    if venue:
        add(venue, regd, "venue")
    for x in detect_identifiers(text):
        k = x["kind"]
        if k == "company":
            add(x["old"], company.get("name"), k)
        elif k == "cin":
            add(x["old"], company.get("cin") or "", k)
        elif k == "number":
            add(x["old"], meeting.get("number") or "", k)
        elif k == "date":
            add(x["old"], fmt_date_ordinal(meeting.get("date")), k)
        elif k == "weekday":
            add(x["old"], day_name(meeting.get("date")), k)
        elif k == "time":
            add(x["old"], meeting.get("startTime") or "", k)
    return [p for p in pairs if p["old"] != p["new"]]


def meeting_values(company: dict, m: dict, ordinal_meeting: str, chairman: str) -> dict:
    seq = re.search(r"\d+", str(m.get("number") or ""))
    return {"company": company.get("name"), "cin": company.get("cin"), "regd": company.get("regdOffice"), "chairman": chairman,
            "number": m.get("number"), "ordinal": f"{ordinal_meeting} Meeting",
            "numOrdinal": f"{ordinal(int(seq[0]))} Meeting" if seq else "", "venue": m.get("venue"),
            "time": m.get("startTime"), "fy": fy_of(m.get("date")), "dateLong": fmt_date_long(m.get("date")),
            "dateShort": fmt_date(m.get("date")), "dateISO": m.get("date"), "day": day_name(m.get("date")),
            "noticeLong": fmt_date_long(m.get("noticeDate")) if m.get("noticeDate") else "",
            "dateOrdinal": fmt_date_ordinal(m.get("date"))}


def meeting_pairs(a: dict, b: dict) -> list[dict]:
    """buildMeetingPairs: another meeting's values -> this meeting's (for updating an existing pack)."""
    pairs, seen = [], set()
    for k in ("company", "cin", "regd", "chairman", "number", "numOrdinal", "ordinal", "venue", "time", "fy", "dateLong",
              "dateOrdinal", "dateShort", "dateISO", "day", "noticeLong"):
        o, n = a.get(k), b.get(k)
        if o and n and str(o).strip() and str(o) != str(n) and str(o) not in seen:
            seen.add(str(o))
            pairs.append({"old": str(o), "new": str(n), "kind": k})
    return pairs
