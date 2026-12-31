"""Filling the firm's certificate and reading the promoter-group matrix. No database."""
import io
import json
import zipfile
from pathlib import Path

import pytest
from docx import Document

import ipo_papers as papers
from app.errors import ApiError
from app.ipo import capital as c, certificate as f

CLIENT = json.loads((Path(__file__).parent / "fixtures" / "client_capital.json").read_text(encoding="utf-8"))
P = {"asha rao": {"role": "promoter"}, "vikram rao": {"role": "promoter"}}


def annexures(holders=P, sheets=None):
    got = c.read("a.xlsx", papers.book(**(sheets or {"Allotments": papers.ALLOTMENTS, "Transfers": papers.TRANSFERS})))
    return c.Capital([{**e, "uid": e["id"]} for e in got["events"]], holders).annexures()


def test_only_the_placeholders_change():
    raw = papers.certificate()
    out, report, left = f.fill(raw, annexures())
    assert {r["key"]: r["filled"] for r in report} == {"B": True, "B_pref": False, "C": True, "C_pref": False, "D": True}
    assert "no such shares" in next(r["why"] for r in report if r["key"] == "B_pref") and "heading was not found" in next(r["why"] for r in report if r["key"] == "C_pref")
    with zipfile.ZipFile(io.BytesIO(raw)) as a, zipfile.ZipFile(io.BytesIO(out)) as b:
        assert a.namelist() == b.namelist() and all(a.read(n) == b.read(n) for n in a.namelist() if n != f.PART)
    was, now = Document(io.BytesIO(raw)), Document(io.BytesIO(out))
    assert len(now.tables) == 3 and [t.rows[0].cells[0].text for t in now.tables] == ["Date of allotment/ buy back of equity shares", "Date of allotment/ transfer", "Sr. No."]
    # the sentence with a [●] in it, and everything else the firm wrote, is as it was
    keep = [p.text for p in was.paragraphs if p.text and p.text != "[●]"]
    assert [p.text for p in now.paragraphs if p.text and p.text != "[●]"] == keep
    b = now.tables[0]
    assert b.rows[1].cells[6].tables[0].rows[1].cells[0].text == "Asha Rao" and b.rows[-1].cells[7].text == "25,000"
    text = "".join(t.text or "" for t in now.element.body.iter(f.q("t")))
    assert left == text.count("●") and left > 3
    wide = [sum(int(g.get(f.q("w"))) for g in t._tbl.tblGrid) for t in now.tables]
    s = now.sections[-1]
    assert set(wide) == {int((s.page_width - s.left_margin - s.right_margin) / 635)}


def test_a_section_break_in_the_placeholder_is_kept():
    d = Document()
    d.add_paragraph("Build-up of equity share capital")
    d.add_paragraph("[●]")
    d.add_section()                                                             # python-docx puts the break in a paragraph of its own
    d.add_paragraph("After")
    body = d.element.body
    holder = next(p for p in body.findall(f.q("p")) if p.find(f"{f.q('pPr')}/{f.q('sectPr')}") is not None)
    d.paragraphs[1]._p.get_or_add_pPr().append(holder.find(f"{f.q('pPr')}/{f.q('sectPr')}"))
    body.remove(holder)
    raw = io.BytesIO()
    d.save(raw)
    assert len(Document(io.BytesIO(raw.getvalue())).sections) == 2
    filled, _, _ = f.fill(raw.getvalue(), annexures())
    now = Document(io.BytesIO(filled))
    assert len(now.sections) == 2 and len(now.tables) == 1


def test_annexures_without_rows_leave_the_placeholder():
    _, report, _ = f.fill(papers.certificate(), annexures({}, {"A": papers.ALLOTMENTS}))
    assert {r["key"] for r in report if r["filled"]} == {"B"}
    assert "marked as promoter" in next(r["why"] for r in report if r["key"] == "C") and "no transfers" in next(r["why"] for r in report if r["key"] == "D")


def test_a_paragraph_with_other_words_is_never_replaced():
    d = Document()
    d.add_paragraph("Build-up of equity share capital")
    d.add_paragraph("The authorised capital of the Company as on the date of this certificate is ₹ [●] as verified by us.")
    out = io.BytesIO()
    d.save(out)
    _, report, _ = f.fill(out.getvalue(), annexures())
    assert not any(r["filled"] for r in report) and "line of its own" in report[0]["why"]


def test_files_that_are_not_word():
    for bad in (b"x", papers.book(A=[["x"]])):
        with pytest.raises(ApiError):
            f.fill(bad, annexures())
        with pytest.raises(ApiError):
            f.read_matrix(bad)
    with pytest.raises(ApiError):
        f.read_matrix(papers.certificate())


def test_the_matrix():
    assert {k: f._names(k) for k in CLIENT["matrix"]} == CLIENT["matrix"]
    assert f.read_matrix(papers.matrix()) == {"promoter": ["Asha Rao"], "promoter_group": ["Vikram Rao", "Meera Iyer", "Example Holdings Private Limited"]}
