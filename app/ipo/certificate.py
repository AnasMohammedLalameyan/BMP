"""The firm's share capital certificate (.docx) filled with the annexures, and the promoter-group matrix (.docx) read.

The certificate is the firm's own file. Only the "[●]" paragraph under each annexure heading is replaced by a table; every other part of the file
is copied across byte for byte. Ported from the client's dashboard (fillDocumentXml, matrixNames). Deliberate differences: a paragraph that says more
than "[●]" is never replaced, a section break in the replaced paragraph is kept, tables fit the page they stand on, and an annexure without rows
leaves its placeholder."""
from __future__ import annotations

import io
import re
import zipfile

from lxml import etree

from ..errors import bad_request
from .capital import check_zip, norm

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
PART = "word/document.xml"
SLOTS = [("B", "Annexure B: equity", r"build[\s-]*up of (?:the )?equity share capital"), ("B_pref", "Annexure B: preference", r"build[\s-]*up of (?:the )?preference share capital"),
         ("C", "Annexure C: equity", r"build[\s-]*up of (?:the )?promoter.{0,4} equity shareholding"), ("C_pref", "Annexure C: preference", r"build[\s-]*up of (?:the )?promoter.{0,4} preference shareholding"),
         ("D", "Annexure D: transfers", r"details of (?:the )?transfers? of shares by the promoter")]
WIDTHS = {"B": (12, 12, 8, 10, 14, 11, 30, 12, 13), "C": (13, 30, 12, 13, 9, 10, 12, 11), "D": (5, 20, 20, 13, 12, 14, 9, 10)}
q = lambda tag: f"{{{W}}}{tag}"                                                                    # noqa: E731


# ---- reading a .docx -------------------------------------------------------------------------------------------
def _open(raw: bytes) -> tuple[zipfile.ZipFile, etree._Element]:
    try:
        check_zip(raw)
        z = zipfile.ZipFile(io.BytesIO(raw))
        root = etree.fromstring(z.read(PART), etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True))
        if root.find(q("body")) is None:
            raise ValueError
        return z, root
    except Exception:                                                                              # noqa: BLE001
        raise bad_request("This is not a Word (.docx) file that can be opened.", {"file": "Not a .docx"})


def _text(el) -> str:
    out = "".join((t.text or "") if t.tag == q("t") else " " for t in el.iter(q("t"), q("tab"), q("br"), q("cr")))
    return " ".join(out.split())


def _blocks(root) -> list:
    """Paragraphs and tables that are not inside another one."""
    out = []

    def walk(el) -> None:
        for c in el:
            if c.tag in (q("p"), q("tbl")):
                out.append(c)
            elif isinstance(c.tag, str):
                walk(c)
    walk(root.find(q("body")))
    return out


# ---- the tables ----------------------------------------------------------------------------------------------------
def _el(parent, tag: str, **attrs):
    return etree.SubElement(parent, q(tag), {q(k): str(v) for k, v in attrs.items()})


def _para(cell, text: str, size: int, bold: bool = False, align: str = "left") -> None:
    p = _el(cell, "p")
    pr = _el(p, "pPr")
    _el(pr, "spacing", before=20, after=20, line=240, lineRule="auto")
    _el(pr, "ind", left=0, right=0, firstLine=0)
    _el(pr, "jc", val=align)
    r = _el(p, "r")
    rp = _el(r, "rPr")
    if bold:
        _el(rp, "b")
    _el(rp, "sz", val=size)
    _el(rp, "szCs", val=size)
    t = _el(r, "t")
    t.text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]", "", text)
    t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")


def _cell(row, width: int, shade: str | None = None, span: int = 1):
    c = _el(row, "tc")
    pr = _el(c, "tcPr")
    _el(pr, "tcW", w=width, type="dxa")
    if span > 1:
        _el(pr, "gridSpan", val=span)
    if shade:
        _el(pr, "shd", val="clear", color="auto", fill=shade)
    _el(pr, "vAlign", val="center")
    return c


def _share(weights, total: int) -> list[int]:
    out = [round(total * w / sum(weights)) for w in weights]
    out[-1] += total - sum(out)
    return out


def _table(cols: list[str], widths: list[int], size: int):
    tbl = etree.Element(q("tbl"), nsmap={"w": W})
    pr = _el(tbl, "tblPr")
    _el(pr, "tblW", w=sum(widths), type="dxa")
    borders = _el(pr, "tblBorders")
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        _el(borders, side, val="single", sz=4, space=0, color="auto")
    _el(pr, "tblLayout", type="fixed")
    margins = _el(pr, "tblCellMar")
    for side, w in (("top", 40), ("left", 60), ("bottom", 40), ("right", 60)):
        _el(margins, side, w=w, type="dxa")
    grid = _el(tbl, "tblGrid")
    for w in widths:
        _el(grid, "gridCol", w=w)
    head = _el(tbl, "tr")
    _el(_el(head, "trPr"), "tblHeader")                                                           # repeats on every page
    for c, w in zip(cols, widths):
        _para(_cell(head, w, "D9D9D9"), c, size, True, "center")
    return tbl


def table(t: dict, total: int):
    kind, size = t["key"][0], 14 if len(t["cols"]) > 7 else 16
    widths = _share(WIDTHS[kind], total)
    tbl = _table(t["cols"], widths, size)
    for r in t["rows"]:
        tr = _el(tbl, "tr")
        if not r.get("nested"):                                                                   # only a long list of allottees may run over the page
            _el(_el(tr, "trPr"), "cantSplit")
        if r["kind"] in ("narrative", "section"):
            section = r["kind"] == "section"
            _para(_cell(tr, total, "F2F2F2" if section else None, len(widths)), r["text"], size, section, "left" if section else "both")
            continue
        last = r["kind"] == "total"
        for i, (text, w) in enumerate(zip(r["cells"], widths)):
            c = _cell(tr, w, "F2F2F2" if last else None)
            if r.get("nested") and r["nested_at"] == i:
                inner = _table(r["nested"]["cols"], _share((3, 2), w - 120), size - 1)
                for cells in r["nested"]["rows"]:
                    row = _el(inner, "tr")
                    _el(_el(row, "trPr"), "cantSplit")
                    for text2, w2 in zip(cells, _share((3, 2), w - 120)):
                        _para(_cell(row, w2), text2, size - 1, align="right" if _numeric(text2) else "left")
                c.append(inner)
                _el(c, "p")                                                                       # Word needs a paragraph after a table in a cell
            else:
                _para(c, text, size, last, "right" if _numeric(text) else "left")
    return tbl


def _numeric(s: str) -> bool:
    return bool(re.fullmatch(r"[()\d,.\s₹%-]*\d[()\d,.\s₹%-]*", s))


# ---- filling ---------------------------------------------------------------------------------------------------------
def _page_width(blocks: list, at: int, root) -> int:
    """The width between the margins of the section the paragraph stands in: described by the next section break, or at the end of the body."""
    found = next((s for b in blocks[at:] if (s := b.find(f"{q('pPr')}/{q('sectPr')}")) is not None), None)
    found = found if found is not None else root.find(f"{q('body')}/{q('sectPr')}")
    try:
        size, margin = found.find(q("pgSz")), found.find(q("pgMar"))
        width = int(size.get(q("w"))) - int(margin.get(q("left"))) - int(margin.get(q("right")))
        return width if 5000 <= width <= 30000 else 9000
    except (AttributeError, TypeError, ValueError):
        return 9000


def _is_placeholder(s: str) -> bool:
    return bool(re.search(r"●|\[\s*•\s*\]", s)) and len(re.sub(r"[\[\]●•\s().:;_-]", "", s)) <= 40


def fill(raw: bytes, annexures: list[dict]) -> tuple[bytes, list[dict], int]:
    """(the filled file, what happened to each annexure, how many [●] are left in the document)"""
    z, root = _open(raw)
    with z:
        tables, blocks, report, start = {t["key"]: t for t in annexures}, _blocks(root), [], 0
        texts = [_text(b) if b.tag == q("p") else None for b in blocks]
        edits = []
        for key, label, heading in SLOTS:
            place, why = None, "Its heading was not found in the certificate."
            for i in range(start, len(blocks)):
                if not texts[i] or not re.search(heading, texts[i], re.I):
                    continue
                below = next((j for j in range(i + 1, min(len(blocks), i + 8)) if texts[j] is None or texts[j]), None)
                if below is not None and texts[below] is not None and _is_placeholder(texts[below]):
                    place = below
                    break
                why = "There is no [●] on a line of its own under its heading."
            t = tables.get(key)
            entries = [r for r in t["rows"] if r["kind"] != "total"] if t else []
            if place is not None and not entries:
                why = {"C": "No holder is marked as promoter with such shares.", "D": "There are no transfers to list."}.get(key[0], "The workbooks have no such shares.") + " The [●] is left."
            done = place is not None and bool(entries)
            report.append({"key": key, "label": label, "filled": done, "why": None if done else why, "rows": len(entries)})
            if place is not None:
                start = place + 1
            if done:
                edits.append((blocks[place], table(t, _page_width(blocks, place, root))))
        for old, new in edits:
            parent, after = old.getparent(), etree.Element(q("p"))
            section = old.find(f"{q('pPr')}/{q('sectPr')}")
            if section is not None:
                _el(after, "pPr").append(section)
            at = parent.index(old)
            parent.remove(old)
            parent.insert(at, new)
            parent.insert(at + 1, after)
        left = sum(len(re.findall("●", _text(b))) for b in _blocks(root))
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as w:
            for i in z.infolist():
                w.writestr(i, etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True) if i.filename == PART else z.read(i.filename), zipfile.ZIP_DEFLATED)
        return out.getvalue(), report, left


# ---- the promoter-group matrix ---------------------------------------------------------------------------------------
_NOTHING = re.compile(r"na|n\.a\.?|no|nil|none|not applicable|yes", re.I)


def _names(cell: str) -> list[str]:
    """"1.Asha Rao 2.Vikram Rao" is two names; "Example Auto Private Limited – 51.68% holding by Asha Rao" is one."""
    s = " ".join(cell.split())
    if not s or _NOTHING.fullmatch(s):
        return []
    out = []
    for part in re.split(r"(?=(?<!\d)\d{1,2}\s*[.)]\s*[A-Za-z])", s):
        n = re.sub(r"^\s*\d{1,2}\s*[.)]\s*", "", part)
        n = re.split(r"\s*[–—]\s*|\s+-\s+", n)[0]
        n = re.sub(r"\[[^\]]*\]?", " ", re.split(r"\s*\(", n)[0])
        n = " ".join(re.sub(r"[,;.]\s*$", "", re.sub(r"\b(deceased|huf of|jointly with)\b", " ", n, flags=re.I)).split())
        if (4 <= len(n) <= 80 and re.search("[a-z]", n, re.I) and not _NOTHING.fullmatch(n) and not re.search(
                r"\b(holds?|holding|equity share capital|aggregate|shareholding|to be (received|determined|updated)|name of the|particulars)\b", n, re.I)):
            out.append(n)
    return out


def _unique(names: list[str], but=()) -> list[str]:
    out, seen = [], {norm(n) for n in but}
    for n in names:
        if norm(n) not in seen:
            seen.add(norm(n))
            out.append(n)
    return out


def read_matrix(raw: bytes) -> dict:
    """{promoter: [...], promoter_group: [...]} from the tables of the SEBI matrix: one table per promoter, the names of the group in its last column."""
    z, root = _open(raw)
    z.close()
    promoters, group, before = [], [], ""
    for b in _blocks(root):
        if b.tag == q("p"):
            before = _text(b) or before
            continue
        rows = [[_text(c) for c in r.findall(q("tc"))] for r in b.findall(q("tr"))]
        head = " | ".join(rows[0]).lower() if rows else ""
        if "particulars" not in head or not re.search(r"name of the individual|name of the entity|individual\s*/\s*entity", head):
            continue
        alone = ([c for c in r if c] for r in rows[1:])
        name = next((c[0] for c in alone if len(c) == 1 and 4 <= len(c[0]) <= 80 and not re.match(r"sr|particulars", c[0], re.I)
                     and not re.search("immediate relative|where promoter is", c[0], re.I)), before if len(before) <= 80 else "")
        if name:
            promoters.append(name)
        for r in rows[1:]:
            if len(r) >= 3:
                group += _names(r[-1])
    if not promoters and not group:
        raise bad_request('No promoter matrix was found. Its tables have the headings "Particulars" and "Name of the individual / entity".', {"file": "No matrix found"})
    promoters = _unique(promoters)
    return {"promoter": promoters, "promoter_group": _unique(group, promoters)}
