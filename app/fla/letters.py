"""The letters RBI's FLAIR portal asks for: the authority letter and the verification letter in RBI's own Word format, and a request to change
registered details.

RBI's two files (app/fla/letters) are filled in where they have blanks; their wording is not touched. What is not known stays blank and is listed.
Unlike the client's dashboard, which retypes the letters as editable text, further changes are made in the Word file."""
from __future__ import annotations

import io
import re
from datetime import date
from html import escape
from pathlib import Path

from docx import Document
from docx.shared import Pt

from ..drafting import html_docx, render
from ..errors import bad_request
from . import form

FOLDER = Path(__file__).parent / "letters"
KINDS = {"authority": "Authority Letter", "verification": "Verification Letter", "change": "Change Request Letter"}
FIELDS = {"address": "Registered office address", "office": "Corporate office address", "name": "Name of the authorised person", "designation": "Designation of the authorised person",
          "pan": "PAN of the authorised person", "signer": "Name of the person who signs the authority letter", "signer_designation": "Designation of the person who signs", "date": "Date of the letters"}
MAX_CHANGES = 20


def read(given: dict, old: dict) -> dict:
    """The saved details with what is given put in. {field: text or null, changes: [{field, from, to}]}"""
    out, errors = dict(old), {}
    for k, v in given.items():
        if k == "changes":
            continue
        if k not in FIELDS:
            errors[k] = "Cannot be changed here"
        elif v is not None and not isinstance(v, str):
            errors[k] = "Enter text"
        else:
            s = " ".join((v or "").split())
            if len(s) > 500:
                errors[k] = "This is too long"
            elif k == "pan" and s and not re.fullmatch(r"[A-Z]{5}\d{4}[A-Z]", s := s.upper()):
                errors[k] = "A PAN looks like AAAAA0000A"
            elif k == "date" and s:
                try:
                    date.fromisoformat(s)
                except ValueError:
                    errors[k] = "Enter a valid date"
            out[k] = s
    if "changes" in given:
        rows = given["changes"]
        if not isinstance(rows, list) or len(rows) > MAX_CHANGES or any(not isinstance(r, dict) or set(r) - {"field", "from", "to"} or any(v is not None and not isinstance(v, str) for v in r.values()) for r in rows):
            errors["changes"] = "Not valid"
        else:
            rows = [{k: " ".join((r.get(k) or "").split())[:300] for k in ("field", "from", "to")} for r in rows]
            rows = [r for r in rows if any(r.values())]
            if any(not r["field"] or not r["to"] for r in rows):
                errors["changes"] = "Each change needs the detail and its new value"
            out["changes"] = rows
    if errors:
        raise bad_request("Please correct the highlighted fields.", errors)
    return {k: v for k, v in out.items() if v}


def details(row: dict, company: dict, today: date) -> dict:
    """What goes in the letters: as saved, otherwise from Section 1, the company's record and today's date."""
    s1, own = row["particulars"], row["letters"]
    get = lambda k, other=None: own.get(k) or other or ""                                                # noqa: E731
    address = " ".join(get("address", company["registered_address"]).split())
    return {"company": s1.get("name") or company["name"], "cin": s1.get("cin") or company["cin"] or "", "company_pan": s1.get("pan") or company["pan"] or "", "address": address, "office": get("office", address),
            "name": get("name", s1.get("contact")), "designation": get("designation", s1.get("designation")), "pan": get("pan"), "signer": get("signer"), "signer_designation": get("signer_designation"),
            "date": date.fromisoformat(own["date"]) if own.get("date") else today, "changes": own.get("changes") or []}


def missing(kind: str, d: dict) -> list[str]:
    needs = {"authority": ("company", "cin", "company_pan", "address", "name", "designation", "pan", "signer", "signer_designation"), "verification": ("company", "cin", "office", "name", "designation", "pan", "signer", "signer_designation"),
             "change": ("company", "cin", "name", "designation", "changes")}[kind]
    names = {**FIELDS, "company": "Name of the company", "cin": "CIN / LLPIN", "company_pan": "PAN of the company", "office": "Office address", "changes": "The details to change"}
    return [names[k] for k in needs if not d[k]]


# ---- filling RBI's files --------------------------------------------------------------------------------------------
def _put(doc, starts: str, blank: str, value: str) -> None:
    """Replace the blank in the paragraph that starts with these words. The text of a paragraph is split over many runs, so the value goes into the run where the blank starts."""
    p = next(p for p in doc.paragraphs if p.text.strip().startswith(starts))
    m = re.search(blank, p.text)
    if m is None:
        raise ValueError(f"{starts}: no blank")
    if not value:
        return
    at = 0
    for r in p.runs:
        text = r.text
        a, b = max(m.start() - at, 0), min(m.end() - at, len(text))
        if a < b or (m.start() == m.end() == at + len(text)):
            r.text = text[:a] + (value if at <= m.start() else "") + text[b:]
            if m.start() == m.end():
                return
        at += len(text)


def _drop(doc, *starts: str) -> None:
    for s in starts:
        p = next(p for p in doc.paragraphs if p.text.strip().startswith(s))
        p._p.getparent().remove(p._p)


def _both(name: str, designation: str) -> str:
    return ", ".join(x for x in (name, designation) if x)


def _authority(doc, d: dict) -> None:
    _drop(doc, "Format of", "On Entity", "____")
    _put(doc, "The Director", r"dd\s*/\s*mm\s*/\s*yyyy", f"{d['date']:%d / %m / %Y}")
    _put(doc, "Name and Designation", "_+", _both(d["name"], d["designation"]))
    _put(doc, "Permanent Account Number", "_+", d["pan"])
    _put(doc, "to register as", "_+", d["company"])
    _put(doc, "CIN/ LLPIN/", "_+", d["cin"])
    _put(doc, "Registered office at", "_+", d["address"])
    _put(doc, "and having PAN", "_+", d["company_pan"])
    if d["signer"] or d["signer_designation"]:
        _put(doc, "Name:   ", r"(?<=Name: ).*$", f"{d['signer'] or '_' * 16}     Designation: {d['signer_designation'] or '_' * 16}     Date: {d['date']:%d / %m / %Y}")


def _verification(doc, d: dict, letterhead: bool) -> None:
    _drop(doc, "Format of")
    if letterhead:
        _drop(doc, "“Name of Company”", "Corporate Office", "____")
    else:
        _put(doc, "“Name of Company”", r"“.*”", d["company"])
        _put(doc, "____", "_+", "_" * 58)
    _put(doc, "The Director", r"dd\s*/\s*mm\s*/\s*yyyy", f"{d['date']:%d / %m / %Y}")
    _put(doc, "Name and Designation:", "_+", _both(d["name"], d["designation"]))
    _put(doc, "to register as", "_+", d["company"])
    _put(doc, "Name and Designation of Signatory", "_+", _both(d["signer"], d["signer_designation"]))
    _put(doc, "Entity’s Corporate Office Address:", "$", f" {d['office']}" if d["office"] else "")
    for box, value in zip(doc.tables, (d["pan"], d["cin"])):                                              # the two boxes: PAN of the person, CIN of the company
        box.cell(0, 0).paragraphs[0].add_run(value).font.size = Pt(9)                         # a CIN has 21 characters and has to stay on one line


def _change(d: dict) -> bytes:
    e, p = escape, lambda s="", style="text-align:left": f'<p style="{style}">{s}</p>'                     # noqa: E731
    lines = [p(f"Date: {d['date']:%d / %m / %Y}"), p(), *[p(x) for x in ("The Director", "International Investment Position Division (IIPD)", "Department of Statistics and Information Management (DSIM)", "Reserve Bank of India", "Bandra Kurla Complex, Bandra (E), Mumbai")],
             p(), p("Dear Sir / Madam"), p(), p("<b>Sub: Request for change in registered details on the RBI FLAIR portal</b>"), p(),
             p(f"We, {e(d['company'])} (CIN/ LLPIN/ Others-UIN: {e(d['cin'])}), request you to update the following detail(s) registered on the RBI FLAIR portal for our company:"), p(),
             *[p(f"{n}. {e(c['field'])}: " + (f"from “{e(c['from'])}” " if c["from"] else "") + f"to “{e(c['to'])}”") for n, c in enumerate(d["changes"], 1)], p(),
             p("Kindly effect the above change(s) at the earliest and confirm."), p(), p("Yours faithfully"), p(f"For {e(d['company'])}"), p(), p(), p("_____________________________"), p(e(d["name"])), p(e(d["designation"]))]
    return html_docx.html_to_docx("".join(lines), html_docx.Typography(font="Arial", font_size=12, line_spacing=1.15, margin_mm=25))


def write(kind: str, d: dict, letterhead: dict) -> bytes:
    """One letter as a Word file. The company's letterhead is put on when it is stored here."""
    if kind == "change":
        if not d["changes"]:
            raise bad_request("Enter the details to change first.", {"changes": "Required"})
        doc = _change(d)
        render.apply_letterhead(doc, letterhead)
    else:
        doc = Document(FOLDER / f"{kind}.docx")
        on = render.apply_letterhead(doc, letterhead)
        _authority(doc, d) if kind == "authority" else _verification(doc, d, on)
    doc.core_properties.author = doc.core_properties.last_modified_by = ""
    out = io.BytesIO()
    doc.save(out)
    return out.getvalue()


def blank(kind: str) -> bytes:
    """RBI's own format, not filled in."""
    return (FOLDER / f"{kind}.docx").read_bytes()


def view(row: dict, company: dict, today: date) -> dict:
    d = details(row, company, today)
    return {"saved": row["letters"], "used": {**{k: d[k] for k in FIELDS}, "date": f"{d['date']:%Y-%m-%d}"}, "fields": FIELDS,
            "letters": [{"kind": k, "title": t, "missing": missing(k, d), "blank": k != "change"} for k, t in KINDS.items()], "year": form.year_text(row["year_end"])}
