"""Circular resolutions read from a document (parseCRfromText) and saved to core.circular_resolution and the library
(syncCRtoResolutionMaster). Both firm formats are read:
  CIRCULAR RESOLUTION – 05/2025-26 DATED (26th September 2025) – SUBJECT "RESOLVED THAT…"
  SL. No. 10/2025-26: SUBJECT … RESOLVED THAT …
Nothing is saved until a person has reviewed the parsed rows."""
from __future__ import annotations

import re

from ..errors import bad_request
from . import resolutions as lib
from .fmt import parse_loose_date

REF_RE = re.compile(r"(\d{1,3})\s*/\s*(\d{4}\s*-\s*\d{2})")
CR_HEAD = re.compile(r"\bCIRCULAR\s+RESOLUTION\b\s*[–\-]?\s*\(?\s*\d", re.I)
SL_HEAD = re.compile(r"\bSL\.?\s*No\.?\s*\d+\s*/\s*\d", re.I)


def _ref(s: str) -> str:
    m = REF_RE.search(s)
    return f"{m[1]}/{re.sub(r'\s', '', m[2])}" if m else ""


def _date(s: str) -> str:
    m = re.search(r"(?:date of circulation|dated|passed on|date)\s*[-:–]?\s*\(?\s*(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s*\d{4}|"
                  r"[A-Za-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s*\d{4}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4})", s, re.I)
    return re.sub(r",\s*$", "", m[1].replace("(", "").replace(")", "")).strip() if m else ""


_CUT = re.compile(r"\bAnnexure\b|Circular resolution No\.|Name of the Director|\bNotes\s*:|For and on behalf of\b|\*Assent|"
                  r"Signature is not required|\*{3,}|\bFor\s+[A-Z][A-Za-z0-9 .,'&()\-]*?(?:PRIVATE LIMITED|PUBLIC LIMITED|LIMITED|LLP)\b", re.I)


def _trim(s: str) -> str:
    if not s:
        return ""
    m = _CUT.search(s)
    if m and m.start() > 0:
        s = s[:m.start()]
    s = re.sub(r"\s+", " ", re.sub(r'"+', '"', s))
    return re.sub(r"[\s\"*\-–—]+$", "", s).strip()


def _res(s: str) -> str:
    m = re.search(r"\"?\s*\bRESOLVED\s+THAT\b", s, re.I)
    return _trim(s[m.start():]) if m else ""


_BG = re.compile(r"\b(?:The management|The Board|The Company|The Directors|In order to|This proposal|Brief Background|Justification|"
                 r"Accordingly|It is proposed|Pursuant to|Whereas|The Members|As the next meeting|Members of the Board)\b")


def _subject(head: str) -> str:
    s = str(head or "")
    m = _BG.search(s)
    if m and m.start() > 5:
        s = s[:m.start()]
    s = re.sub(r"^[\s\"'\-–—:,.;()]+", "", s)
    s = re.sub(r"[\s\"'\-–—:,.;()]+$", "", s)
    return re.sub(r"\s+", " ", s)[:240].strip()


def parse(text: str) -> list[dict]:
    t = re.sub(r"\s+", " ", re.sub(r"[‘’]", "'", re.sub(r"[“”]", '"', str(text or ""))).replace("\r", " ")).strip()
    doc_date = _date(t)
    out: list[dict] = []
    seen: dict[str, dict] = {}

    def add(ref, date, subject, resolution):
        resolution = _trim(resolution)
        date = date or doc_date
        if not resolution and not ref:
            return
        key = (ref or (subject or "")[:50]).lower()
        if key and key in seen:
            ex = seen[key]
            ex["subject"] = ex["subject"] or subject
            ex["resolution"] = ex["resolution"] or resolution
            ex["date"] = ex["date"] or date
            return
        row = {"ref": ref, "date": date or "", "subject": subject or "", "resolution": resolution}
        if key:
            seen[key] = row
        out.append(row)

    if CR_HEAD.search(t):
        for chunk in re.split(r"(?=\bCIRCULAR\s+RESOLUTION\b\s*[–\-]?\s*\(?\s*\d)", t, flags=re.I):
            if not CR_HEAD.search(chunk):
                continue
            ref, date = _ref(chunk), _date(chunk)
            m = re.search(r"\"?\s*\bRESOLVED\s+THAT\b", chunk, re.I)
            resolution = _trim(chunk[m.start():]) if m else ""
            subject = ""
            if m and m.start() > 0:
                head = chunk[:m.start()]
                rm = REF_RE.search(head)
                if rm:
                    head = head[head.index(rm[0]) + len(rm[0]):]
                head = re.sub(r"^\s*\)?\s*(?:DATED\s*\(?[^)]*\)?|PASSED ON\s+[^:]*:)", "", head, flags=re.I)
                subject = _subject(head)
            add(ref, date, subject, resolution)
    if not out and SL_HEAD.search(t):
        for p in re.split(r"(?=\bSL\.?\s*No\.?\s*\d+\s*/\s*\d)", t, flags=re.I):
            if not SL_HEAD.search(p):
                continue
            head = re.sub(r"^[\s\S]*?\bSL\.?\s*No\.?\s*\d+\s*/\s*\d{4}\s*-\s*\d{2}\s*:?\s*", "", p, count=1, flags=re.I)
            add(_ref(p), _date(p), _subject(head), _res(p))
    if not out:
        blocks = [s.strip() for s in re.split(r'(?="\s*RESOLVED\s+THAT\b)', t, flags=re.I) if re.match(r'^"?\s*RESOLVED\s+THAT\b', s.strip(), re.I)]
        for b in blocks or [t]:
            add(_ref(b), _date(b), "", _res(b) or b)
    for r in out:
        r["date_iso"] = parse_loose_date(r["date"])
    return out


def save(conn, engine, ctx, company_id: int, rows: list[dict]) -> dict:
    """Save reviewed rows: one core.circular_resolution each (deduplicated on reference), and one library item each."""
    saved, skipped, errors = [], [], {}
    for i, r in enumerate(rows or []):
        if not r.get("apply", True):
            continue
        subject = (r.get("subject") or "").strip() or (f"Circular Resolution {r['ref']}" if r.get("ref") else "")
        when = parse_loose_date(r.get("date_iso") or r.get("date") or "")
        if not subject:
            errors[f"rows.{i}.subject"] = "Give the subject"
        if not when:
            errors[f"rows.{i}.date"] = "Give the date it was passed"
        if not (r.get("resolution") or "").strip():
            errors[f"rows.{i}.resolution"] = "Give the resolution text"
    if errors:
        raise bad_request("Some rows need attention.", errors)
    for r in rows or []:
        if not r.get("apply", True):
            continue
        ref = (r.get("ref") or "").strip() or None
        when = parse_loose_date(r.get("date_iso") or r.get("date") or "")
        if ref and conn.execute("SELECT 1 FROM core.circular_resolution WHERE company_id = %s AND reference = %s AND NOT is_archived",
                                (company_id, ref)).fetchone():
            skipped.append(ref)
            continue
        subject = (r.get("subject") or "").strip() or f"Circular Resolution {ref}"
        row = engine.create(conn, "circular_resolution", ctx, {
            "company_id": company_id, "reference": ref, "circulated_on": when, "passed_on": when,
            "subject": subject[:500], "text": r["resolution"].strip(), "noted_in_meeting_id": r.get("noted_in_meeting_id")})
        lib_item = None
        body_norm = re.sub(r"\s+", " ", r["resolution"]).strip().lower()
        exists = conn.execute(
            "SELECT id FROM core.model_resolution WHERE NOT is_archived AND source = 'circular' AND lower(regexp_replace(body, '\\s+', ' ', 'g')) = %s",
            (body_norm,)).fetchone()
        if not exists:
            lib_item = lib.insert(conn, {"title": subject, "category": "Circular Resolution", "kind": "Resolution",
                                         "body": r["resolution"].strip()}, source="circular", circular_resolution_id=row["id"])
        saved.append({"circular_resolution": row, "library_item": lib_item})
    return {"saved": saved, "skipped": skipped}
