"""Standard agenda items, pre-AGM items, routine kinds and conflict warnings - ported from app.js routineKind,
GENERAL_AGENDA, addGeneralAgenda, isFirstBMofFY, agendaHasSimilar, insertAgendaItem, preAgmItems, addPreAgmAgenda,
COMMITTEE_GENERAL_AGENDA, addCommitteeGeneralAgenda, addCsrAgenda and detectResolutionConflicts.

Agenda items are dicts in the client's shape: {id, title, type, section, preamble, noticePreamble, minutesPreamble,
resolution, resolutionTables, circularResolutions}. Meetings are dicts with {id, number, date, createdAt, agenda}."""
from __future__ import annotations

import json
import re
from pathlib import Path

from .fmt import BLANK, fy_of, meeting_fy, to_date

DATA = Path(__file__).resolve().parent / "data"


def routine_kind(title) -> str | None:
    t = str(title or "").lower()
    if re.search(r"appoint.*chair|elect.*chair|chairperson of the meeting|chairman of the meeting", t):
        return "chair"
    if re.search(r"ascertain.*quorum|\bquorum\b", t):
        return "quorum"
    if re.search(r"leave of absence", t):
        return "leave"
    if "committee" in t and "minutes" in t:
        return "cmtminutes"
    if re.search(r"acknowledge.*notice", t):
        return "acknotice"
    if re.search(r"(take note|confirm).*minutes|minutes of the (previous|last)", t):
        return "minutes"
    if "circular resolution" in t:
        return "circular"
    if re.search(r"disclosure of interest|\bmbp.?1\b|section 184|annual declaration|\bdir.?8\b", t):
        return "disclosure"
    if re.search(r"any other (matter|business)", t):
        return "anyother"
    return None


GENERAL_AGENDA = [
    {"title": "To appoint the Chairperson of the meeting", "type": "Routine", "section": "Sec. 175, SS-1"},
    {"title": "To ascertain quorum of the meeting", "type": "Routine", "section": "Sec. 174, SS-1 4.1"},
    {"title": "To grant leave of absence, if any", "type": "Routine", "section": "SS-1 3.2"},
    {"title": "To take note and confirm the minutes of the previous Board Meeting", "type": "Routine", "section": "Sec. 118, SS-1 7"},
    {"title": "To take note and confirm the minutes of the previous Committee Meeting(s)", "type": "Routine", "section": "Sec. 118, SS-1 7"},
    {"title": "To take note of circular resolutions passed since the last Board Meeting", "type": "Routine", "section": "Sec. 175(2)"},
    {"title": "To take notice(s) of disclosure of interest(s) and annual declaration(s) pursuant to Sections 184 and 164 of the Companies Act, 2013, received from the Directors",
     "type": "Routine", "firstBMonly": True, "section": "Sec. 184(1), Sec. 164"},
    {"title": "Any other matter with the consent of the Chairperson", "type": "Routine", "last": True, "section": ""},
]

COMMITTEE_GENERAL_AGENDA = [
    {"title": "To elect the Chairman of the Meeting", "type": "Routine", "section": "SS-1"},
    {"title": "To grant leave of absence", "type": "Routine", "section": "SS-1 3.2"},
    {"title": "To ascertain the Quorum present at the meeting", "type": "Routine", "section": "SS-1 3.5"},
    {"title": "To take note of the minutes of the previous Meeting of the Committee", "type": "Routine", "section": "Sec 118 · SS-1 7"},
    {"title": "To acknowledge the notice of the Meeting", "type": "Routine", "section": "SS-1 1.3"},
    {"title": "Any other matter with the permission of the Chair and majority of the members present at the Meeting",
     "type": "Routine", "last": True, "section": ""},
]


def firm_builtins() -> dict:
    return json.loads((DATA / "firm_builtins.json").read_text(encoding="utf-8"))


def csr_committee_items() -> list[dict]:
    return firm_builtins()["csr_committee"]


def _norm(s) -> str:
    return re.sub(r"\W+", " ", str(s or "").lower()).strip()


def agenda_has_similar(agenda: list[dict], title: str) -> bool:
    k = routine_kind(title)
    return any((k and routine_kind(a.get("title")) == k) or _norm(a.get("title")) == _norm(title) for a in agenda or [])


def blank_item(item: dict) -> dict:
    return {"id": item.get("id"), "title": item.get("title") or "", "type": item.get("type") or "Routine",
            "section": item.get("section") or "", "preamble": item.get("preamble") or "",
            "noticePreamble": item.get("noticePreamble") or "", "minutesPreamble": item.get("minutesPreamble") or "",
            "resolution": item.get("resolution") or "", "resolutionTables": list(item.get("resolutionTables") or []),
            "resolution_id": item.get("resolution_id")}


def insert_agenda_item(agenda: list[dict], item: dict, last: bool = False) -> dict:
    """Insert keeping any 'Any other matter' item last (insertAgendaItem)."""
    rec = blank_item(item)
    idx = next((i for i, a in enumerate(agenda) if routine_kind(a.get("title")) == "anyother"), -1)
    if not last and idx >= 0:
        agenda.insert(idx, rec)
    else:
        agenda.append(rec)
    return rec


def _seq(m) -> float:
    mm = re.match(r"^\s*(\d+)", str((m or {}).get("number") or ""))
    return int(mm[1]) if mm else float("inf")


def is_first_bm_of_fy(m: dict, board_meetings: list[dict]) -> bool:
    """Ranked on a total order (sequence number, date, creation, id) so exactly one meeting of the year is first."""
    def key(x):
        return (_seq(x), str(x.get("date") or "9999-99-99"), str(x.get("createdAt") or ""), str(x.get("id") or ""))
    fy = meeting_fy(m)
    peers = [x for x in board_meetings if x.get("id") != m.get("id") and meeting_fy(x) == fy]
    return not any(key(x) < key(m) for x in peers)


def add_general_agenda(m: dict, board_meetings: list[dict]) -> dict:
    first = is_first_bm_of_fy(m, board_meetings)
    added = 0
    m.setdefault("agenda", [])
    for g in GENERAL_AGENDA:
        if g.get("firstBMonly") and not first:
            continue
        if agenda_has_similar(m["agenda"], g["title"]):
            continue
        insert_agenda_item(m["agenda"], {"title": g["title"], "type": g["type"], "section": g["section"]}, last=bool(g.get("last")))
        added += 1
    return {"added": added, "first": first}


def pre_agm_items(m: dict, csr_applicable: bool) -> list[dict]:
    d = to_date(m.get("date"))
    y, mo = (d.year, d.month - 1) if d else (None, 8)
    end_y = (y if mo >= 3 else y - 1) if y else None
    fy_end = f"31 March {end_y}" if end_y else "31 March ____"
    fy_label = f"{end_y - 1}-{str(end_y)[2:]}" if end_y else "____-__"
    next_fy = f"{end_y}-{str(end_y + 1)[2:]}" if end_y else "____-__"
    fy_start = f"01 April {end_y - 1}" if end_y else "01 April ____"
    items = [
        {"title": "To take note of the related party transactions entered during the year",
         "preamble": f"The list of related party transactions entered between {fy_start} and {fy_end} is placed before the Board to take note. All such transactions were in the ordinary course of business and on an arm's length basis and did not require approval under Section 188 of the Companies Act, 2013.",
         "resolution": f"\"RESOLVED THAT the list of related party transactions entered during the financial year {fy_label} as placed before the Board be and is hereby taken on record.\nRESOLVED FURTHER THAT any of the Directors or the Company Secretary of the Company be and are hereby severally authorized to do all such acts, deeds, matters and things as may be necessary to give effect to the above resolution.\""},
        {"title": f"To consider and approve the Annual Financial Statements for the financial year ended {fy_end}",
         "preamble": f"The draft Annual Financial Statements of the Company, comprising the Balance Sheet as at {fy_end}, the Statement of Profit and Loss and the Cash Flow Statement for the financial year ended {fy_end}, together with the Notes and Schedules, as reviewed by the Statutory Auditors, are placed before the Board for approval.",
         "resolution": f"\"RESOLVED THAT pursuant to Section 129 of the Companies Act, 2013 and the rules made thereunder, the Annual Financial Statements comprising the Balance Sheet, the Statement of Profit and Loss and the Cash Flow Statement for the financial year ended {fy_end}, together with the Notes and Schedules and the accounting policies, as tabled before the Board, be and are hereby approved.\nRESOLVED FURTHER THAT ____________, Director and ____________, Director of the Company be and are hereby authorized to sign the Annual Financial Statements for the financial year ended {fy_end}.\nRESOLVED FURTHER THAT any of the Directors and/or the Company Secretary of the Company be and are hereby authorized to do all such acts, matters and things as may be necessary to give effect to the above resolution.\""},
        {"title": f"To take note of the Auditors' Report on the Audited Financial Statements for the financial year ended {fy_end}",
         "preamble": f"The Auditors' Report on the Audited Financial Statements of the Company for the financial year ended {fy_end}, issued by the Statutory Auditors of the Company, is placed before the Board. The Board is requested to consider the report and any remarks contained therein.",
         "resolution": f"\"RESOLVED THAT the Board hereby takes note of the Auditors' Report issued by the Statutory Auditors of the Company, together with the signed Audited Financial Statements for the financial year ended {fy_end}, to be placed before the members of the Company at the forthcoming Annual General Meeting for their adoption and approval.\""},
    ]
    if csr_applicable:
        items.append({"title": f"To approve the CSR Annual Action Plan for the financial year {next_fy}",
                      "preamble": f"The draft CSR Annual Action Plan for the financial year {next_fy}, as formulated and recommended by the CSR Committee, is placed before the Board for approval.",
                      "resolution": f"\"RESOLVED THAT pursuant to the recommendation of the CSR Committee, the draft CSR Annual Action Plan for the financial year {next_fy} as placed before the Board be and is hereby approved.\nRESOLVED FURTHER THAT any deviation or alteration in the said Annual Action Plan shall be carried out based on the recommendation of the CSR Committee.\""})
    items += [
        {"title": f"To approve the Board's Report for the financial year ended {fy_end}",
         "preamble": f"The draft Board's Report of the Company for the financial year ended {fy_end}, together with its annexures, is placed before the Board for approval.",
         "resolution": f"\"RESOLVED THAT pursuant to Section 134 of the Companies Act, 2013, the draft Board's Report of the Company for the financial year ended {fy_end}, together with its annexures, as placed before the Board, be and is hereby approved.\nRESOLVED FURTHER THAT ____________, Director and ____________, Director of the Company be and are hereby jointly authorized to sign the Board's Report on behalf of the Board.\nRESOLVED FURTHER THAT any of the Directors and/or the Company Secretary of the Company be and are hereby authorized to issue the same to the members of the Company along with the Annual Financial Statements and the Auditors' Report thereon.\""},
        {"title": "To fix the day, date, time and place of the Annual General Meeting and to approve the notice thereof",
         "preamble": f"The Annual General Meeting of the members of the Company for the financial year ended {fy_end} is required to be convened. The Board is requested to fix the day, date, time and place of the Annual General Meeting and to approve the notice convening the same.",
         "resolution": f"\"RESOLVED THAT the Annual General Meeting of the members of the Company for the financial year ended {fy_end} be held on ____________ (day), ____________ (date) at ____________ (time) at ____________ (place).\nRESOLVED FURTHER THAT the draft notice convening the said Annual General Meeting as placed before the Board be and is hereby approved and any of the Directors and/or the Company Secretary of the Company be and is hereby authorized to issue the same.\""},
        {"title": "To authorize the Directors to sign the annual e-forms",
         "preamble": "In order to file the annual e-forms with the Registrar of Companies, the Board is requested to authorize the Directors and/or the Company Secretary to digitally sign and file the same.",
         "resolution": "\"RESOLVED THAT any of the Directors and/or the Company Secretary of the Company be and are hereby severally authorized to digitally sign the annual e-forms arising out of the items transacted at the Annual General Meeting and to file the same with the Registrar of Companies.\""},
    ]
    for it in items:
        it["type"] = "Pre-AGM"
    return items


def add_pre_agm_agenda(m: dict, csr_applicable: bool) -> dict:
    m.setdefault("agenda", [])
    added = 0
    for it in pre_agm_items(m, csr_applicable):
        if agenda_has_similar(m["agenda"], it["title"]):
            continue
        insert_agenda_item(m["agenda"], it)
        added += 1
    # a pre-AGM Board Meeting does not carry the annual disclosure-of-interest item
    before = len(m["agenda"])
    m["agenda"] = [a for a in m["agenda"] if routine_kind(a.get("title")) != "disclosure"]
    return {"added": added, "removed_disclosure": before - len(m["agenda"])}


def add_committee_general_agenda(m: dict) -> dict:
    m.setdefault("agenda", [])
    added = 0
    for g in COMMITTEE_GENERAL_AGENDA:
        if agenda_has_similar(m["agenda"], g["title"]):
            continue
        insert_agenda_item(m["agenda"], {"title": g["title"], "type": g["type"], "section": g["section"]}, last=bool(g.get("last")))
        added += 1
    return {"added": added}


def add_csr_agenda(m: dict, items: list[dict] | None = None) -> dict:
    """Pre-load the standard CSR Committee business agenda (committee-level recommendations)."""
    m.setdefault("agenda", [])
    added = 0
    for r in items if items is not None else csr_committee_items():
        if agenda_has_similar(m["agenda"], r["title"]):
            continue
        insert_agenda_item(m["agenda"], {
            "title": r["title"], "type": "Routine" if r.get("type") == "Noting" else "Special",
            "preamble": r.get("minutesPreamble") or r.get("noticePreamble") or "",
            "noticePreamble": r.get("noticePreamble") or "", "minutesPreamble": r.get("minutesPreamble") or "",
            "resolution": "" if r.get("type") == "Noting" else r.get("body") or "",
            "resolutionTables": r.get("tables") or [], "resolution_id": r.get("id")})
        added += 1
    return {"added": added}


def agenda_section_ref(a: dict) -> str:
    if a.get("section"):
        return a["section"]
    g = next((g for g in GENERAL_AGENDA + COMMITTEE_GENERAL_AGENDA if g["title"] == a.get("title")), None)
    return (g or {}).get("section") or ""


_APPOINT = re.compile(r"appoint(?:ment|ed)?\b.{0,80}?\b([A-Z][a-z]+(?: [A-Z][a-z]+)+)")
_REMOVE = re.compile(r"(?:remov|resign|cessation|vacation\b|terminat).{0,80}?\b([A-Z][a-z]+(?: [A-Z][a-z]+)+)")
_DIN = re.compile(r"DIN[:\s]*(\d{8})", re.I)


def detect_conflicts(agenda: list[dict]) -> list[str]:
    """detectResolutionConflicts: a person both appointed and removed, a DIN in several items, duplicate items."""
    issues: list[str] = []
    items = [a for a in agenda or [] if a.get("resolution") or not routine_kind(a.get("title"))]
    appointed, removed = {}, {}
    for a in items:
        txt = (f'{a.get("title") or ""} {a.get("preamble") or a.get("minutesPreamble") or ""} '
               f'{a.get("resolution") or ""}').replace("\n", " ")
        for mx in _APPOINT.finditer(txt):
            appointed[mx[1].lower()] = a.get("title")
        for mx in _REMOVE.finditer(txt):
            removed[mx[1].lower()] = a.get("title")
    for name in appointed:
        if name in removed:
            issues.append(f'"{name}" appears both as an appointment and a removal/resignation in this meeting')
    din_map: dict = {}
    for i, a in enumerate(items):
        txt = f'{a.get("resolution") or ""} {a.get("preamble") or a.get("minutesPreamble") or ""}'
        ident = a.get("id") if a.get("id") is not None else f"#{i}"
        for m2 in _DIN.finditer(txt):
            din = m2[1]
            if din in din_map and din_map[din] != ident:
                issues.append(f"DIN {din} is referenced in multiple agenda items — verify there is no conflict")
            din_map[din] = ident

    def type_key(title):
        t = re.sub(r"\bof\b|\bthe\b|\ba\b", "", str(title or "").lower())
        return re.sub(r"\W+", " ", t).strip()[:40]
    seen: dict = {}
    for a in items:
        if routine_kind(a.get("title")):
            continue
        k = type_key(a.get("title"))
        if k in seen:
            issues.append(f'Possible duplicate agenda items: "{a.get("title")}" and "{seen[k]}"')
        else:
            seen[k] = a.get("title")
    return issues


__all__ = ["BLANK", "fy_of"]
