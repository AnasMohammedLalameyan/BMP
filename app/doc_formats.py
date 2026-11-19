"""Readers for the file types that are not Word or PDF: text, CSV, Excel (.xlsx) and pictures (JPG, PNG, GIF, TIFF).
Every reader returns text pages for the AI and the minutes reader; a picture is read by OCR (Tesseract, run locally) and
its pages are flagged so the review shows they were read from an image. Used by the AI reader (ai/reader.py) and by the
rule-based minutes parser (minutes_extract.py), so every feature accepts the same types."""
from __future__ import annotations

import csv
import hashlib
import io
import threading
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import date, datetime

from . import ocr
from .errors import ApiError

TEXT_TYPES = (".txt", ".md")
IMAGE_TYPES = (".jpg", ".jpeg", ".png", ".gif", ".tif", ".tiff")
UPLOAD_TYPES = (".docx", ".pdf", ".txt", ".csv", ".xlsx") + IMAGE_TYPES      # what "upload minutes" and the AI accept
ACCEPT_ATTR = ",".join(UPLOAD_TYPES)
UPLOAD_HINT = "a Word (.docx), PDF, text (.txt), CSV, Excel (.xlsx) or picture (JPG, PNG, GIF, TIFF) file"

MAX_ROWS = 2000                 # rows read from a spreadsheet or CSV (more would only slow the search index down)
MAX_COLS = 40
ROWS_PER_PAGE = 60              # a table is cut into pages of this many rows; the header row is repeated on each page
MIN_IMAGE_SIDE, MAX_IMAGE_SIDE = 1500, 5000     # pictures are scaled into this range (pixels) before OCR
MIN_IMAGE_CHARS = 8             # less text than this from a picture = nothing could be read


@dataclass
class Pages:
    pages: list[str]
    ocr_pages: set[int] = field(default_factory=set)


def read_other(raw: bytes, filename: str) -> Pages | None:
    """Pages for a text, CSV, Excel or picture file; None if the file is not one of those types."""
    name = (filename or "").lower()
    if name.endswith(TEXT_TYPES):
        return Pages([_decode(raw)])
    if name.endswith(".csv"):
        return Pages(_table_pages("", _csv_rows(raw)))
    if name.endswith(".xlsx"):
        return Pages(_xlsx_pages(raw))
    if name.endswith(IMAGE_TYPES):
        return _image_pages(raw, name)
    return None


# ---------------------------------------------------------------- text and tables

def _decode(raw: bytes) -> str:
    """UTF-16 only when the file says so (a byte-order mark); otherwise UTF-8, and Windows-1252 for older Windows files."""
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return raw.decode("utf-16", errors="replace")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeError:
        return raw.decode("cp1252", errors="replace")


def _csv_rows(raw: bytes) -> list[list[str]]:
    text = _decode(raw)
    try:
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = []
    try:
        for row in csv.reader(io.StringIO(text), dialect):
            cells = [c.strip().replace("\n", " ") for c in row[:MAX_COLS]]
            if any(cells):
                rows.append(cells)
            if len(rows) > MAX_ROWS:
                break
    except csv.Error:
        raise ApiError(400, "unsupported", "This CSV file could not be read.")
    return rows


def _cell(v) -> str:
    if v is None:
        return ""
    if isinstance(v, datetime):
        return v.date().isoformat() if v.time() == datetime.min.time() else v.isoformat(sep=" ", timespec="minutes")
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip().replace("\n", " ")


def _xlsx_pages(raw: bytes) -> list[str]:
    try:
        from openpyxl import load_workbook
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception:
        raise ApiError(400, "unsupported", "This Excel file could not be read (is it password-protected or damaged?).")
    pages = []
    try:
        for ws in wb.worksheets:
            if getattr(ws, "sheet_state", "visible") != "visible":
                continue
            rows = []
            for row in ws.iter_rows(values_only=True, max_col=MAX_COLS):
                cells = [_cell(v) for v in row]
                if any(cells):
                    rows.append(cells)
                if len(rows) > MAX_ROWS:
                    break
            pages += _table_pages(f"Sheet: {ws.title}", rows)
    except Exception:
        raise ApiError(400, "unsupported", "This Excel file could not be read.")
    finally:
        wb.close()
    return pages or [""]


def _table_pages(title: str, rows: list[list[str]]) -> list[str]:
    """Rows as ' | ' separated lines, cut into pages, each page starting with the title and the header row."""
    if not rows:
        return [title] if title else [""]
    cut = len(rows) > MAX_ROWS
    rows = rows[:MAX_ROWS]
    lines = [" | ".join(r).rstrip(" |") for r in rows]
    header, body = lines[0], lines[1:]
    pages = []
    for i in range(0, max(len(body), 1), ROWS_PER_PAGE):
        chunk = body[i:i + ROWS_PER_PAGE]
        pages.append("\n".join(([title] if title else []) + [header] + chunk))
    if cut:
        pages[-1] += f"\n[more than {MAX_ROWS} rows: the rest was not read]"
    return pages


# ---------------------------------------------------------------- pictures (OCR)

_cache: "OrderedDict[str, Pages]" = OrderedDict()                 # a picture is read once, not on every index rebuild
_lock = threading.Lock()


def _image_pages(raw: bytes, name: str) -> Pages:
    if not ocr.available():
        raise ApiError(422, "ocr_unavailable", "Pictures can only be read when OCR (Tesseract) is installed on the server. "
                       "Please upload a PDF or Word copy instead.")
    key = hashlib.sha256(raw).hexdigest() + ocr._env("OCR_LANG", "eng")
    with _lock:
        hit = _cache.get(key)
        if hit is not None:
            _cache.move_to_end(key)
            return Pages(list(hit.pages), set(hit.ocr_pages))
    try:
        import pymupdf
    except ImportError:                                             # older PyMuPDF
        import fitz as pymupdf
    pages = []
    try:
        if name.endswith((".tif", ".tiff")):                         # may hold several pages
            with pymupdf.open(stream=raw, filetype="tiff") as doc:
                for page in list(doc)[:max(1, ocr._int("OCR_MAX_PAGES", 30))]:
                    pix = page.get_pixmap(dpi=300, colorspace=pymupdf.csGRAY)
                    if max(pix.width, pix.height) > MAX_IMAGE_SIDE:
                        pix = page.get_pixmap(dpi=int(300 * MAX_IMAGE_SIDE / max(pix.width, pix.height)),
                                              colorspace=pymupdf.csGRAY)
                    pages.append(ocr.ocr_png(pix.tobytes("png")))
        else:
            pages.append(ocr.ocr_png(_scaled_png(pymupdf, raw)))
    except ocr.OcrError as e:
        raise ApiError(422, "scanned_document", str(e))
    except ApiError:
        raise
    except Exception:
        raise ApiError(400, "unsupported", "This picture could not be read. Please upload a JPG, PNG, GIF or TIFF file.")
    if sum(len(p.strip()) for p in pages) < MIN_IMAGE_CHARS:
        raise ApiError(422, "scanned_document", "No text could be read from this picture, even with OCR. "
                       "Please upload a clearer, upright photo or a PDF or Word copy.")
    out = Pages(pages, set(range(1, len(pages) + 1)))
    with _lock:
        _cache[key] = Pages(list(out.pages), set(out.ocr_pages))
        while len(_cache) > 16:
            _cache.popitem(last=False)
    return out


def _scaled_png(pymupdf, data: bytes) -> bytes:
    """A grey PNG of the picture, scaled so its longer side is a good size for OCR (a small picture is enlarged, a huge
    photo reduced). Drawn on a white page, which also handles transparency."""
    pix = pymupdf.Pixmap(data)
    side = max(pix.width, pix.height)
    scale = MIN_IMAGE_SIDE / side if side < MIN_IMAGE_SIDE else (MAX_IMAGE_SIDE / side if side > MAX_IMAGE_SIDE else 1.0)
    w, h = max(1, round(pix.width * scale)), max(1, round(pix.height * scale))
    page = pymupdf.open().new_page(width=w, height=h)
    page.insert_image(page.rect, stream=data)
    return page.get_pixmap(dpi=72, colorspace=pymupdf.csGRAY).tobytes("png")
