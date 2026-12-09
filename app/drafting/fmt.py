"""Shared document formats, ported from app.js (fmtDateLong, fmtDateOrdinal, dayName, ordinal, smartTitleCase,
personName, formatIfMonocase, parseTime, fmtStdTime, ...). Dates are ISO strings (YYYY-MM-DD) as in the client."""
from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta

BLANK = "____________"
MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December"]
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

TC_UPPER = {"LLP", "LLC", "CIN", "PAN", "GST", "TAN", "OPC", "INDIA", "RBI", "SEBI", "IT", "BPO", "KPO", "USA", "UK",
            "UAE", "HUF", "AOP", "NRI", "FDI", "NBFC", "IFSC", "MSME"}
TC_LOWER = {"and", "of", "the", "for", "in", "at", "on", "to", "&", "a", "an", "or", "with", "by"}


def esc(s) -> str:
    """The client's esc(): & < > " ' (the generators build HTML exactly as the client does)."""
    return (str("" if s is None else s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;").replace("'", "&#39;"))


def to_date(iso) -> date | None:
    if isinstance(iso, datetime):
        return iso.date()
    if isinstance(iso, date):
        return iso
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", str(iso or ""))
    if not m:
        return None
    try:
        return date(int(m[1]), int(m[2]), int(m[3]))
    except ValueError:
        return None


def iso(d) -> str:
    d = to_date(d)
    return d.isoformat() if d else ""


def ordinal(n) -> str:
    try:
        n = int(n)
    except (TypeError, ValueError):
        n = 0
    # JS: s[(v - 20) % 10] || s[v] || s[0]  (JS % keeps the sign, so v < 20 falls through to s[v])
    v, s = n % 100, ["th", "st", "nd", "rd"]
    if v >= 20:
        idx = (v - 20) % 10
        suffix = s[idx] if idx < 4 else "th"
    else:
        suffix = s[v] if v < 4 else "th"
    return f"{n}{suffix}"


def fmt_date(value) -> str:
    """'15 May 2026' -> en-IN short: '15 May 2026' (2-digit day, short month)."""
    d = to_date(value)
    if not d:
        return "—"
    return f"{d.day:02d} {MONTHS[d.month - 1][:3]} {d.year}"


def fmt_date_long(value) -> str:
    """en-IN long: '08 July 2026'; blank -> '____________'."""
    d = to_date(value)
    if not d:
        return BLANK
    return f"{d.day:02d} {MONTHS[d.month - 1]} {d.year}"


def fmt_date_ordinal(value) -> str:
    """'8th July 2026' (the firm's minutes/notice style)."""
    d = to_date(value)
    if not d:
        return BLANK
    return f"{ordinal(d.day)} {MONTHS[d.month - 1]} {d.year}"


def day_name(value) -> str:
    d = to_date(value)
    return DAYS[d.weekday()] if d else BLANK


def add_days(value, days: int) -> str:
    d = to_date(value)
    return (d + timedelta(days=days)).isoformat() if d else ""


def days_between(a, b) -> int | None:
    da, db = to_date(a), to_date(b)
    if not da or not db:
        return None
    return (db - da).days


def days_until(value, today: date | None = None) -> int | None:
    d = to_date(value)
    if not d:
        return None
    return (d - (today or date.today())).days


def fy_of(value) -> str:
    d = to_date(value) or date.today()
    y = d.year
    return f"{y}-{str(y + 1)[2:]}" if d.month >= 4 else f"{y - 1}-{str(y)[2:]}"


def meeting_fy(m: dict) -> str:
    mm = re.search(r"(\d{4}\s*-\s*\d{2})", str((m or {}).get("number") or ""))
    if mm:
        return re.sub(r"\s+", "", mm[1])
    return (m or {}).get("fy") or fy_of((m or {}).get("date"))


def fmt_time(t) -> str:
    return t or "____"


# ---- the standardised time picker: "11:00 A.M." ----
def parse_time(s):
    s = str(s or "").strip()
    m = re.search(r"(\d{1,2})[:.](\d{2})\s*([AaPp])\.?\s*[Mm]", s)
    if m:
        return {"h": int(m[1]), "min": m[2], "ap": m[3].upper() + ".M."}
    m = re.search(r"(\d{1,2})[:.](\d{2})", s)
    if m:
        h = int(m[1])
        ap = "P.M." if h >= 12 else "A.M."
        if h > 12:
            h -= 12
        if h == 0:
            h = 12
        return {"h": h, "min": m[2], "ap": ap}
    return None


def fmt_std_time(h, mins, ap) -> str:
    return f"{int(h):02d}:{mins} {ap}"


def std_time(t: time | str | None) -> str:
    """A database time (or loose text) -> the firm's '11:00 A.M.' form; '' when unknown."""
    if t is None or t == "":
        return ""
    if isinstance(t, time):
        h, ap = t.hour, ("P.M." if t.hour >= 12 else "A.M.")
        h = h - 12 if h > 12 else (12 if h == 0 else h)
        return fmt_std_time(h, f"{t.minute:02d}", ap)
    p = parse_time(t)
    return fmt_std_time(p["h"], p["min"], p["ap"]) if p else str(t)


def smart_title_case(s):
    if not s:
        return s
    parts = re.split(r"(\s+|,|/|-)", str(s))
    out = []
    for i, w in enumerate(parts):
        if not w or re.fullmatch(r"(\s+|,|/|-)", w):
            out.append(w)
            continue
        bare = re.sub(r"[.,]", "", w)
        if bare.upper() in TC_UPPER:
            out.append(w.upper())
            continue
        if bare.lower() in TC_LOWER and i != 0:
            out.append(w.lower())
            continue
        out.append(w[:1].upper() + w[1:].lower())
    return "".join(out)


def format_if_monocase(s):
    if not s:
        return s
    letters = re.sub(r"[^A-Za-z]", "", str(s))
    if not letters:
        return s
    ratio = len(re.findall(r"[A-Z]", letters)) / len(letters)
    if ratio > 0.85 or ratio < 0.15:
        return smart_title_case(s)
    return s


def person_name(n) -> str:
    return format_if_monocase(str("" if n is None else n).strip())


def first_name(n) -> str:
    return " ".join(str(n or "").strip().split()[:2]) or "The Chairperson"


def names_match(a, b) -> bool:
    """Fuzzy match tolerating initials ('V S Mahadevan' ~ 'Venganellur Subramaniam Mahadevan'); surname must match."""
    def norm(s):
        return re.sub(r"\s+", " ", re.sub(r"[^A-Z\s]", " ", str(s or "").upper())).strip()
    a, b = norm(a), norm(b)
    if not a or not b:
        return False
    if a == b:
        return True
    ta, tb = a.split(" "), b.split(" ")
    if ta[-1] != tb[-1]:
        return False

    def seq(short, full):
        i = j = 0
        while i < len(short) and j < len(full):
            s, f = short[i], full[j]
            if s == f or f.startswith(s) or s.startswith(f):
                i += 1
                j += 1
            else:
                j += 1
        return i == len(short)
    ga, gb = ta[:-1], tb[:-1]
    return seq(ga, gb) or seq(gb, ga)


def is_board_director(d: dict | None) -> bool:
    """A board director (counts toward strength/quorum) - not a KMP (Company Secretary / CEO / CFO / Manager)."""
    g = ((d or {}).get("designation") or "").strip()
    return not g or bool(re.search(r"director|designated partner", g, re.I))


def parse_loose_date(s) -> str:
    """'5th April 2026', '05/12/2025', '2026-04-05' -> ISO ('' if unreadable)."""
    s = str(s or "").strip()
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return f"{m[1]}-{m[2]}-{m[3]}"
    m = re.search(r"(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)[,\s]+(\d{4})", s, re.I)
    if m:
        mo = m[2].lower()[:3]
        idx = next((i for i, x in enumerate(MONTHS) if x.lower()[:3] == mo), -1)
        if idx >= 0:
            return f"{m[3]}-{idx + 1:02d}-{int(m[1]):02d}"
    m = re.search(r"([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})", s)
    if m:
        mo = m[1].lower()[:3]
        idx = next((i for i, x in enumerate(MONTHS) if x.lower()[:3] == mo), -1)
        if idx >= 0:
            return f"{m[3]}-{idx + 1:02d}-{int(m[2]):02d}"
    m = re.search(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})", s)
    if m:
        return f"{m[3]}-{int(m[2]):02d}-{int(m[1]):02d}"
    return ""
