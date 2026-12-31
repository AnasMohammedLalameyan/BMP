"""The terms and dates of a private placement, read from the company's saved meetings: the Board meeting that approved the offer, the general
meeting, and the meeting that allotted the shares. Only what is blank on the issue is filled in, and only from meetings that clearly belong
to it. fill() writes nothing: app/placement/official.py shows it in the popup and saves it with the posting. save() keeps minutes uploaded in
that popup as meetings in their own registers."""
from __future__ import annotations

import re
from datetime import date, timedelta
from decimal import Decimal

from .. import minutes_service
from ..drafting.fmt import fmt_date
from ..errors import ApiError
from ..fla.records import norm
from ..minutes_extract import extract_lines, parse_minutes
from ..updates.reader import NUMBER, RUPEES, Text, money

PLACED = r"private(?:ly)? place|preferential"
ALLOTTED = r"\ballot(?:s|ted|ment)?\b"
KIND = r"(?:(?:fully paid[- ]?up|compulsorily convertible|new|equity|preference)\s+){0,4}(?:shares|securities)"
PATTERNS = {"number_of_securities": rf"\b({NUMBER})\s+(?:\([^)]{{1,80}}\)\s+)?{KIND}",
            "face_value": rf"(?:{KIND}\s+(?:having |with |of )+(?:a |the )?(?:face|nominal|par)?\s*(?:value )?(?:of )?|(?:face|nominal|par) value (?:of )?){RUPEES}({NUMBER})(?!\s*(?:lakh|lac|crore))",
            "premium": rf"premium (?:of|@) {RUPEES}({NUMBER})", "issue_price": rf"(?:\bat|(?:issue |offer )?price (?:of|is))\s+(?:an? |the )?(?:(?:issue |offer )?price of )?{RUPEES}({NUMBER})"}
LABELS = {"number_of_securities": "Number of securities", "face_value": "Face value ₹", "premium": "Premium ₹", "issue_price": "Issue price ₹"}
MEETINGS = {"allotment_meeting_id": "Allotment", "board_meeting_id": "Offer approved by the Board", "general_meeting_id": "Special resolution"}
TERMS = tuple(PATTERNS)


def terms(text: Text) -> dict[str, tuple[Decimal, str]]:
    """{field: (amount, the sentence)}; price, face value and premium complete one another."""
    out = {}
    for name, pattern in PATTERNS.items():
        m = re.search(pattern, text.body, re.I) or (re.search(pattern, text.heading, re.I) if name == "number_of_securities" else None)
        if m and (n := money(m[1])):
            out[name] = (Decimal(n), text.sentence(m))
    if "face_value" in out and "premium" in out and "issue_price" not in out:
        out["issue_price"] = (out["face_value"][0] + out["premium"][0], out["premium"][1])
    if "face_value" in out and "issue_price" in out and "premium" not in out and out["issue_price"][0] >= out["face_value"][0]:
        out["premium"] = (out["issue_price"][0] - out["face_value"][0], out["issue_price"][1])
    return out


def _candidates(conn, row: dict) -> dict[str, list[dict]]:
    """The held meetings of the year around the issue that dealt with a private placement and belong to no other issue."""
    out: dict[str, list[dict]] = {k: [] for k in MEETINGS}
    rows = conn.execute(
        """SELECT m.id, m.meeting_date, v.code, v.label, i.text, i.minutes_preamble, i.resolution_text FROM core.meeting m JOIN core.lookup_value v ON v.id = m.meeting_type_id
           JOIN core.meeting_agenda_item i ON i.meeting_id = m.id AND NOT i.is_archived
           WHERE m.company_id = %(c)s AND NOT m.is_archived AND m.status = 'held' AND m.meeting_date BETWEEN %(from)s AND %(to)s
             AND NOT EXISTS (SELECT 1 FROM core.private_placement p WHERE p.id <> %(id)s AND NOT p.is_archived AND m.id IN (p.board_meeting_id, p.general_meeting_id, p.allotment_meeting_id))
           ORDER BY m.meeting_date DESC, m.id DESC, i.id""",
        {"c": row["company_id"], "id": row["id"], "from": row["start_date"] - timedelta(days=365), "to": row["start_date"] + timedelta(days=365)}).fetchall()
    for r in rows:
        t = Text(r["text"], r["minutes_preamble"], r["resolution_text"])
        if not re.search(PLACED, t.all, re.I):
            continue
        general = r["code"] in ("EGM", "AGM", "REQUISITIONED", "POSTAL_BALLOT")
        allots = re.search(ALLOTTED, t.heading, re.I) or re.search(r"\b(?:is|are|be|hereby) (?:and (?:is|are) )?(?:hereby )?allotted\b", t.body, re.I)
        field = "general_meeting_id" if general else "allotment_meeting_id" if allots else "board_meeting_id" if r["code"] == "BOARD" else None
        if field and not any(x["id"] == r["id"] for x in out[field]):
            out[field].append({"id": r["id"], "date": r["meeting_date"], "label": r["label"], "terms": terms(t)})
    return out


def fill(conn, row: dict) -> tuple[dict, list[dict], list[str]]:
    """({field: value} for what is blank, [{label, value, quote, meeting}] to show, warnings)."""
    listed = conn.execute("SELECT coalesce(sum(number_of_securities), 0)::bigint AS n FROM core.placement_allottee WHERE placement_id = %s AND NOT is_archived", (row["id"],)).fetchone()["n"]
    count = row["number_of_securities"] or listed or None
    found, values, shown, warnings = _candidates(conn, row), {}, [], []
    chosen: dict[str, dict] = {}
    for field, label in MEETINGS.items():                                              # the allotment first: the others came before it
        if row[field]:
            hit = next((x for x in found[field] if x["id"] == row[field]), None)
            if hit:
                chosen[field] = hit
            continue
        last = chosen.get("allotment_meeting_id")
        fits = [x for x in found[field] if (not last or x["date"] <= last["date"]) and (count is None or x["terms"].get("number_of_securities", (count,))[0] == count)]
        if len(fits) == 1:
            chosen[field] = x = fits[0]
            values[field] = x["id"]
            shown.append({"label": label, "value": f"{x['label']} of {fmt_date(x['date'])}", "quote": None, "meeting": None})
        elif fits:
            warnings.append(f"{label}: {len(fits)} saved meetings could be the one ({', '.join(fmt_date(x['date']) for x in fits[:4])}). Choose it under Details.")
    for name in TERMS:
        for x in chosen.values():
            if name not in x["terms"]:
                continue
            n, quote = x["terms"][name]
            now = row[name] if row[name] is not None else values.get(name)
            if now is None:
                values[name] = int(n) if name == "number_of_securities" else n.quantize(Decimal("0.0001"))
                shown.append({"label": LABELS[name], "value": f"{n.normalize():,f}", "quote": quote, "meeting": f"{x['label']} of {fmt_date(x['date'])}"})
            elif Decimal(now) != n:
                warnings.append(f"{LABELS[name].removesuffix(' ₹')}: the {x['label'].lower()} of {fmt_date(x['date'])} says {n.normalize():,f}, not {Decimal(now).normalize():,f}.")
    n, price = (values.get(k, row[k]) for k in ("number_of_securities", "issue_price"))
    if row["total_amount"] is None and n and price is not None and values:
        values["total_amount"] = (n * Decimal(price)).quantize(Decimal("0.01"))
    return values, shown, warnings


# ---- minutes uploaded in the popup -------------------------------------------------------------------------
REGISTERS = (("egm", "Extraordinary General Meeting", r"extra[- ]?ordinary general meeting|\begm\b"), ("agm", "Annual General Meeting", r"annual general meeting|\bagm\b"),
             ("board", "Board Meeting", r"meeting of the board|board meeting|board of directors"))
_LTD = r"\b(private|pvt|limited|ltd|llp)\b"


def _register(name: str, lines: list[str]) -> tuple[str, str] | None:
    """The register the minutes belong to, by their title; else by the name of the file."""
    title = next((ln for ln in lines[:15] if re.search(r"\bminutes\b|\bheld on\b", ln, re.I)), " ".join(lines[:5]))
    for text in (title, re.sub(r"[_-]+", " ", name)):
        if re.search(r"\bcommittee\b", text, re.I) and not re.search(r"extra[- ]?ordinary|annual general", text, re.I):
            return None
        for key, label, pattern in REGISTERS:
            if re.search(pattern, text, re.I):
                return key, label
    return None


def _same_company(name: str, lines: list[str]) -> bool:
    def plain(s: str) -> str:
        return " ".join(re.sub(_LTD, " ", norm(s)).split())
    return plain(name) in plain(" ".join(lines[:40]))


def save(conn, engine, ctx, company: dict, name: str, raw: bytes) -> dict:
    """The minutes in one file, saved as a meeting of the company. Refuses, with the reason, what does not clearly belong here.
    A meeting that is already saved for that day only gets the wording it lacks."""
    try:
        lines, got = extract_lines(name, raw), parse_minutes(name, raw)
    except ValueError as e:
        raise ApiError(400, "unsupported", str(e))
    kind = _register(name, lines)
    if kind is None:
        raise ApiError(400, "not_minutes", "This does not look like the minutes of a Board Meeting or a general meeting.")
    if not _same_company(company["name"], lines):
        raise ApiError(400, "other_company", f"The minutes do not name {company['name']}.")
    if not any(re.search(PLACED, " ".join((a["text"], a["minutes_preamble"] or "", a["resolution_text"] or "")), re.I) for a in got["agenda"]):
        raise ApiError(400, "no_placement", "No agenda item about a private placement was found in it.")
    if not got["meeting_date"]:
        raise ApiError(400, "no_date", "The date of the meeting was not found in it. Add the meeting in its own register.")
    register, label = kind
    on = date.fromisoformat(got["meeting_date"])
    if on > date.today():
        raise ApiError(400, "future", f"The meeting is dated {fmt_date(on)}, which is still to come.")
    out = {"name": name, "register": register, "label": label, "date": on}
    code = minutes_service.BY_KEY[register][5]
    have = conn.execute("""SELECT m.id, m.status FROM core.meeting m JOIN core.lookup_value v ON v.id = m.meeting_type_id
                           WHERE m.company_id = %s AND v.code = %s AND m.meeting_date = %s AND NOT m.is_archived ORDER BY m.id""", (company["id"], code, on)).fetchall()
    if have:
        return {**out, "meeting_id": have[0]["id"], "new": False, "changed": _complete(conn, engine, ctx, have, got["agenda"], label, on)}
    p = got["particulars"]
    present = {minutes_service._norm(x) for x in re.split(r"[,;\n]", p.get("directors_present") or "")} - {""}
    roster = minutes_service.roster(conn, company["id"], on)
    body = {"meeting_date": got["meeting_date"], **{k: p[k] for k in ("meeting_time", "chairman", "invitees_present", "leave_of_absence", "notice_date", "signing_date", "signing_place") if p.get(k)},
            "agenda": [{"text": a["text"], "reg30": a["reg30"], "forms": ", ".join(a["forms"]), "docs": ", ".join(a["docs"]), "minutes_preamble": a["minutes_preamble"], "resolution_text": a["resolution_text"]} for a in got["agenda"]]}
    if present and register == "board":
        body["attendance"] = [{"directorship_id": r["directorship_id"], "attended": minutes_service._norm(r["full_name"]) in present} for r in roster]
    made = minutes_service.create_meeting(conn, engine, ctx, company["id"], register, body)
    return {**out, "meeting_id": made["meeting_id"], "new": True, "changed": len(got["agenda"])}


def _complete(conn, engine, ctx, have: list[dict], agenda: list[dict], label: str, on: date) -> int:
    where = f"The {label} of {fmt_date(on)} is already saved"
    if len(have) > 1:
        raise ApiError(409, "several", f"{where} {len(have)} times. Archive the extra one first.")
    if have[0]["status"] != "held":
        raise ApiError(409, "not_held", f"{where}, but it is not marked as held. Open it and mark it held.")
    items = {norm(i["text"]): i for i in conn.execute("SELECT id, text, minutes_preamble, resolution_text FROM core.meeting_agenda_item WHERE meeting_id = %s AND NOT is_archived ORDER BY id DESC", (have[0]["id"],))}
    done = 0
    for a in agenda:
        item = items.get(norm(a["text"]))
        if item is None:
            if re.search(PLACED, a["text"], re.I):
                raise ApiError(409, "other_agenda", f"{where} without the item “{a['text'][:120]}”. Open that meeting and upload the minutes there.")
            continue
        new = {k: a[k] for k in ("minutes_preamble", "resolution_text") if a[k] and not (item[k] or "").strip()}
        if new:
            engine.update(conn, "meeting_agenda_item", ctx, str(item["id"]), new)
            done += 1
    return done
