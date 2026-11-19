"""OCR for scanned PDFs: page-by-page fallback, limits, loose quote matching. Tesseract itself is faked unless installed."""
import pytest

pymupdf = pytest.importorskip("pymupdf")

from app import ocr  # noqa: E402

LONG = "Minutes of the meeting of the Board held on 12th September 2026. Mr. Rajan Patel was elected chairman."


def pdf(*kinds):
    """A PDF with one page per kind: 'text' has a text layer, 'scan' has none (an image-only page would behave the same)."""
    d = pymupdf.open()
    for k in kinds:
        p = d.new_page()
        if k == "text":
            p.insert_text((72, 100), LONG, fontsize=10)
    return d.tobytes()


@pytest.fixture(autouse=True)
def fake_tesseract(monkeypatch):
    monkeypatch.setattr(ocr, "_cmd", lambda: "fake-tesseract")
    monkeypatch.setattr(ocr, "ocr_png", lambda png: "SCANNED " + LONG)
    ocr._CACHE.clear()
    yield
    ocr._CACHE.clear()


def test_text_pdf_is_not_ocrd():
    t = ocr.pdf_text(pdf("text"))
    assert t.ocr_pages == set() and not t.ocr_wanted and "Rajan Patel" in t.pages[0]


def test_only_pages_without_text_are_ocrd_and_marked():
    t = ocr.pdf_text(pdf("text", "scan", "text"))
    assert t.ocr_pages == {2} and t.ocr_tried
    assert t.pages[1].startswith("SCANNED") and not t.pages[0].startswith("SCANNED")


def test_ocr_off_or_missing_leaves_scans_empty(monkeypatch):
    monkeypatch.setenv("OCR_ENABLED", "false")
    t = ocr.pdf_text(pdf("scan"))
    assert t.ocr_wanted and not t.ocr_tried and t.pages[0].strip() == ""
    assert "scanned" in ocr.scanned_message(t)
    monkeypatch.setenv("OCR_ENABLED", "true")
    monkeypatch.setattr(ocr, "_cmd", lambda: None)
    assert not ocr.status()["available"]


def test_page_limit_is_explained(monkeypatch):
    monkeypatch.setenv("OCR_MAX_PAGES", "2")
    with pytest.raises(ocr.OcrError, match="at most 2"):
        ocr.pdf_text(pdf("scan", "scan", "scan"))


def test_result_is_cached_so_a_reread_does_not_ocr_again(monkeypatch):
    raw = pdf("scan")
    ocr.pdf_text(raw)
    monkeypatch.setattr(ocr, "ocr_png", lambda png: pytest.fail("OCR ran again"))
    assert ocr.pdf_text(raw).ocr_pages == {1}


def test_unreadable_pdf():
    with pytest.raises(ValueError):
        ocr.pdf_text(b"not a pdf")


def test_reader_marks_ocr_pages():
    from app.ai.reader import read_document_from_bytes
    doc = read_document_from_bytes(pdf("text", "scan"), "m.pdf")
    assert doc.ocr_pages == {2} and len(doc.pages) == 2


def test_blank_scan_is_still_refused_with_scanned_message():
    from app.errors import ApiError
    from app.ai.reader import read_document_from_bytes
    ocr_png = ocr.ocr_png
    ocr.ocr_png = lambda png: ""                                       # OCR finds nothing at all
    try:
        with pytest.raises(ApiError) as e:
            read_document_from_bytes(pdf("scan"), "m.pdf")
    finally:
        ocr.ocr_png = ocr_png
    assert e.value.status == 422 and "scanned" in str(e.value).lower()


def test_loose_quote_matching_only_on_ocr_pages():
    from app.ai.suggest import verify_quote
    pages = ["intro", "The meeting commenced at 11.00 a.rn. and concluded at 1.l5 p.m. at Mumbai"]   # OCR slips: rn, l
    quote = "The meeting commenced at 11.00 a.m. and concluded at 1.15 p.m."
    assert verify_quote(quote, 2, pages) is None                        # a text page still needs the exact words
    assert verify_quote(quote, 2, pages, {2}) == 2                      # an OCR page accepts a near match
    assert verify_quote("Something that is not there at all in the page", 2, pages, {2}) is None


def test_real_tesseract_reads_a_scanned_page(monkeypatch):
    import shutil
    if not shutil.which("tesseract"):
        pytest.skip("Tesseract is not installed")
    monkeypatch.undo()                                                  # use the real program
    ocr._CACHE.clear()
    src = pymupdf.open()
    p = src.new_page()
    p.insert_textbox(pymupdf.Rect(40, 40, 555, 300), LONG, fontsize=13)
    scan = pymupdf.open()
    sp = scan.new_page()
    sp.insert_image(sp.rect, pixmap=p.get_pixmap(dpi=200))             # image only: no text layer
    t = ocr.pdf_text(scan.tobytes())
    assert t.ocr_pages == {1} and "Rajan Patel" in t.pages[0] and "12th September 2026" in t.pages[0]


# ---------------------------------------------------------------- Word files: pictures are read only when there is little text

import io  # noqa: E402
import zipfile  # noqa: E402


def png(w=1000, h=300):
    d = pymupdf.open()
    p = d.new_page(width=w, height=h)
    p.insert_textbox(pymupdf.Rect(10, 10, w - 10, h - 10), LONG, fontsize=20)
    return p.get_pixmap(dpi=72).tobytes("png")


def docx_with_image(body_text="", image=None, name="image1.png"):
    image = image if image is not None else png()
    paras = (f"<w:p><w:r><w:t>{body_text}</w:t></w:r></w:p>" if body_text else "") + \
        '<w:p><w:r><w:drawing><a:blip r:embed="rId9"/></w:drawing></w:r></w:p>'
    rel = ('<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" '
           f'Target="media/{name}"/>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", f"<w:document><w:body>{paras}</w:body></w:document>")
        z.writestr("word/_rels/document.xml.rels", f"<Relationships>{rel}</Relationships>")
        z.writestr(f"word/media/{name}", image)
    return buf.getvalue()


def test_docx_with_only_a_picture_is_read_by_ocr_and_marked():
    from app.ai.reader import read_document_from_bytes
    doc = read_document_from_bytes(docx_with_image(), "scan.docx")
    assert doc.ocr_pages == {1} and "SCANNED" in doc.pages[0]


def test_docx_with_enough_typed_text_never_runs_ocr(monkeypatch):
    from app.ai.reader import read_document_from_bytes
    monkeypatch.setattr(ocr, "ocr_png", lambda b: pytest.fail("OCR must not run for a normal typed document"))
    doc = read_document_from_bytes(docx_with_image("x" * 150), "typed.docx")
    assert doc.ocr_pages == set()


def test_docx_small_pictures_and_unreadable_formats_are_ignored():
    assert ocr.docx_image_lines(docx_with_image(image=png(120, 60))) == []                  # a logo / signature
    assert ocr.docx_image_lines(docx_with_image(image=b"junk", name="drawing.emf")) == []   # not decodable
    assert ocr.docx_image_lines(b"not a zip") == []


def test_docx_picture_ocr_can_be_switched_off(monkeypatch):
    monkeypatch.setenv("OCR_DOCX_IMAGES", "off")
    assert ocr.docx_image_lines(docx_with_image()) == []


def test_docx_ocr_failure_does_not_break_reading(monkeypatch):
    from app.ai.reader import read_document_from_bytes

    def boom(b):
        raise ocr.OcrError("tesseract exploded")
    monkeypatch.setattr(ocr, "ocr_png", boom)
    doc = read_document_from_bytes(docx_with_image("Short note"), "n.docx")                # typed text is still returned
    assert "Short note" in doc.pages[0] and doc.ocr_pages == set()
