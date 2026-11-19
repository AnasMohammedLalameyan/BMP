"""Text, CSV, Excel and picture files can be read by every AI feature. A fake Tesseract is used: nothing is installed."""
import io
import zipfile

import pytest

pymupdf = pytest.importorskip("pymupdf")
openpyxl = pytest.importorskip("openpyxl")

from app import doc_formats, minutes_extract, ocr  # noqa: E402
from app.ai.reader import read_document_from_bytes  # noqa: E402
from app.errors import ApiError  # noqa: E402

MINUTES = "Minutes of the Board meeting held on 12th September 2026. Mr. Rajan Patel was elected chairman."


@pytest.fixture(autouse=True)
def fake_tesseract(monkeypatch):
    monkeypatch.setattr(ocr, "_cmd", lambda: "fake-tesseract")
    monkeypatch.setattr(ocr, "ocr_png", lambda png: MINUTES)
    doc_formats._cache.clear()


def png(w=1200, h=400):
    return pymupdf.open().new_page(width=w, height=h).get_pixmap(dpi=72).tobytes("png")


def xlsx(*sheets, hidden=()):
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for title, rows in sheets:
        ws = wb.create_sheet(title)
        for r in rows:
            ws.append(r)
        if title in hidden:
            ws.sheet_state = "hidden"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_the_upload_types_cover_what_was_asked():
    for ext in (".txt", ".csv", ".xlsx", ".jpg", ".jpeg", ".png", ".docx", ".pdf"):
        assert ext in doc_formats.UPLOAD_TYPES
    assert ".xls" not in doc_formats.UPLOAD_TYPES and ".zip" not in doc_formats.UPLOAD_TYPES


def test_text_file_including_non_utf8():
    assert doc_formats.read_other("Board meeting — held".encode("utf-8"), "a.txt").pages == ["Board meeting — held"]
    assert "café" in doc_formats.read_other("café".encode("cp1252"), "old.txt").pages[0]      # Windows-1252, not garbage


def test_csv_with_semicolons_and_quoted_newlines():
    r = doc_formats.read_other(b'Name;DIN\nRajan Patel;00012345\n"Nalini\nSharma";00067890\n', "d.csv")
    assert r.pages == ["Name | DIN\nRajan Patel | 00012345\nNalini Sharma | 00067890"] and r.ocr_pages == set()


def test_excel_values_dates_hidden_sheets_and_header_repeated_on_each_page():
    import datetime
    raw = xlsx(("Directors", [["Name", "DIN", "Appointed"], ["Rajan Patel", 12345.0, datetime.date(2020, 4, 1)], [None, None, None]]),
               ("Secret", [["do not read"]]), ("Big", [["id"]] + [[i] for i in range(130)]), hidden=("Secret",))
    pages = doc_formats.read_other(raw, "d.xlsx").pages
    assert pages[0] == "Sheet: Directors\nName | DIN | Appointed\nRajan Patel | 12345 | 2020-04-01"
    assert not any("do not read" in p for p in pages)
    big = [p for p in pages if p.startswith("Sheet: Big")]
    assert len(big) == 3 and all(p.splitlines()[1] == "id" for p in big)


def test_excel_and_csv_are_cut_at_the_row_limit(monkeypatch):
    monkeypatch.setattr(doc_formats, "MAX_ROWS", 50)
    pages = doc_formats.read_other(xlsx(("S", [["h"]] + [[i] for i in range(200)])), "s.xlsx").pages
    assert "the rest was not read" in pages[-1]
    csv_pages = doc_formats.read_other(("h\n" + "\n".join(str(i) for i in range(200))).encode(), "s.csv").pages
    assert "the rest was not read" in csv_pages[-1]


def test_a_damaged_spreadsheet_gives_a_clear_error():
    with pytest.raises(ApiError) as e:
        doc_formats.read_other(b"not really an excel file", "x.xlsx")
    assert e.value.status == 400


@pytest.mark.parametrize("name", ["scan.jpg", "scan.JPEG", "scan.png", "scan.gif"])
def test_pictures_are_read_by_ocr_and_marked(name):
    r = doc_formats.read_other(png(), name)
    assert r.pages == [MINUTES] and r.ocr_pages == {1}


def test_picture_errors_are_clear(monkeypatch):
    with pytest.raises(ApiError) as e:
        doc_formats.read_other(b"not a picture", "x.png")
    assert e.value.status == 400
    monkeypatch.setattr(ocr, "ocr_png", lambda b: "  ")
    with pytest.raises(ApiError) as e:
        doc_formats.read_other(png(), "blank.png")
    assert e.value.status == 422 and "No text" in str(e.value)
    monkeypatch.setattr(ocr, "_cmd", lambda: None)
    with pytest.raises(ApiError) as e:
        doc_formats.read_other(png(), "no_ocr.png")
    assert e.value.status == 422 and "Tesseract" in str(e.value)


def test_a_picture_is_read_once_not_on_every_index_rebuild(monkeypatch):
    raw = png()
    doc_formats.read_other(raw, "a.png")
    monkeypatch.setattr(ocr, "ocr_png", lambda b: pytest.fail("OCR ran again"))
    assert doc_formats.read_other(raw, "a.png").pages == [MINUTES]


def test_other_types_are_not_handled_here():
    assert doc_formats.read_other(b"x", "a.zip") is None and doc_formats.read_other(b"x", "a.xls") is None


def test_the_ai_reader_accepts_every_type_and_flags_pictures():
    assert read_document_from_bytes(b"hello minutes", "m.txt").pages == ["hello minutes"]
    assert "Rajan" in read_document_from_bytes(b"Name\nRajan\n", "m.csv").pages[0]
    assert read_document_from_bytes(xlsx(("S", [["a"], ["b"]])), "m.xlsx").ocr_pages == set()
    pic = read_document_from_bytes(png(), "m.jpg")
    assert pic.ocr_pages == {1} and pic.pages == [MINUTES]
    with pytest.raises(ApiError) as e:
        read_document_from_bytes(b"x", "m.zip")
    assert e.value.status == 400 and "Excel" in str(e.value)


def test_the_rule_based_minutes_parser_accepts_them_too():
    assert minutes_extract.extract_lines("m.txt", b"Line one\n\nLine two") == ["Line one", "Line two"]
    assert minutes_extract.extract_lines("m.csv", b"a,b\n1,2\n") == ["a | b", "1 | 2"]
    assert minutes_extract.extract_lines("m.png", png()) == [MINUTES]
    with pytest.raises(ValueError):
        minutes_extract.extract_lines("m.zip", b"x")
