"""Word -> PDF with LibreOffice in headless mode: one conversion at a time, with a timeout.

The command comes from LIBREOFFICE_CMD (e.g. C:\\Program Files\\LibreOffice\\program\\soffice.exe on the Windows PC,
soffice on the Ubuntu VM). The .docx stays the master file; the PDF is made on request and cached beside it.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

_LOCK = threading.Lock()
WINDOWS_DEFAULT = r"C:\Program Files\LibreOffice\program\soffice.exe"


class PdfUnavailable(RuntimeError):
    pass


def _console(path: str) -> str:
    """On Windows soffice.exe detaches from the console; soffice.com (beside it) waits for the conversion to finish."""
    p = Path(path)
    if p.suffix.lower() == ".exe" and p.with_suffix(".com").is_file():
        return str(p.with_suffix(".com"))
    return path


def find_command(configured: str | None = None) -> str | None:
    for cand in (configured, os.environ.get("LIBREOFFICE_CMD"), "soffice", "libreoffice", WINDOWS_DEFAULT):
        if not cand:
            continue
        if Path(cand).is_file():
            return _console(cand)
        found = shutil.which(cand)
        if found:
            return _console(found)
    return None


def docx_to_pdf(data: bytes, *, command: str | None = None, timeout_s: int = 180, profile_dir: Path | None = None) -> bytes:
    """profile_dir: a LibreOffice profile kept between conversions (the first conversion creates it, which takes a
    minute or two; later ones take seconds). Default: a folder in the system temp directory."""
    cmd = find_command(command)
    if not cmd:
        raise PdfUnavailable("PDF export needs LibreOffice on the server (set LIBREOFFICE_CMD).")
    with _LOCK, tempfile.TemporaryDirectory(prefix="bmp_pdf_") as tmp:
        src = Path(tmp) / "document.docx"
        src.write_bytes(data)
        profile = Path(profile_dir or (Path(tempfile.gettempdir()) / "bmp_libreoffice_profile"))   # private: a desktop LibreOffice never blocks it
        profile.mkdir(parents=True, exist_ok=True)
        args = [cmd, f"-env:UserInstallation={profile.resolve().as_uri()}", "--headless", "--norestore", "--convert-to", "pdf",
                "--outdir", tmp, str(src)]
        try:
            subprocess.run(args, capture_output=True, timeout=timeout_s, check=False)
        except subprocess.TimeoutExpired as e:
            raise PdfUnavailable("The PDF conversion took too long. Try again, or download the Word file.") from e
        except OSError as e:
            raise PdfUnavailable(f"LibreOffice could not be started: {e}") from e
        out = Path(tmp) / "document.pdf"
        if not out.is_file():
            raise PdfUnavailable("LibreOffice did not produce a PDF for this document.")
        return out.read_bytes()
