"""Local OCR (Tesseract) for scanned PDF pages, shared by the AI reader and the rule-based minutes parser.

Text pages are read as before. Only a page with (almost) no text layer is rendered to an image and read by Tesseract,
which runs on this server: no page image ever leaves the machine. Tesseract is a system program, not a pip package; when
it is missing or switched off, a scanned PDF is refused with the same "scanned" message as before.

Settings (all optional, read from the environment / .env at call time):
  OCR_ENABLED=true            switch OCR off with false
  OCR_TESSERACT_CMD=          full path to tesseract(.exe) if it is not on PATH
  OCR_LANG=eng                Tesseract language codes, e.g. eng+hin (the language packs must be installed)
  OCR_DPI=250                 resolution pages are rendered at
  OCR_MAX_PAGES=30            most pages read by OCR in one file
  OCR_PAGE_TIMEOUT_S=60       per page
  OCR_DOCX_IMAGES=auto        Word files: auto = read big pictures by OCR only when the file has very little text; off = never
  OCR_DOCX_MIN_CHARS=100      a Word file with fewer typed characters than this counts as "very little text"
"""
from __future__ import annotations

import hashlib
import io
import os
import re
import shutil
import subprocess
import threading
import zipfile
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path

from . import config as _config                     # noqa: F401  (importing it loads .env)

MIN_PAGE_CHARS = 25                                  # fewer characters than this on a page = no usable text layer
_WINDOWS_DEFAULTS = (r"C:\Program Files\Tesseract-OCR\tesseract.exe", r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe")


class OcrError(ValueError):
    """OCR was needed but could not be done; the message is safe to show to the person."""


def _env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or default).split("#")[0].strip()


def _int(name: str, default: int) -> int:
    try:
        return int(_env(name) or default)
    except ValueError:
        return default


def enabled() -> bool:
    return _env("OCR_ENABLED", "true").lower() in {"1", "true", "yes", "on"}


def _cmd() -> str | None:
    configured = _env("OCR_TESSERACT_CMD")
    if configured:
        return configured if Path(configured).is_file() or shutil.which(configured) else None
    found = shutil.which("tesseract")
    if found:
        return found
    return next((p for p in _WINDOWS_DEFAULTS if Path(p).is_file()), None)


def available() -> bool:
    return enabled() and _cmd() is not None


def status() -> dict:
    return {"enabled": enabled(), "available": available(), "language": _env("OCR_LANG", "eng")}


def ocr_png(png: bytes) -> str:
    """Text of one page image, by Tesseract."""
    cmd = _cmd()
    if not enabled() or cmd is None:
        raise OcrError("OCR is not available on this server.")
    args = [cmd, "stdin", "stdout", "-l", _env("OCR_LANG", "eng"), "--dpi", str(_int("OCR_DPI", 250))]
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)          # no console window flashing up on Windows
    try:
        r = subprocess.run(args, input=png, capture_output=True, timeout=_int("OCR_PAGE_TIMEOUT_S", 60),
                           check=False, creationflags=flags)
    except subprocess.TimeoutExpired:
        raise OcrError("Reading a scanned page took too long. Please try a smaller or clearer file.")
    except OSError:
        raise OcrError("OCR could not be started on this server.")
    if r.returncode != 0:
        raise OcrError("OCR could not read this scanned file (check that the OCR language is installed).")
    return r.stdout.decode("utf-8", errors="replace")


@dataclass
class PdfText:
    pages: list[str]
    ocr_pages: set[int] = field(default_factory=set)            # 1-based page numbers that were read by OCR
    ocr_wanted: bool = False                                     # some page had no text layer
    ocr_tried: bool = False                                      # ...and OCR was available and run


_CACHE: "OrderedDict[str, PdfText]" = OrderedDict()            # a re-read of the same scan must not pay for OCR again
_CACHE_MAX = 8
_lock = threading.Lock()


def pdf_text(raw: bytes) -> PdfText:
    """Text of every page. Pages without a text layer are OCR'd when Tesseract is available.
    Raises ValueError if the PDF cannot be opened, OcrError if OCR was needed and failed."""
    try:
        import pymupdf
    except ImportError:                                          # older PyMuPDF
        import fitz as pymupdf
    key = hashlib.sha256(raw).hexdigest() + _env("OCR_LANG", "eng")
    with _lock:
        hit = _CACHE.get(key)
        if hit is not None:
            _CACHE.move_to_end(key)
            return PdfText(list(hit.pages), set(hit.ocr_pages), hit.ocr_wanted, hit.ocr_tried)
    try:
        doc = pymupdf.open(stream=raw, filetype="pdf")
    except Exception:
        raise ValueError("This PDF could not be read. Please upload a text-based PDF or a Word copy.")
    with doc:
        pages = [p.get_text() for p in doc]
        weak = [i for i, t in enumerate(pages) if len(t.strip()) < MIN_PAGE_CHARS]
        out = PdfText(pages, ocr_wanted=bool(weak))
        if weak and available():
            limit = _int("OCR_MAX_PAGES", 30)
            if len(weak) > limit:
                raise OcrError(f"This scanned file has {len(weak)} pages without text; at most {limit} can be read "
                               f"by OCR at once. Please split the file.")
            dpi = _int("OCR_DPI", 250)
            for i in weak:
                pix = doc[i].get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
                pages[i] = ocr_png(pix.tobytes("png"))
                out.ocr_pages.add(i + 1)
            out.ocr_tried = True
    if out.ocr_pages:
        with _lock:
            _CACHE[key] = PdfText(list(out.pages), set(out.ocr_pages), out.ocr_wanted, out.ocr_tried)
            while len(_CACHE) > _CACHE_MAX:
                _CACHE.popitem(last=False)
    return out


def scanned_message(t: PdfText) -> str:
    """What to tell the person when the whole file still has no usable text."""
    if t.ocr_tried:
        return ("This scanned document could not be read even with OCR. Please upload a clearer copy, "
                "a text-based PDF or a Word copy.")
    return ("This document looks scanned and cannot be read yet. Please use a text-based PDF or a Word copy.")


# ---------------------------------------------------------------- Word files (pictures inside a .docx)

DOCX_MIN_WIDTH, DOCX_MIN_HEIGHT = 300, 150            # smaller pictures (logos, bullets, signatures) are never read


def docx_min_chars() -> int:
    return _int("OCR_DOCX_MIN_CHARS", 100)


def docx_images_enabled() -> bool:
    return _env("OCR_DOCX_IMAGES", "auto").lower() not in {"off", "false", "0", "no"}


def docx_image_lines(raw: bytes) -> list[str]:
    """Text found by OCR in the large pictures of a Word file, in the order the pictures appear in the document.
    The caller decides WHEN to call this (only for a file with very little typed text). Best effort: a picture that
    cannot be decoded (EMF/WMF drawings, SVG) is skipped, and if OCR itself fails the typed text is still returned
    by the caller, so this never raises."""
    if not (docx_images_enabled() and available()):
        return []
    try:
        import pymupdf
    except ImportError:                                          # older PyMuPDF
        import fitz as pymupdf
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            rels = z.read("word/_rels/document.xml.rels").decode("utf-8", "replace")
            body = z.read("word/document.xml").decode("utf-8", "replace")
            targets = {}
            for tag in re.findall(r"<Relationship\b[^>]*>", rels):
                if not re.search(r'Type="[^"]*/image"', tag):
                    continue
                rid, tgt = re.search(r'\bId="([^"]+)"', tag), re.search(r'\bTarget="([^"]+)"', tag)
                if rid and tgt:
                    targets[rid[1]] = tgt[1]
            order = []
            for m in re.finditer(r'<(?:a:blip|v:imagedata)\b[^>]*?\b(?:r:embed|r:id)="([^"]+)"', body):
                if m[1] in targets and m[1] not in order:
                    order.append(m[1])
            lines, limit = [], _int("OCR_MAX_PAGES", 30)
            for rid in order[:limit]:
                path = targets[rid].lstrip("/")
                path = path if path.startswith("word/") else "word/" + path
                try:
                    data = z.read(path)
                    pix = pymupdf.Pixmap(data)
                except Exception:                                # missing, external or not an image PyMuPDF can decode
                    continue
                if pix.width < DOCX_MIN_WIDTH or pix.height < DOCX_MIN_HEIGHT:
                    continue
                try:
                    # a white page the picture is drawn on: handles transparency and any colour mode
                    page = pymupdf.open().new_page(width=pix.width, height=pix.height)
                    page.insert_image(page.rect, stream=data)
                    png = page.get_pixmap(dpi=72, colorspace=pymupdf.csGRAY).tobytes("png")
                    text = ocr_png(png)
                except OcrError:
                    break
                except Exception:
                    continue
                lines += [ln.strip() for ln in text.splitlines() if ln.strip()]
            return lines
    except (zipfile.BadZipFile, KeyError, OSError):
        return []
