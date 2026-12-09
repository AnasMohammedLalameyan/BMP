"""Generating, storing and versioning a meeting's documents.

Generate: the meeting's data (context.py) fills the active firm template for the kind (an uploaded Word template,
rendered with docxtpl) or else the built-in default (the client's template filled with docTokens, built as Word by
html_docx.py, identical in wording to the client's output); typography comes from Document settings; the client's
letterhead is added to the Notice, Agenda and Attendance Sheet only. Every file goes to STORAGE_DIR with its sha256,
as a core.document row, and as the next version in core.meeting_document.
"""
from __future__ import annotations

import hashlib
import io
import re
from pathlib import Path

from docx import Document

from ..errors import ApiError, bad_request, not_found
from . import context as ctxmod
from . import docx_merge, html_docx
from .build_templates import EXTRA_BLOCKS, default_path
from .tokens import BLOCK_TOKENS, DESCRIPTIONS, doc_tokens, document_html, plain

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
KINDS = ("notice", "agenda", "attendance", "minutes", "shorter_consent", "ctc",
         "ack_notice", "ack_draft_minutes", "ack_signed_minutes", "pack")
LABELS = {"notice": "Notice & Agenda", "agenda": "Notes to Agenda", "attendance": "Attendance Sheet", "minutes": "Minutes",
          "shorter_consent": "Shorter-Notice Consent", "ctc": "Certified True Copy",
          "ack_notice": "Acknowledgement - Notice & Agenda", "ack_draft_minutes": "Acknowledgement - Draft Minutes",
          "ack_signed_minutes": "Acknowledgement - Signed Minutes", "pack": "Board Meeting pack"}
DOC_TYPE = {"notice": "DRAFT_NOTICE", "agenda": "DRAFT_AGENDA", "attendance": "DRAFT_ATTENDANCE", "minutes": "DRAFT_MINUTES",
            "shorter_consent": "DRAFT_SHORTER_CONSENT", "ctc": "DRAFT_CTC", "ack_notice": "DRAFT_ACK_NOTICE",
            "ack_draft_minutes": "DRAFT_ACK_DRAFT", "ack_signed_minutes": "DRAFT_ACK_SIGNED", "pack": "DRAFT_PACK"}
LETTERHEAD_KINDS = {"notice", "agenda", "attendance"}          # never on Minutes, Consents or CTCs
COMMITTEE_ONLY = {"ack_notice", "ack_draft_minutes", "ack_signed_minutes"}
STATUSES = ("Draft", "Under review", "Approved", "Signed")
_SAFE = re.compile(r"[^A-Za-z0-9._ \-()]")


# ---------------------------------------------------------------- storage
def safe_name(name: str) -> str:
    return (_SAFE.sub("_", name).strip(" .") or "file")[:120]


def resolve(storage: Path, relative: str) -> Path:
    full = (storage / relative).resolve()
    if storage.resolve() not in full.parents:
        raise ApiError(400, "bad_path", "Invalid file location")
    return full


def store_file(storage: Path, prefix: str, name: str, data: bytes) -> tuple[str, str]:
    sha = hashlib.sha256(data).hexdigest()
    relative = f"{prefix}/{sha[:2]}/{sha[:40]}_{safe_name(name)}"
    path = resolve(storage, relative)
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.is_file():
        path.write_bytes(data)
    return relative, sha


def read_file(storage: Path, relative: str, sha: str | None = None) -> bytes:
    path = resolve(storage, relative)
    if not path.is_file():
        raise ApiError(404, "file_missing", "This document's file is not on the server.")
    data = path.read_bytes()
    if sha and hashlib.sha256(data).hexdigest() != sha:
        raise ApiError(409, "integrity", "The stored file no longer matches its recorded fingerprint.")
    return data


def document_type_id(conn, code: str) -> int | None:
    row = conn.execute("SELECT id FROM core.document_type WHERE code = %s", (code,)).fetchone()
    return row["id"] if row else None


def save_company_document(conn, engine, ctx, storage: Path, company_id: int, name: str, data: bytes,
                          type_code: str, mime: str = DOCX_MIME) -> dict:
    relative, sha = store_file(storage, str(company_id), name, data)
    type_id = document_type_id(conn, type_code)
    version = conn.execute("SELECT coalesce(max(version), 0) + 1 AS v FROM core.document WHERE company_id = %s AND filename = %s "
                           "AND document_type_id IS NOT DISTINCT FROM %s", (company_id, name, type_id)).fetchone()["v"]
    return engine.create(conn, "document", ctx, {
        "company_id": company_id, "document_type_id": type_id, "filename": name, "storage_path": relative,
        "mime_type": mime, "sha256": sha, "version": version, "uploaded_by": ctx.id})


def pdf_bytes(storage: Path, settings, doc: dict, data: bytes) -> bytes:
    """The PDF of a stored Word document: made once with LibreOffice and cached beside the .docx."""
    from .pdf import PdfUnavailable, docx_to_pdf
    cache = resolve(storage, doc["storage_path"] + ".pdf")
    if cache.is_file():
        return cache.read_bytes()
    try:
        out = docx_to_pdf(data, command=getattr(settings, "libreoffice_cmd", None), timeout_s=getattr(settings, "pdf_timeout_s", 180))
    except PdfUnavailable as e:
        raise ApiError(503, "pdf_unavailable", str(e))
    cache.write_bytes(out)
    return out


def document_bytes(conn, storage: Path, document_id: int) -> tuple[dict, bytes]:
    doc = conn.execute("SELECT * FROM core.document WHERE id = %s AND NOT is_archived", (document_id,)).fetchone()
    if doc is None or not doc["storage_path"]:
        raise not_found("File")
    return doc, read_file(storage, doc["storage_path"], doc["sha256"])


# ---------------------------------------------------------------- templates
def active_template(conn, kind: str, committee: bool) -> dict | None:
    return conn.execute("SELECT * FROM core.doc_template WHERE doc_kind = %s AND applies_to = %s AND is_active "
                        "AND NOT is_archived ORDER BY version DESC LIMIT 1",
                        (kind, "committee" if committee else "board")).fetchone()


def known_tokens() -> set[str]:
    return set(DESCRIPTIONS) | EXTRA_BLOCKS


def check_template(data: bytes) -> list[str]:
    """The fill-in tags a Word template uses; unknown tags are refused (a typo would silently print nothing)."""
    from docxtpl import DocxTemplate
    try:
        tpl = DocxTemplate(io.BytesIO(data))
        used = set(tpl.get_undeclared_template_variables())
    except Exception as e:                                          # noqa: BLE001 - any parse failure is the file's
        raise bad_request(f"This Word template could not be read: {e}", {"file": "Not a valid template"})
    unknown = sorted(used - known_tokens())
    if unknown:
        raise bad_request("The template uses tags that do not exist: " + ", ".join(unknown),
                          {"file": "Unknown tags: " + ", ".join(unknown)})
    return sorted(used)


def render_template(data: bytes, tokens: dict, typo) -> bytes:
    from docxtpl import DocxTemplate
    tpl = DocxTemplate(io.BytesIO(data))
    values = {}
    for k, v in tokens.items():
        if k in BLOCK_TOKENS | EXTRA_BLOCKS:
            sd = tpl.new_subdoc()
            html_docx.write_html(sd, "<p></p>" if k == "BLANK_LINE" else v, typo)
            values[k] = sd
        else:
            values[k] = plain(v)
    tpl.render(values, autoescape=True)
    buf = io.BytesIO()
    tpl.save(buf)
    return buf.getvalue()


# ---------------------------------------------------------------- letterhead
def letterhead(conn, storage: Path, company_id: int) -> dict:
    row = conn.execute("SELECT * FROM core.company_letterhead WHERE company_id = %s AND NOT is_archived", (company_id,)).fetchone()
    out = {"row": row, "header": None, "footer": None, "docx": None}
    if not row:
        return out
    for key, col in (("header", "header_document_id"), ("footer", "footer_document_id"), ("docx", "docx_document_id")):
        if row[col]:
            try:
                out[key] = document_bytes(conn, storage, row[col])[1]
            except ApiError:
                out[key] = None
    return out


def apply_letterhead(doc, lh: dict) -> bool:
    if lh.get("docx"):
        return docx_merge.copy_header_footer(Document(io.BytesIO(lh["docx"])), doc)
    if lh.get("header") or lh.get("footer"):
        html_docx.add_letterhead_images(doc, lh.get("header"), lh.get("footer"))
        return True
    return False


# ---------------------------------------------------------------- building one document
def build(conn, storage: Path, mc: ctxmod.MeetingContext, kind: str, *, agenda_id=None, director_id=None,
          use_letterhead: bool = True) -> tuple[bytes, dict | None]:
    """The Word file for one document of a meeting, and the firm template used (None = built-in default)."""
    if kind in COMMITTEE_ONLY and not mc.is_committee:
        raise bad_request("Acknowledgements are drafted for committee meetings only.")
    if kind == "pack":
        raise bad_request("Use the pack action for the Board Meeting pack.")
    typo = html_docx.Typography.from_settings(mc.settings)
    d, m = mc.drafter, mc.meeting
    tpl = active_template(conn, kind, mc.is_committee)
    if tpl is not None:
        tokens = doc_tokens(d, m, director_id=director_id)
        tokens["AGENDA_BODY"] = d.generate("agenda", m)
        if kind == "ctc":
            tokens["CTC_BODY"] = d.generate("ctc", m, agenda_id=agenda_id)
            if agenda_id is not None:                      # a template for one resolution: certify only that one
                item = next((a for a in d.ctc_resolution_items(m) if a.get("id") == agenda_id), None)
                tokens["CTC_BLOCKS"] = d.ctc_res_block(m, item) if item else tokens["CTC_BLOCKS"]
        data = render_template(read_file(storage, tpl["storage_path"], tpl["sha256"]), tokens, typo)
        doc = Document(io.BytesIO(data))
    else:
        html = document_html(d, kind, m, agenda_id=agenda_id, director_id=director_id)
        doc = html_docx.html_to_docx(html, typo)
    if use_letterhead and kind in LETTERHEAD_KINDS:
        apply_letterhead(doc, letterhead(conn, storage, mc.company["id"]))
    return html_docx.to_bytes(doc), tpl


def default_template_bytes(kind: str, committee: bool) -> bytes:
    key = f"cmt_{kind}" if committee else kind
    if kind == "ctc" and committee:
        key = "cmt_ctc"
    return default_path(key).read_bytes()


# ---------------------------------------------------------------- the register (core.meeting_document)
def doc_filename(company: dict, meeting: dict, kind: str, version: int, who: str | None = None, ext: str = "docx") -> str:
    parts = [(company.get("name") or "Company")[:40], meeting.get("number") or meeting.get("date") or "", LABELS[kind]]
    if who:
        parts.append(who[:30].rstrip())
    return safe_name(" - ".join(p for p in parts if p)[:110] + f" v{version}.{ext}")    # short: Windows paths stop at 260


def next_version(conn, meeting_id: int, kind: str, directorship_id, agenda_item_id) -> int:
    return conn.execute(
        """SELECT coalesce(max(version), 0) + 1 AS v FROM core.meeting_document
           WHERE meeting_id = %s AND doc_kind = %s AND coalesce(directorship_id, 0) = coalesce(%s::bigint, 0)
             AND coalesce(agenda_item_id, 0) = coalesce(%s::bigint, 0) AND NOT is_archived""",
        (meeting_id, kind, directorship_id, agenda_item_id)).fetchone()["v"]


def record_version(conn, engine, ctx, storage: Path, mc: ctxmod.MeetingContext, kind: str, data: bytes, *,
                   directorship_id=None, agenda_item_id=None, origin="generated", template=None, who=None) -> dict:
    m = mc.meeting
    version = next_version(conn, m["id"], kind, directorship_id, agenda_item_id)
    name = doc_filename(mc.company, m, kind, version, who)
    doc = save_company_document(conn, engine, ctx, storage, mc.company["id"], name, data, DOC_TYPE[kind])
    row = engine.create(conn, "meeting_document", ctx, {
        "meeting_id": m["id"], "company_id": mc.company["id"], "doc_kind": kind, "directorship_id": directorship_id,
        "agenda_item_id": agenda_item_id, "version": version, "origin": origin, "document_id": doc["id"],
        "status": "Draft", "template_id": template["id"] if template else None, "created_by": ctx.id})
    conn.execute("INSERT INTO core.evidence_link (document_id, entity_type, entity_id, note) VALUES (%s, 'meeting', %s, %s)",
                 (doc["id"], m["id"], f"{LABELS[kind]} v{version}"))
    return dict(row)


def slots(mc: ctxmod.MeetingContext) -> list[dict]:
    """The documents a meeting has, in the order the Documents panel lists them."""
    d, m = mc.drafter, mc.meeting
    out = [{"doc_kind": "notice"}, {"doc_kind": "agenda"}, {"doc_kind": "attendance"}, {"doc_kind": "minutes"}]
    if m.get("shorterNotice"):
        for p in d.consent_signers(m):
            out.append({"doc_kind": "shorter_consent", "directorship_id": p["id"], "who": d_person(p)})
    for a in d.ctc_resolution_items(m):
        out.append({"doc_kind": "ctc", "agenda_item_id": a["id"], "who": a.get("title")})
    if mc.is_committee:
        out += [{"doc_kind": "ack_notice"}, {"doc_kind": "ack_draft_minutes"}, {"doc_kind": "ack_signed_minutes"}]
    for s in out:
        s.setdefault("directorship_id", None)
        s.setdefault("agenda_item_id", None)
        s.setdefault("who", None)
        s["label"] = LABELS[s["doc_kind"]]
    return out


def d_person(p: dict) -> str:
    from .fmt import person_name
    return person_name(p.get("name")) or "—"


REGISTER_SQL = """
SELECT md.*, doc.filename, doc.sha256, u.name AS created_by_name,
       (SELECT c.status FROM ops.confirmation c WHERE c.subject_type = 'meeting_document' AND c.subject_id = md.id
          AND NOT c.is_archived ORDER BY c.id DESC LIMIT 1) AS review_state
FROM core.meeting_document md
JOIN core.document doc ON doc.id = md.document_id
LEFT JOIN core.app_user u ON u.id = md.created_by
WHERE md.meeting_id = %s AND NOT md.is_archived
ORDER BY md.doc_kind, md.directorship_id NULLS FIRST, md.agenda_item_id NULLS FIRST, md.version"""


def register(conn, mc: ctxmod.MeetingContext) -> list[dict]:
    rows = conn.execute(REGISTER_SQL, (mc.meeting["id"],)).fetchall()
    out = []
    for s in slots(mc):
        versions = [dict(r) for r in rows if r["doc_kind"] == s["doc_kind"] and r["directorship_id"] == s["directorship_id"]
                    and r["agenda_item_id"] == s["agenda_item_id"]]
        cur = versions[-1] if versions else None
        out.append({**s, "current": cur, "versions": [{k: v.get(k) for k in ("id", "version", "origin", "status", "created_at",
                                                                             "created_by_name", "filename")} for v in versions]})
    from .dispatch import dispatches
    sent = dispatches(conn, mc.meeting["id"])
    for s_ in out:
        if s_["doc_kind"] == "notice":
            s_["dispatch"] = sent[0] if sent else None
    packs = [dict(r) for r in rows if r["doc_kind"] == "pack"]
    return out + ([{"doc_kind": "pack", "label": LABELS["pack"], "directorship_id": None, "agenda_item_id": None, "who": None,
                    "current": packs[-1], "versions": [{k: v.get(k) for k in ("id", "version", "origin", "status", "created_at",
                                                                             "created_by_name", "filename")} for v in packs]}]
                  if packs else [])


def find_slot(mc: ctxmod.MeetingContext, kind: str, directorship_id=None, agenda_item_id=None) -> dict:
    if kind not in KINDS or kind == "pack":
        raise ApiError(404, "not_found", "Unknown document kind")
    for s in slots(mc):
        if s["doc_kind"] == kind and s["directorship_id"] == directorship_id and s["agenda_item_id"] == agenda_item_id:
            return s
    if kind == "shorter_consent" and directorship_id is None:
        raise bad_request("Choose the director whose consent to draft (the meeting must be marked as at shorter notice).")
    if kind == "ctc" and agenda_item_id is None:
        raise bad_request("Choose the resolution to certify.")
    if kind in COMMITTEE_ONLY:
        raise bad_request("Acknowledgements are drafted for committee meetings only.")
    raise bad_request("That document does not apply to this meeting.")


def generate(conn, engine, ctx, storage: Path, mc: ctxmod.MeetingContext, kind: str, *, directorship_id=None,
             agenda_item_id=None) -> dict:
    slot = find_slot(mc, kind, directorship_id, agenda_item_id)
    data, tpl = build(conn, storage, mc, kind, agenda_id=agenda_item_id, director_id=directorship_id)
    return record_version(conn, engine, ctx, storage, mc, kind, data, directorship_id=directorship_id,
                          agenda_item_id=agenda_item_id, template=tpl, who=slot.get("who"))


def current_bytes(conn, storage: Path, mc: ctxmod.MeetingContext, slot: dict) -> bytes:
    row = conn.execute(
        """SELECT md.document_id FROM core.meeting_document md WHERE md.meeting_id = %s AND md.doc_kind = %s
             AND coalesce(md.directorship_id, 0) = coalesce(%s::bigint, 0) AND coalesce(md.agenda_item_id, 0) = coalesce(%s::bigint, 0)
             AND NOT md.is_archived ORDER BY md.version DESC LIMIT 1""",
        (mc.meeting["id"], slot["doc_kind"], slot["directorship_id"], slot["agenda_item_id"])).fetchone()
    if row:
        return document_bytes(conn, storage, row["document_id"])[1]
    return build(conn, storage, mc, slot["doc_kind"], agenda_id=slot["agenda_item_id"], director_id=slot["directorship_id"])[0]


PACK_ORDER = ("notice", "attendance", "shorter_consent", "minutes", "ack_notice", "ack_draft_minutes", "ack_signed_minutes")


def build_pack(conn, storage: Path, mc: ctxmod.MeetingContext) -> bytes:
    """All of a meeting's documents in one Word file (generateBMPack): the latest version of each, or a fresh draft
    when one has not been generated yet. Each part keeps its own letterhead (or none) as its own section."""
    parts = []
    all_slots = slots(mc)
    for kind in PACK_ORDER:
        for s in [x for x in all_slots if x["doc_kind"] == kind]:
            parts.append(current_bytes(conn, storage, mc, s))
    return docx_merge.merge(parts)


def text_of(data: bytes, filename: str = "document.docx") -> tuple[str, bool]:
    """(text, read by OCR?) of an uploaded Word / PDF / scan / text file, through the application's shared reader."""
    from ..ai.reader import read_document_from_bytes
    doc = read_document_from_bytes(data, filename)
    return "\n".join(doc.pages), bool(doc.ocr_pages)


def preview_html(data: bytes) -> str:
    import mammoth
    result = mammoth.convert_to_html(io.BytesIO(data), ignore_empty_paragraphs=False)
    html = result.value or ""
    html = re.sub(r"<(script|style|iframe|object)[\s\S]*?</\1>", "", html, flags=re.I)
    return re.sub(r"\son\w+\s*=\s*(\"[^\"]*\"|'[^']*')", "", html)
