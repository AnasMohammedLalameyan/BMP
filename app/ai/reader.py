"""Text of a stored or just-uploaded document, page by page. PDFs via PyMuPDF (pypdf as fallback), Word files via the
standard library. A PDF page with no text layer is read by OCR (Tesseract, run locally: see app/ocr.py); if that is not
possible the page is reported as a scan, never guessed at."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from .. import doc_formats, ocr
from ..errors import ApiError
from ..minutes_extract import _docx_lines_ocr

SCANNED = "This document looks scanned and cannot be read yet. Please use a text-based PDF or a Word copy."


@dataclass
class Document:
    pages: list[str]
    ocr_pages: set[int] = field(default_factory=set)      # 1-based pages that were read by OCR (less exact than text)


def read_document(path: Path, filename: str) -> Document:
    return read_document_from_bytes(path.read_bytes(), filename)


def read_document_from_bytes(raw: bytes, filename: str) -> Document:
    """Same as read_document for a file that was just uploaded and is not stored anywhere."""
    name = (filename or "").lower()
    if name.endswith(".docx"):
        try:
            lines, used_ocr = _docx_lines_ocr(raw)             # pictures are read by OCR only if the file has very little text
            return Document(["\n".join(lines)], {1} if used_ocr else set())
        except ValueError as e:
            raise ApiError(400, "unsupported", str(e))
    if name.endswith(".pdf"):
        return _pdf_document(raw)
    other = doc_formats.read_other(raw, filename)               # text, CSV, Excel, pictures (OCR)
    if other is not None:
        return Document(other.pages, other.ocr_pages)
    raise ApiError(400, "unsupported", "Only Word (.docx), PDF, text, CSV, Excel (.xlsx) and picture (JPG, PNG, GIF, TIFF) "
                   "files can be read.")


def read_pages(path: Path, filename: str) -> list[str]:
    return read_document(path, filename).pages


def read_pages_from_bytes(raw: bytes, filename: str) -> list[str]:
    return read_document_from_bytes(raw, filename).pages


def _pdf_document(raw: bytes) -> Document:
    try:
        t = ocr.pdf_text(raw)
    except ocr.OcrError as e:
        raise ApiError(422, "scanned_document", str(e))
    except ImportError:                                                  # neither PyMuPDF nor its old name: no OCR either
        t = _pypdf_text(raw)
    except ValueError as e:
        raise ApiError(400, "unsupported", str(e))
    if not any(p.strip() for p in t.pages) or sum(len(p) for p in t.pages) < 40 * max(len(t.pages), 1):
        raise ApiError(422, "scanned_document", ocr.scanned_message(t))
    return Document(t.pages, t.ocr_pages)


def _pypdf_text(raw: bytes) -> "ocr.PdfText":
    import io
    try:
        from pypdf import PdfReader
        return ocr.PdfText([(p.extract_text() or "") for p in PdfReader(io.BytesIO(raw)).pages])
    except Exception:
        raise ApiError(400, "unsupported", "This PDF could not be read. Please upload a text-based PDF or a Word copy.")
