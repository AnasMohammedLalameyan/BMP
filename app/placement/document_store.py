"""A private placement's documents: collecting what they are made from, building the Word files, versions, and the
maker-checker rules (Draft -> Under review -> Approved -> Signed), as for a meeting's documents (app/drafting/render.py)."""
from __future__ import annotations

import io
import re
import zipfile
from dataclasses import replace
from datetime import timedelta
from pathlib import Path

from docx.enum.section import WD_ORIENT
from docx.oxml.ns import qn

from ..access import UserCtx
from ..drafting import html_docx, render
from ..drafting.fmt import std_time
from ..drafting.wording import load_settings
from ..errors import ApiError, bad_request, conflict, forbidden, not_found
from .compliance import SHARE_CLASS, capital_position
from .documents import KINDS, LETTERS, STATEMENTS, Draft, Source, draft, fingerprint, unanswered
from .service import _linked_meetings, today

SUBJECT = "placement_document"                              # ops.confirmation.subject_type
TYPE = "DRAFT_PLACEMENT"
COMPANY_KINDS = [k for k in KINDS if k != "covering_letter"]   # PAS-4 without an addressee is the specimen the Board approves
MAX_AT_ONCE = 20
CHAR, CELL = 73_000, 150_000                               # EMU: about the width of a letter, and of a cell's margins


# ---- what the documents are made from -------------------------------------------------------------
def source(conn, row: dict) -> Source:
    cid, linked = row["company_id"], _linked_meetings(conn, row)
    company = conn.execute(
        """SELECT c.name, c.cin, c.registered_address, c.email, c.website, c.phone, c.date_of_incorporation, c.roc,
                  (SELECT string_agg(a.description, '; ' ORDER BY a.turnover_percent DESC NULLS LAST, a.id)
                     FROM core.company_business_activity a WHERE a.company_id = c.id AND NOT a.is_archived) AS business
           FROM core.company c WHERE c.id = %s""", (cid,)).fetchone()
    directors = conn.execute(
        """SELECT ds.id, d.full_name AS name, d.din, d.address, d.occupation,
                  (SELECT lv.label FROM core.directorship_role r JOIN core.lookup_value lv ON lv.id = r.designation_id
                    WHERE r.directorship_id = ds.id AND NOT r.is_archived AND (r.end_date IS NULL OR r.end_date >= current_date)
                    ORDER BY r.start_date DESC NULLS LAST LIMIT 1) AS designation
           FROM core.directorship ds JOIN core.director d ON d.id = ds.director_id
           WHERE ds.company_id = %s AND ds.is_board_member AND NOT ds.is_archived AND ds.start_date <= current_date
             AND (ds.end_date IS NULL OR ds.end_date >= current_date)
           ORDER BY ds.is_signatory DESC, ds.start_date, ds.id""", (cid,)).fetchall()
    register = (
        """SELECT CASE lv.code WHEN 'EQUITY' THEN 'Equity' WHEN 'PREFERENCE' THEN 'Preference' ELSE lv.label END AS cls,
                  sh.folio_number AS folio, s.name, s.address, s.pan, cat.label AS category, sh.number_of_shares AS shares, sh.face_value,
                  sh.distinctive_from, sh.distinctive_to,
                  (SELECT min(o.valid_from) FROM core.shareholding o WHERE o.company_id = sh.company_id AND o.shareholder_id = sh.shareholder_id
                      AND o.share_class_id = sh.share_class_id AND NOT o.is_archived) AS since,
                  (SELECT string_agg(t.certificate_no, ', ' ORDER BY t.allotment_date, t.id) FROM core.allotment t WHERE t.company_id = sh.company_id
                      AND t.shareholder_id = sh.shareholder_id AND t.share_class_id = sh.share_class_id AND NOT t.is_archived) AS certificate_no
           FROM core.shareholding sh JOIN core.shareholder s ON s.id = sh.shareholder_id JOIN core.share_class sc ON sc.id = sh.share_class_id
           JOIN core.lookup_value lv ON lv.id = sc.class_id LEFT JOIN core.lookup_value cat ON cat.id = s.category_id
           WHERE sh.company_id = %(cid)s AND NOT sh.is_archived
             AND CASE WHEN %(on)s::date IS NULL THEN sh.valid_to IS NULL ELSE sh.valid_from <= %(on)s AND (sh.valid_to IS NULL OR sh.valid_to >= %(on)s) END
           ORDER BY lv.sort_order, sh.folio_number NULLS LAST, sh.id""")
    members = conn.execute(register, {"cid": cid, "on": None}).fetchall()
    posted = row.get("official_at") and row["allotment_date"] - timedelta(days=1)
    before = conn.execute(register, {"cid": cid, "on": posted}).fetchall() if posted else None
    allottees = conn.execute("SELECT * FROM core.placement_allottee WHERE placement_id = %s AND NOT is_archived ORDER BY id", (row["id"],)).fetchall()
    after = capital_position(row)["after_shares"] if row["security_type"] in SHARE_CLASS else 0
    for a in allottees:
        n = a["number_of_securities"]
        a["due"] = a["amount_payable"] if a["amount_payable"] is not None else (
            n * row["issue_price"] if n is not None and row["issue_price"] is not None else None)
        a["percent_after"] = round(100 * n / after, 4) if n and after else None

    def held(name: str, meeting: str):                      # a document is drafted before the meeting it is for, so a planned date will do
        return row[name] or (linked[meeting]["meeting_date"] if meeting in linked else None)
    at = ""
    if "general_meeting_id" in linked:
        m = conn.execute("SELECT start_time, venue FROM core.meeting WHERE id = %s", (row["general_meeting_id"],)).fetchone()
        at = (f" at {std_time(m['start_time'])}" if m["start_time"] else "") + (f" at {m['venue']}" if m["venue"] else "")
    return Source(
        issue=row, company=company, today=today(conn), directors=directors, allottees=allottees, members=members, members_before=before,
        financials={r["financial_year"]: r for r in conn.execute(
            "SELECT financial_year, net_worth, net_profit FROM core.company_financials WHERE company_id = %s AND NOT is_archived", (cid,))},
        remuneration={(r["directorship_id"], r["financial_year"]): r["total"] for r in conn.execute(
            "SELECT directorship_id, financial_year, sum(total) AS total FROM core.remuneration WHERE company_id = %s AND NOT is_archived "
            "AND directorship_id IS NOT NULL GROUP BY 1, 2", (cid,))},
        board_date=held("board_meeting_date", "board_meeting_id"), general_date=held("special_resolution_date", "general_meeting_id"),
        general_at=at, allotment_date=held("allotment_date", "allotment_meeting_id"))


# ---- the statements of fact -----------------------------------------------------------------------
def statements(conn, row: dict) -> dict:
    d, by = Draft(Source(row, {}, None)), row.get("disclosures_confirmed_by")
    name = conn.execute("SELECT name FROM core.app_user WHERE id = %s", (by,)).fetchone() if by else None
    given = row.get("disclosures") or {}
    return {"items": [{"key": k, "label": s.label, "standard": s.standard, "answered": d.answered(k), "uses_standard": bool((given.get(k) or {}).get("standard")),
                       "text": (given.get(k) or {}).get("text") or ""} for k, s in STATEMENTS.items()],
            "confirmed_by_name": name["name"] if name else None, "confirmed_at": row.get("disclosures_confirmed_at")}


def answer_statements(conn, ctx: UserCtx, row: dict, answers, seen: str) -> None:
    """answers: {key: {"standard": true} | {"text": "..."} | null}. A key left out keeps its answer."""
    from psycopg.types.json import Jsonb
    if not isinstance(answers, dict) or not answers:
        raise bad_request("Nothing to save.")
    out, errors = dict(row.get("disclosures") or {}), {}
    for key, a in answers.items():
        if key not in STATEMENTS:
            errors[key] = "Not a statement of these documents"
        elif a is None:
            out.pop(key, None)
        elif isinstance(a, dict) and a.get("standard") is True and STATEMENTS[key].standard:
            out[key] = {"standard": True}
        elif isinstance(a, dict) and isinstance(a.get("text"), str) and a["text"].strip():
            if len(a["text"]) > 3000:
                errors[key] = "Too long"
            out[key] = {"text": a["text"].strip()}
        else:
            errors[key] = "Say what is true for this issue"
    if errors:
        raise bad_request("Please correct the highlighted fields.", errors)
    if conn.execute("UPDATE core.private_placement SET disclosures = %s, disclosures_confirmed_by = %s, disclosures_confirmed_at = now() "
                    "WHERE id = %s AND updated_at = %s::timestamptz", (Jsonb(out), ctx.id, row["id"], seen)).rowcount == 0:
        raise conflict("This record was changed by someone else. Reload it and try again.", "stale")


# ---- the register ---------------------------------------------------------------------------------
def _versions(conn, placement_id: int, allottee_ids: list[int] | None) -> dict[tuple, list[dict]]:
    """Every version by (kind, allottee), oldest first; allottee_ids=None: the documents of the issue as a whole."""
    rows = conn.execute(
        """SELECT v.*, d.filename, u.name AS created_by_name, q.requested_by, r.name AS requested_by_name
           FROM core.placement_document v JOIN core.document d ON d.id = v.document_id LEFT JOIN core.app_user u ON u.id = v.created_by
           LEFT JOIN LATERAL (SELECT requested_by FROM ops.confirmation c WHERE c.subject_type = 'placement_document' AND c.subject_id = v.id
                              AND c.status = 'pending' AND NOT c.is_archived ORDER BY c.id DESC LIMIT 1) q ON true
           LEFT JOIN core.app_user r ON r.id = q.requested_by
           WHERE v.placement_id = %(p)s AND NOT v.is_archived
             AND CASE WHEN %(a)s::bigint[] IS NULL THEN v.allottee_id IS NULL ELSE v.allottee_id = ANY(%(a)s::bigint[]) END
           ORDER BY v.version""", {"p": placement_id, "a": allottee_ids}).fetchall()
    out: dict[tuple, list[dict]] = {}
    for r in rows:
        out.setdefault((r["doc_kind"], r["allottee_id"]), []).append(r)
    return out


def slot(src: Source, kind: str, who: dict | None, versions: list[dict]) -> dict:
    current = versions[-1] if versions else None
    generated = current is None or current["origin"] == "generated"
    return {"doc_kind": kind, "allottee_id": who["id"] if who else None, "label": label(kind, who), "current": current, "versions": versions,
            "outdated": bool(current and generated and current["source_hash"] != fingerprint(src, kind, who)),
            # an uploaded version was finished by hand, so its blanks are not known
            "missing": draft(src, kind, who)[1] if generated else [], "unanswered": unanswered(src.issue, kind)}


def label(kind: str, who: dict | None = None) -> str:
    return KINDS[kind] + (" (specimen, not addressed)" if kind == "pas4" and who is None else "")


def register(conn, row: dict) -> list[dict]:
    src, have = source(conn, row), _versions(conn, row["id"], None)
    return [slot(src, k, None, have.get((k, None), [])) for k in COMPANY_KINDS]


def letters(conn, ctx: UserCtx, row: dict, q: str | None, page: int, size: int) -> dict:
    src = source(conn, row)
    people = [a for a in src.allottees if not q or q.lower() in f"{a['name']} {a['pan'] or ''} {a['email'] or ''}".lower()]
    shown = people[(page - 1) * size: page * size]
    have = _versions(conn, row["id"], [a["id"] for a in shown])
    counts = {k: {"drafted": 0, "draft": 0, "under_review": 0, "approved": 0, "to_check": 0} for k in LETTERS}
    for r in _current_letters(conn, row["id"]):
        c = counts[r["doc_kind"]]
        c["drafted"] += 1
        c[{"Draft": "draft", "Under review": "under_review"}.get(r["status"], "approved")] += 1
        c["to_check"] += r["status"] == "Under review" and ctx.may_confirm(r["requested_by"])      # only an administrator approves their own
    return {"total": len(people), "listed": len(src.allottees), "ids": [a["id"] for a in src.allottees], "counts": counts,
            "rows": [{"allottee_id": a["id"], "name": a["name"], **{k: slot(src, k, a, have.get((k, a["id"]), [])) for k in LETTERS}} for a in shown]}


def _current_letters(conn, placement_id: int, kind: str | None = None) -> list[dict]:
    """The latest version of each letter, for allottees still on the list."""
    return conn.execute(
        """SELECT DISTINCT ON (v.doc_kind, v.allottee_id) v.*, a.name AS allottee_name,
                  (SELECT c.requested_by FROM ops.confirmation c WHERE c.subject_type = 'placement_document' AND c.subject_id = v.id
                   AND c.status = 'pending' AND NOT c.is_archived ORDER BY c.id DESC LIMIT 1) AS requested_by FROM core.placement_document v
           JOIN core.placement_allottee a ON a.id = v.allottee_id AND NOT a.is_archived
           WHERE v.placement_id = %(p)s AND NOT v.is_archived AND (%(k)s::text IS NULL OR v.doc_kind = %(k)s)
           ORDER BY v.doc_kind, v.allottee_id, v.version DESC""", {"p": placement_id, "k": kind}).fetchall()


def load(conn, ctx: UserCtx, document_id: int) -> dict:
    row = conn.execute("SELECT * FROM core.placement_document WHERE id = %s AND NOT is_archived AND company_id = ANY(%s::bigint[])",
                       (document_id, ctx.readable)).fetchone()
    if row is None:
        raise not_found("Document")
    return row


def siblings(conn, doc: dict) -> list[dict]:
    return conn.execute("SELECT id, version, document_id, status FROM core.placement_document WHERE placement_id = %s AND doc_kind = %s "
                        "AND allottee_id IS NOT DISTINCT FROM %s AND NOT is_archived ORDER BY version",
                        (doc["placement_id"], doc["doc_kind"], doc["allottee_id"])).fetchall()


# ---- a new version --------------------------------------------------------------------------------
def build(conn, storage: Path, src: Source, kind: str, who: dict | None, typo, letterhead: dict) -> bytes:
    if kind == "mgt1":
        typo = replace(typo, font_size=min(typo.font_size, 9), line_spacing=1.15)
    doc = html_docx.html_to_docx(_headings(draft(src, kind, who)[0]), typo)
    if kind == "mgt1":                                      # twelve columns: landscape, and a register carries no letterhead
        for s in doc.sections:
            s.orientation, s.page_width, s.page_height = WD_ORIENT.LANDSCAPE, s.page_height, s.page_width
    else:
        render.apply_letterhead(doc, letterhead)
    page = doc.sections[0]
    for table in doc.tables:
        _fit_columns(table._tbl, page.page_width - page.left_margin - page.right_margin)
    return html_docx.to_bytes(doc)


def _fit_columns(tbl, width: int) -> None:
    """Share the width between the columns by what they hold: a serial number needs less room than an address."""
    rows, least, wanted = [tr.tc_lst for tr in tbl.tr_lst], [], []
    for n in range(len(tbl.tblGrid.gridCol_lst)):
        texts = ["".join(t.text or "" for t in r[n].iter(qn("w:t"))) for r in rows if n < len(r)]
        word = max((len(w) + sum(c.isupper() for c in w) / 2 for x in texts for w in re.split(r"[\s/]+", x)), default=1)   # a capital is wider
        least.append(CELL + CHAR * min(word, 24))                                                     # no word is broken
        wanted.append(max(0, CHAR * min(max((len(x) for x in texts), default=1), 45) - CHAR * min(word, 24)) + 1)
    spare = max(0, width - sum(least))
    shares = [low + spare * want / sum(wanted) for low, want in zip(least, wanted)]
    tbl.tblPr.autofit = False
    for n, col in enumerate(tbl.tblGrid.gridCol_lst):
        col.w = share = int(shares[n] * width / sum(shares))
        for r in rows:
            if n < len(r):
                r[n].width = share
                for inner in r[n].tbl_lst:
                    _fit_columns(inner, share - CELL)                                               # less the cell's own margins


def _headings(html: str) -> str:
    """The Word builder writes headings as plain paragraphs: make them bold, with space above. A paragraph of short lines is not
    justified, or Word stretches each line across the page."""
    html = re.sub(r'<p(?: style="(margin-top:\d+px)")?>((?:(?!</p>).)*<br>)', lambda m: f'<p style="{m[1] or "margin-top:0px"};text-align:left">{m[2]}', html, flags=re.S)
    html = re.sub(r'<h[234](?: style="([^"]*)")?>', lambda m: f'<p style="margin-top:12px;{m[1] or "text-align:left"}"><b>', html)
    return re.sub(r"</h[234]>", "</b></p>", html)


def generate(conn, engine, ctx: UserCtx, storage: Path, row: dict, kind: str, allottee_ids: list | None = None) -> list[dict]:
    """A new version of one document of the issue, or of a letter for each allottee given."""
    if kind not in KINDS or (kind == "covering_letter" and not allottee_ids):
        raise bad_request("There is no such document.", {"kind": "Unknown document"})
    if allottee_ids and (kind not in LETTERS or len(allottee_ids) > MAX_AT_ONCE):
        raise bad_request(f"Letters are drafted for up to {MAX_AT_ONCE} allottees at a time.", {"allottee_ids": "Too many"})
    lock(conn, row["id"])
    src = source(conn, row)
    by_id = {a["id"]: a for a in src.allottees}
    if any(i not in by_id for i in allottee_ids or []):
        raise not_found("Allottee")
    typo, head = html_docx.Typography.from_settings(load_settings(conn)), render.letterhead(conn, storage, row["company_id"])
    out = []
    for who in [by_id[i] for i in dict.fromkeys(allottee_ids)] if allottee_ids else [None]:
        last = siblings(conn, {"placement_id": row["id"], "doc_kind": kind, "allottee_id": who["id"] if who else None})
        if last and last[-1]["status"] == "Under review":
            raise conflict(f"{label(kind, who)}{' for ' + who['name'] if who else ''} is with a checker. Wait for their decision first.", "under_review")
        out.append(_record(conn, engine, ctx, storage, row, kind, who, build(conn, storage, src, kind, who, typo, head), "generated",
                           fingerprint(src, kind, who), len(last) and last[-1]["version"]))
    _mark_drafted(conn, row["id"])
    return out


def _mark_drafted(conn, placement_id: int) -> None:
    """The register of required documents: what is now drafted moves on from Pending. Anything set by hand is left alone."""
    for sr_no, kinds in ((6, ["pas4", "pas5"]), (10, ["mgt1"])):
        conn.execute(
            """UPDATE core.placement_required_document r SET status = 'Drafted', document_id = coalesce(r.document_id, v.document_id)
               FROM (SELECT document_id FROM core.placement_document WHERE placement_id = %(p)s AND doc_kind = %(first)s AND NOT is_archived
                     ORDER BY allottee_id NULLS FIRST, version DESC LIMIT 1) v
               WHERE r.placement_id = %(p)s AND r.sr_no = %(n)s AND r.status = 'Pending' AND NOT r.is_archived
                 AND (SELECT count(DISTINCT doc_kind) FROM core.placement_document WHERE placement_id = %(p)s AND doc_kind = ANY(%(k)s) AND NOT is_archived) = %(all)s""",
            {"p": placement_id, "n": sr_no, "first": kinds[0], "k": kinds, "all": len(kinds)})


def lock(conn, placement_id: int) -> None:
    """One at a time per issue, so two people drafting together do not make the same version number."""
    conn.execute("SELECT 1 FROM core.private_placement WHERE id = %s FOR UPDATE", (placement_id,))


def _record(conn, engine, ctx, storage, row, kind, who, data: bytes, origin: str, source_hash: str | None, last: int) -> dict:
    company = conn.execute("SELECT name FROM core.company WHERE id = %s", (row["company_id"],)).fetchone()["name"]
    parts = [company[:40], row["reference"], KINDS[kind].split(" - ")[0] if who else KINDS[kind], who["name"][:30].strip() if who else ""]
    name = render.safe_name(" - ".join(p for p in parts if p)[:110] + f" v{last + 1}.docx")
    file = render.save_company_document(conn, engine, ctx, storage, row["company_id"], name, data, TYPE)
    new = engine.create(conn, "placement_document", ctx, {
        "placement_id": row["id"], "company_id": row["company_id"], "doc_kind": kind, "allottee_id": who["id"] if who else None,
        "version": last + 1, "origin": origin, "document_id": file["id"], "status": "Draft", "source_hash": source_hash, "created_by": ctx.id})
    conn.execute("INSERT INTO core.evidence_link (document_id, entity_type, entity_id, note) VALUES (%s, 'private_placement', %s, %s)",
                 (file["id"], row["id"], f"{KINDS[kind]} v{last + 1}"))
    return {**new, "filename": name}


def upload(conn, engine, ctx, storage: Path, row: dict, doc: dict, data: bytes) -> dict:
    """The document edited in Word and brought back: the next version."""
    lock(conn, row["id"])
    last = siblings(conn, doc)[-1]
    if last["status"] == "Under review":
        raise conflict("This document is with a checker. Wait for their decision before uploading a new version.", "under_review")
    who = conn.execute("SELECT id, name FROM core.placement_allottee WHERE id = %s", (doc["allottee_id"],)).fetchone() if doc["allottee_id"] else None
    return _record(conn, engine, ctx, storage, row, doc["doc_kind"], who, data, "uploaded", None, last["version"])


# ---- maker and checker ----------------------------------------------------------------------------
def send(conn, ctx: UserCtx, row: dict, doc: dict, src: Source | None = None) -> None:
    """Ask a colleague to check the current version. Statements nobody has answered, or details changed since, stop it."""
    if siblings(conn, doc)[-1]["id"] != doc["id"]:
        raise conflict("Only the latest version can be sent for review.", "not_current")
    if doc["status"] != "Draft":
        raise conflict(f"This document is {doc['status'].lower()}, not a draft.", "not_draft")
    left = unanswered(row, doc["doc_kind"])
    if left:
        raise conflict(f"Answer the statements first: {len(left)} left ({'; '.join(left[:3])}{' ...' if len(left) > 3 else ''}).", "statements_open")
    if doc["origin"] == "generated":
        src = src or source(conn, row)
        who = next((a for a in src.allottees if a["id"] == doc["allottee_id"]), None)
        if doc["source_hash"] != fingerprint(src, doc["doc_kind"], who):
            raise conflict("The details have changed since this version was drafted. Generate it again first.", "outdated")
    conn.execute("INSERT INTO ops.confirmation (subject_type, subject_id, requested_by) VALUES (%s, %s, %s)", (SUBJECT, doc["id"], ctx.id))
    conn.execute("UPDATE core.placement_document SET status = 'Under review', review_note = NULL WHERE id = %s", (doc["id"],))


def decide(conn, ctx: UserCtx, doc: dict, choice, note) -> None:
    if choice not in ("approve", "return"):
        raise bad_request("decision must be approve or return", {"decision": "approve or return"})
    note = str(note or "").strip() or None
    if choice == "return" and not note:
        raise bad_request("Say what needs to change.", {"note": "Required when returning"})
    asked = conn.execute("SELECT id, requested_by FROM ops.confirmation WHERE subject_type = %s AND subject_id = %s AND status = 'pending' "
                         "AND NOT is_archived ORDER BY id DESC LIMIT 1", (SUBJECT, doc["id"])).fetchone()
    if doc["status"] != "Under review" or asked is None:
        raise conflict("This document is not waiting for review.", "not_under_review")
    if not ctx.may_confirm(asked["requested_by"]):
        raise forbidden("A document must be checked by someone other than the person who sent it for review.")
    conn.execute("UPDATE ops.confirmation SET status = %s, confirmed_by = %s, confirmed_at = now() WHERE id = %s",
                 ("confirmed" if choice == "approve" else "rejected", ctx.id, asked["id"]))
    conn.execute("UPDATE core.placement_document SET status = %s, review_note = %s WHERE id = %s",
                 ("Approved" if choice == "approve" else "Draft", note, doc["id"]))


def set_signed(conn, doc: dict) -> None:
    if doc["status"] != "Approved":
        raise conflict("Only an approved document can be marked as signed.", "not_approved")
    conn.execute("UPDATE core.placement_document SET status = 'Signed' WHERE id = %s", (doc["id"],))


def for_all_letters(conn, ctx: UserCtx, row: dict, kind: str, action: str) -> dict:
    """Send every draft letter of one kind for review, or approve every one waiting; those that cannot be are named."""
    if kind not in LETTERS or action not in ("send", "approve"):
        raise bad_request("Choose the letters and what to do with them.")
    lock(conn, row["id"])
    done, refused, src = 0, [], source(conn, row)
    for doc in _current_letters(conn, row["id"], kind):
        if doc["status"] != ("Draft" if action == "send" else "Under review"):
            continue
        try:
            send(conn, ctx, row, doc, src) if action == "send" else decide(conn, ctx, doc, "approve", None)
            done += 1
        except ApiError as e:                                # refused before anything was written
            refused.append({"name": doc["allottee_name"], "why": e.message})
    return {"done": done, "refused": refused}


def zip_letters(conn, storage: Path, row: dict, kind: str) -> bytes:
    docs = _current_letters(conn, row["id"], kind) if kind in LETTERS else []
    if not docs:
        raise bad_request("No letter of this kind has been drafted yet.")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for n, d in enumerate(docs, 1):                     # numbered: two allottees can share a name
            file, data = render.document_bytes(conn, storage, d["document_id"])
            z.writestr(f"{n:03d} {file['filename']}", data)
    return out.getvalue()
