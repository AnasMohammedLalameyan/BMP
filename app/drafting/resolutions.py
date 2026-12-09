"""The firm's resolution library (Resolution Master): search, add / edit / copy, archive, import from a document, and
the firm-style preamble for an item that has none. Ported from app.js preambleOf, PREAMBLE_TOPICS, searchResolutions
and extractResolutions. AI is never needed: imports are read by rules and every item is reviewed before it is saved.
"""
from __future__ import annotations

import re

from psycopg.types.json import Jsonb

from ..errors import bad_request, conflict, not_found

KINDS = ("Resolution", "Noting", "Special")
SOURCES = ("docket", "builtin", "firm", "import", "circular")

PREAMBLE_TOPICS = [
    (r"leave of absence", "The Board shall consider granting leave of absence to the Director(s) who has/have intimated their inability to attend the Meeting.", True),
    (r"\bquorum\b", "The Chairperson shall ascertain the quorum as required under Section 174 of the Companies Act, 2013, both at the commencement of and throughout the Meeting.", True),
    (r"chairperson|chairman of the meeting|elect.*chair|appoint.*chair", "The Directors present at the Meeting shall appoint a Chairperson from amongst themselves to conduct the proceedings of the Meeting.", True),
    (r"circular resolution", "The resolutions passed by way of circulation since the previous Board meeting are, pursuant to Section 175(2) of the Companies Act, 2013, placed before the Board to be noted.", True),
    (r"minutes of the (previous|last)|confirm.*minutes|note.*minutes", "The Minutes of the previous Meeting of the Board of Directors, circulated to all the Directors along with the agenda, are placed before the Board for confirmation.", False),
    (r"disclosure of interest|\bmbp.?1\b|section 184|interest.*director", "Disclosures of interest received from the Directors under Section 184(1) of the Companies Act, 2013 in Form MBP-1 are placed before the Board.", False),
    (r"\bdir.?8\b|declaration.*164|disqualif", "Declarations received from the Directors under Section 164 of the Companies Act, 2013 in Form DIR-8 are placed before the Board.", False),
    (r"casual vacancy", "It is proposed to fill the casual vacancy in the office of the Statutory Auditor of the Company, subject to the approval of the Members.", False),
    (r"internal auditor", "It is proposed to appoint the Internal Auditor of the Company pursuant to Section 138 of the Companies Act, 2013.", False),
    (r"secretarial auditor", "It is proposed to appoint the Secretarial Auditor of the Company pursuant to Section 204 of the Companies Act, 2013.", False),
    (r"cost auditor", "It is proposed to appoint the Cost Auditor of the Company pursuant to Section 148 of the Companies Act, 2013.", False),
    (r"re-?appoint.*auditor|appoint.*(statutory )?auditor|ratif.*auditor", "It is proposed to recommend to the Members the appointment / re-appointment of the Statutory Auditors of the Company. The Company has received their consent and eligibility certificate under Section 139 of the Act.", False),
    (r"resignation", "The Company has received a resignation, the relevant intimation in respect of which is placed before the Board.", False),
    (r"additional director", "It is proposed to appoint an Additional Director on the Board. The Company has received the consent in Form DIR-2 and the declaration in Form DIR-8 that he/she is not disqualified from appointment under Section 164 of the Act.", False),
    (r"independent director", "It is proposed to appoint an Independent Director on the Board, who has furnished a declaration of independence under Section 149(6) of the Act.", False),
    (r"change in designation|appoint.*(managing director|whole.?time director|executive director)|regulari[sz]e", "It is proposed to appoint / change the designation of a Director of the Company on the terms placed before the Board, subject to such approvals as may be required.", False),
    (r"company secretary|chief financial officer|\bcfo\b|\bkmp\b|key managerial|chief executive|\bceo\b", "It is proposed to appoint Key Managerial Personnel of the Company pursuant to Section 203 of the Companies Act, 2013.", False),
    (r"annual general meeting|\bagm\b", "It is proposed to convene the Annual General Meeting of the Company. The draft Notice convening the said Meeting is placed before the Board.", False),
    (r"extra.?ordinary general meeting|\begm\b|general meeting", "It is proposed to convene a General Meeting of the Company. The draft Notice convening the said Meeting is placed before the Board.", False),
    (r"related party|\brpt\b|section 188", "It is proposed to approve the related party transaction(s) of the Company pursuant to Section 188 of the Companies Act, 2013, the particulars of which are placed before the Board.", False),
    (r"open.*bank account|bank account.*open|opening of (the )?bank", "It is proposed to open a bank account of the Company with the bank named below to facilitate its banking operations.", False),
    (r"close.*bank account|closure of (the )?bank", "It is proposed to close the bank account of the Company particularised below.", False),
    (r"authori[sz]e.*signator|signator.*bank|operate.*account|change.*signator", "It is proposed to authorise the official(s) named below as the authorised signatory(ies) to operate the bank account(s) of the Company.", False),
    (r"borrow|section 180|section 186|loan|guarantee|invest", "It is proposed to consider the borrowing / loan / investment proposal of the Company, within the limits permitted under the applicable provisions of the Companies Act, 2013.", False),
    (r"allot|bonus|rights issue|sweat equity|\besop\b|preferential|transfer of shares|increase.*(authorised|authorized).*capital|share capital", "It is proposed to consider the proposal relating to the securities / share capital of the Company, the particulars of which are placed before the Board.", False),
    (r"financial statement|audited account|adopt.*account|approve.*(the )?account|unaudited|financial result", "The Financial Statements of the Company together with the Auditor's Report thereon are placed before the Board for its approval.", False),
    (r"board.?s report|director.?s report", "The draft Board's Report for the financial year, together with its annexures, is placed before the Board.", False),
    (r"dividend", "It is proposed to consider the payment / declaration of dividend, the particulars of which are placed before the Board.", False),
    (r"registered office|shift.*office|change.*office", "It is proposed to consider the change in the registered office of the Company pursuant to Section 12 of the Companies Act, 2013.", False),
    (r"\bcharge\b|chg-?\d", "It is proposed to consider the creation / modification / satisfaction of charge and the filing of the requisite particulars with the Registrar of Companies.", False),
    (r"digital signature|\bdsc\b", "It is proposed to authorise the procurement / use of the Digital Signature Certificate for and on behalf of the Company.", False),
    (r"common seal", "It is proposed to adopt the common seal of the Company and to lay down the manner of its affixation.", False),
    (r"power of attorney|authori[sz]e.*(sign|execute|represent|deal)|authori[sz]ed representative|represent the company|complaints officer|nodal officer", "It is proposed to authorise the person named below to represent / sign / execute documents for and on behalf of the Company, the particulars of which are placed before the Board.", False),
    (r"file.*(form|roc|registrar)|authori[sz]e.*filing", "To give effect to the resolution(s) passed at this Meeting, it is proposed to authorise the filing of the necessary e-forms with the Registrar of Companies.", False),
]


def preamble_of(title: str, body: str = "", kind: str = "Resolution", preamble: str = "") -> str:
    """The stored preamble, else a firm-style one chosen from the subject matter (preambleOf)."""
    if preamble and preamble.strip():
        return preamble
    t = re.sub(r"[.:]\s*$", "", (title or "").strip())
    if not t:
        return ""
    tail = ("The Board may take note of the same." if kind == "Noting"
            else "The Directors are requested to consider and, if thought fit, pass the following resolution with or without modification(s):")
    hay = (t + " " + (body or ""))[:600]
    for pat, txt, self_complete in PREAMBLE_TOPICS:
        if re.search(pat, hay, re.I):
            return txt if self_complete else f"{txt} {tail}"
    return f'The matter in respect of "{t}" was placed before the Board for its consideration. {tail}'


def title_key(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (title or "").lower()).strip()


COLUMNS = ("id", "title", "category", "kind", "notice_preamble", "minutes_preamble", "body", "resolution_tables",
           "source", "is_builtin", "copied_from_id", "circular_resolution_id", "created_at", "updated_at")
SELECT = "SELECT " + ", ".join(COLUMNS) + " FROM core.model_resolution"


def search(conn, q: str = "", category: str | None = None, limit: int = 50, offset: int = 0) -> dict:
    """Every term must appear (AND, as searchResolutions); title hits rank first. Postgres full text, with a
    substring match so partial words ('appoint', 'MBP') still find items."""
    terms = [t for t in re.split(r"\s+", (q or "").strip().lower()) if t]
    where, params = ["NOT is_archived"], {"lim": max(1, min(limit, 200)), "off": max(0, offset)}
    if category:
        where.append("category = %(cat)s")
        params["cat"] = category
    rank = "0::int"
    if terms:
        conds, ranks = [], []
        for i, t in enumerate(terms):
            params[f"t{i}"] = t
            params[f"l{i}"] = f"%{t}%"
            hay = ("lower(title || ' ' || category || ' ' || coalesce(notice_preamble,'') || ' ' || "
                   "coalesce(minutes_preamble,'') || ' ' || coalesce(body,''))")
            conds.append(f"(search @@ plainto_tsquery('english', %(t{i})s) OR {hay} LIKE %(l{i})s)")
            ranks.append(f"(CASE WHEN lower(title) LIKE %(l{i})s THEN 3 ELSE 1 END)")
        where.append(" AND ".join(conds))
        rank = " + ".join(ranks)
    sql = (f"{SELECT} WHERE {' AND '.join(where)} ORDER BY ({rank}) DESC, is_builtin DESC, title "
           f"LIMIT %(lim)s OFFSET %(off)s")
    rows = conn.execute(sql, params).fetchall()
    total = conn.execute(f"SELECT count(*) AS n FROM core.model_resolution WHERE {' AND '.join(where)}", params).fetchone()["n"]
    return {"resolutions": rows, "total": total}


def categories(conn) -> list[dict]:
    return conn.execute("SELECT category, count(*) AS n FROM core.model_resolution WHERE NOT is_archived "
                        "GROUP BY category ORDER BY category").fetchall()


def get(conn, rid: int) -> dict:
    row = conn.execute(f"{SELECT} WHERE id = %s AND NOT is_archived", (rid,)).fetchone()
    if row is None:
        raise not_found("Resolution")
    return row


def _clean(body: dict, partial: bool = False) -> dict:
    out: dict = {}
    errors: dict = {}
    for k in ("title", "category", "notice_preamble", "minutes_preamble", "body"):
        if k in body:
            v = body[k]
            out[k] = (str(v).strip() if v is not None else None) or None
    if "kind" in body:
        if body["kind"] not in KINDS:
            errors["kind"] = "Use Resolution, Noting or Special"
        out["kind"] = body["kind"]
    if "resolution_tables" in body:
        tables = body["resolution_tables"] or []
        if not isinstance(tables, list) or not all(isinstance(t, str) for t in tables):
            errors["resolution_tables"] = "A list of tables"
        out["resolution_tables"] = tables
    if not partial or "title" in out:
        if not out.get("title"):
            errors["title"] = "Required"
    if "category" in out and not out["category"]:
        out["category"] = "General"
    if errors:
        raise bad_request("Please correct the highlighted fields.", errors)
    return out


def duplicate_of(conn, title: str, exclude: int | None = None) -> dict | None:
    return conn.execute("SELECT id, title, source FROM core.model_resolution WHERE title_key = %s AND NOT is_archived "
                        "AND (%s::bigint IS NULL OR id <> %s) ORDER BY is_builtin DESC, id LIMIT 1",
                        (title_key(title), exclude, exclude)).fetchone()


def insert(conn, values: dict, *, source: str = "firm", is_builtin: bool = False, copied_from_id=None,
           circular_resolution_id=None) -> dict:
    v = {"category": "General", "kind": "Resolution", **values}
    return conn.execute(
        """INSERT INTO core.model_resolution (title, category, kind, notice_preamble, minutes_preamble, body, resolution_tables,
                                              source, is_builtin, copied_from_id, circular_resolution_id)
           VALUES (%(title)s, %(category)s, %(kind)s, %(notice_preamble)s, %(minutes_preamble)s, %(body)s, %(tables)s,
                   %(source)s, %(builtin)s, %(copied)s, %(circ)s) RETURNING """ + ", ".join(COLUMNS),
        {"title": v["title"], "category": v.get("category") or "General", "kind": v.get("kind") or "Resolution",
         "notice_preamble": v.get("notice_preamble"), "minutes_preamble": v.get("minutes_preamble"), "body": v.get("body"),
         "tables": Jsonb(v.get("resolution_tables") or []), "source": source, "builtin": is_builtin,
         "copied": copied_from_id, "circ": circular_resolution_id}).fetchone()


def create(conn, body: dict) -> dict:
    v = _clean(body)
    dup = duplicate_of(conn, v["title"])
    if dup and not body.get("allow_duplicate"):
        raise conflict(f'The library already has "{dup["title"]}".', "duplicate")
    return insert(conn, v, source="firm")


def update(conn, rid: int, body: dict) -> dict:
    """Edit an item. A built-in is never changed: the edit is saved as an editable copy (copied_from_id)."""
    cur = get(conn, rid)
    v = _clean(body, partial=True)
    if cur["is_builtin"]:
        merged = {k: cur[k] for k in ("title", "category", "kind", "notice_preamble", "minutes_preamble", "body", "resolution_tables")}
        merged.update(v)
        row = insert(conn, merged, source="firm", copied_from_id=rid)
        return {"resolution": row, "copied": True}
    if body.get("updated_at") and str(body["updated_at"]) != cur["updated_at"].isoformat():
        raise conflict("This resolution was changed by someone else. Reload it and edit again.", "stale")
    if not v:
        return {"resolution": cur, "copied": False}
    sets, params = [], {"id": rid}
    for k, val in v.items():
        sets.append(f"{k} = %({k})s")
        params[k] = Jsonb(val) if k == "resolution_tables" else val
    row = conn.execute(f"UPDATE core.model_resolution SET {', '.join(sets)} WHERE id = %(id)s RETURNING " + ", ".join(COLUMNS),
                       params).fetchone()
    return {"resolution": row, "copied": False}


def archive(conn, rid: int, actor: int) -> dict:
    cur = get(conn, rid)
    if cur["is_builtin"]:
        raise conflict("Built-in resolutions cannot be archived. Copy and edit one instead.", "builtin")
    conn.execute("UPDATE core.model_resolution SET is_archived = true, archived_at = now(), archived_by = %s WHERE id = %s",
                 (actor, rid))
    return {"archived": rid}


# ---------------------------------------------------------------- import from a compendium / textbook
def _clean_text(s: str) -> str:
    s = s.replace(" ", " ")
    s = re.sub(r"Ci?mplyFive['’`s ]*Text of Model Resolutions[\s\S]*?2013", " ", s, flags=re.I)
    s = re.sub(r"Page\s*\|\s*\w+", " ", s, flags=re.I)
    s = re.sub(r"(January|February|March|April|May|June|July|August|September|October|November|December)\s*\d{4}\s*Edition", " ", s, flags=re.I)
    return re.sub(r"[ \t]+", " ", s)


def _tidy(s: str) -> str:
    s = re.sub(r"^[\s\"“”']+", "", str(s))
    s = re.sub(r"[\s\"“”']+$", "", s)
    return re.sub(r" ?\n ?", "\n", re.sub(r"[ \t]+", " ", s)).strip()


def _clean_title(s: str) -> str:
    s = re.sub(r"\s+", " ", str(s))
    s = re.sub(r"\s+([.,;:])", r"\1", s)
    s = re.sub(r"\b([a-z]) (?=[a-z]\b)", r"\1", s)
    return re.sub(r"\s+\d{1,3}$", "", s).strip()


def _type_of(body: str, default="Resolution") -> str:
    return "Special" if re.search(r"\bspecial resolution\b", body, re.I) else default


def extract_resolutions(text: str) -> list[dict]:
    """extractResolutions: model resolutions read out of an uploaded compendium (heuristic; reviewed before saving)."""
    t = _clean_text(text or "")
    out: list[dict] = []
    seen: set[str] = set()
    toc: dict[str, str] = {}
    for m in re.finditer(r"(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)\s+([A-Za-z][^\n]{3,110}?)\s+(\d{1,3})\b", t):
        toc.setdefault(m[1], _clean_title(m[2]))
    segs = re.split(r"Proposed Resolution\s*:?", t, flags=re.I)
    if len(segs) > 2:
        for i in range(1, len(segs)):
            nums = re.findall(r"(\d{1,2}\.\d{1,2}(?:\.\d{1,2})?)", segs[i - 1])
            num = nums[-1] if nums else None
            body = _tidy(re.split(r"Minutes\s*[–\-]\s*Gist|Gist of Discussion|Minutes\s*[–\-]|Explanation\b", segs[i], flags=re.I)[0])
            title = toc.get(num, "") if num else ""
            if not title:
                g = re.search(r"(To\s+[A-Z][^\n]{3,90})\s*$", segs[i - 1])
                title = _clean_title(g[1]) if g else ""
            if len(body) > 20 and title and title.lower() not in seen:
                seen.add(title.lower())
                out.append({"title": title, "body": body, "kind": _type_of(body), "category": "Model Resolutions"})
    for num, title in toc.items():
        key = title.lower()
        if key in seen or len(title) < 5:
            continue
        start = re.escape(" ".join(title.split()[:4]))
        hits = list(re.finditer(re.escape(num) + r"\s+" + start, t, re.I))
        if not hits:
            continue
        last = hits[-1]
        chunk = t[last.start():last.start() + 1600]
        rest = chunk[len(num) + 2:]
        nh = re.search(r"\d{1,2}\.\d{1,2}(?:\.\d{1,2})?\s+(?:To\s+[A-Z]|[A-Z][a-z])", rest)
        if nh and nh.start() > 60:
            chunk = chunk[:len(num) + 2 + nh.start()]
        pr = re.search(r"Proposed Resolution|Draft Resolution", chunk, re.I)
        if pr:
            body = _tidy(re.split(r"Minutes\s*[–\-]|Gist of Discussion", re.sub(r"^[\s\S]*?Resolution\s*:?", "", chunk[pr.start():], count=1, flags=re.I), flags=re.I)[0])
        else:
            body = chunk[len(num):]
            body = re.sub(start, "", body, count=1, flags=re.I)
            body = _tidy(re.split(r"Minutes\s*[–\-]|Gist of Discussion", body, flags=re.I)[0])
        if len(body) > 15:
            seen.add(key)
            out.append({"title": _clean_title(title), "body": body,
                        "kind": _type_of(body, "Resolution" if re.search(r"resolved that", body, re.I) else "Noting"),
                        "category": "Model Resolutions"})
    if not out:
        rx = re.compile(r"((?:To|That|Resolution)\b[^\n]{4,110})\s+([\s\S]{0,400}?(?:RESOLVED THAT|RESOLVED FURTHER THAT)[\s\S]{10,1400}?)(?=(?:\s(?:To\s+[A-Z])|\s\d{1,2}\.\d|$))", re.I)
        for m in rx.finditer(t):
            title, body = _clean_title(m[1]), _tidy(m[2])
            if title and len(body) > 20 and title.lower() not in seen:
                seen.add(title.lower())
                out.append({"title": title, "body": body, "kind": _type_of(body), "category": "Imported"})
    return out


def import_candidates(conn, text: str, parsed: list[dict] | None = None) -> list[dict]:
    """Parsed items with a firm-style preamble where none was read, and the duplicate each one would make."""
    items = parsed if parsed is not None else extract_resolutions(text)
    out = []
    for it in items:
        pre = preamble_of(it["title"], it.get("body", ""), it.get("kind", "Resolution"))
        dup = duplicate_of(conn, it["title"])
        out.append({**it, "notice_preamble": it.get("notice_preamble") or pre, "minutes_preamble": it.get("minutes_preamble") or pre,
                    "duplicate_of": dup, "apply": dup is None})
    return out


def save_imports(conn, items: list[dict]) -> dict:
    added, skipped = [], []
    for it in items or []:
        if not it.get("apply", True):
            continue
        v = _clean({k: it.get(k) for k in ("title", "category", "kind", "notice_preamble", "minutes_preamble", "body",
                                           "resolution_tables") if k in it})
        if duplicate_of(conn, v["title"]):
            skipped.append(v["title"])
            continue
        added.append(insert(conn, v, source="import"))
    return {"added": added, "skipped": skipped}


def to_agenda_item(r: dict) -> dict:
    """What an agenda row receives when this resolution is inserted (insertAgendaItem with both preambles)."""
    pre_n = r.get("notice_preamble") or preamble_of(r["title"], r.get("body") or "", r.get("kind") or "Resolution")
    pre_m = r.get("minutes_preamble") or pre_n
    noting = r.get("kind") == "Noting"
    return {"text": r["title"], "item_type": "Routine" if noting else "Special", "resolution_id": r["id"],
            "notice_preamble": pre_n, "minutes_preamble": pre_m, "resolution_text": "" if noting else (r.get("body") or ""),
            "resolution_tables": r.get("resolution_tables") or []}
