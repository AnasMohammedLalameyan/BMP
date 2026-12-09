"""Find -> replace inside a Word file without touching its formatting (docxReplace / replaceDocXml in app.js).

The text inside the document's own XML (body, headers, footers) is rewritten and the file re-zipped, so fonts, bold,
tables, numbering, headers and footers stay as they were. Pass A replaces within a single run (all formatting kept);
pass B handles a match split across runs by moving the paragraph's text into its first run (that paragraph takes the
first run's formatting, as in the client).
"""
from __future__ import annotations

import io
import re
import zipfile

PARTS = re.compile(r"^word/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$")
_T = re.compile(r"(<w:t\b[^>]*>)([\s\S]*?)(</w:t>)")
_P = re.compile(r"<w:p\b[^>]*>[\s\S]*?</w:p>")


def _dec(s: str) -> str:
    return (s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&apos;", "'").replace("&amp;", "&"))


def _enc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _space(open_tag: str) -> str:
    return open_tag if "xml:space=" in open_tag else open_tag[:-1] + ' xml:space="preserve">'


def _pairs(pairs: list[dict]) -> list[dict]:
    return sorted([p for p in pairs or [] if p.get("old")], key=lambda p: len(p["old"]), reverse=True)


def replace_xml(xml: str, pairs: list[dict]) -> tuple[str, int]:
    count = 0
    srt = _pairs(pairs)

    def run(m):
        nonlocal count
        dec, changed = _dec(m[2]), False
        for p in srt:
            if p["old"] in dec:
                count += dec.count(p["old"])
                dec = dec.replace(p["old"], p.get("new", p.get("neu", "")) or "")
                changed = True
        return f"{_space(m[1])}{_enc(dec)}{m[3]}" if changed else m[0]
    xml = _T.sub(run, xml)

    def para(pm):
        nonlocal count
        p_xml = pm[0]
        nodes = list(_T.finditer(p_xml))
        if len(nodes) < 2:
            return p_xml
        full = "".join(_dec(n[2]) for n in nodes)
        repl, did = full, False
        for p in srt:
            if p["old"] in repl:
                count += repl.count(p["old"])
                repl = repl.replace(p["old"], p.get("new", p.get("neu", "")) or "")
                did = True
        if not did:
            return p_xml
        first = [True]

        def put(n):
            if first[0]:
                first[0] = False
                return f"{_space(n[1])}{_enc(repl)}{n[3]}"
            return f"{n[1]}{n[3]}"
        return _T.sub(put, p_xml)
    xml = _P.sub(para, xml)
    return xml, count


def docx_replace(data: bytes, pairs: list[dict]) -> tuple[bytes, int]:
    src = zipfile.ZipFile(io.BytesIO(data))
    out = io.BytesIO()
    total = 0
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for info in src.infolist():
            raw = src.read(info.filename)
            if PARTS.match(info.filename):
                xml, n = replace_xml(raw.decode("utf-8"), pairs)
                total += n
                raw = xml.encode("utf-8")
            dst.writestr(info, raw)
    return out.getvalue(), total
