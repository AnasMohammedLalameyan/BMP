"""The generators' small HTML -> a Word document (python-docx), in the firm's typography.

Plays the part of the client's wordInline / docxHtml / html-docx.js: every paragraph is justified unless it says
otherwise, paragraphs carry no spacing (the documents separate blocks with an empty paragraph, as the firm's .docx
do), tables get single black borders (except `border:none` tables), `<ol>` items become numbered hanging-indent
paragraphs ("1.<tab>text", so the numbering survives find-and-replace, the pack and PDF), `<hr>` is a bottom rule and
`<hr style="page-break-after:always">` a page break. Supported: p, br, b/strong, i/em, u, span, div, ol/ul/li, table,
thead/tbody/tr/th/td, hr; styles text-align, margin-left, margin-right, text-indent, margin-top, height, border:none.
"""
from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from html.parser import HTMLParser

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Emu, Mm, Pt

VOID = {"br", "hr", "img"}
BLOCK = {"p", "div", "ol", "ul", "li", "table", "thead", "tbody", "tr", "td", "th", "hr", "h1", "h2", "h3", "h4"}
ALIGN = {"center": WD_ALIGN_PARAGRAPH.CENTER, "right": WD_ALIGN_PARAGRAPH.RIGHT, "left": WD_ALIGN_PARAGRAPH.LEFT,
         "justify": WD_ALIGN_PARAGRAPH.JUSTIFY}


@dataclass
class Typography:
    font: str = "Times New Roman"
    font_size: float = 11.0
    line_spacing: float = 1.5
    margin_mm: float = 18.0

    @classmethod
    def from_settings(cls, s: dict | None) -> "Typography":
        s = s or {}
        return cls(font=s.get("font") or "Times New Roman", font_size=float(s.get("font_size") or 11),
                   line_spacing=float(s.get("line_spacing") or 1.5), margin_mm=float(s.get("margin_mm") or 18))


@dataclass
class Node:
    tag: str
    attrs: dict = field(default_factory=dict)
    children: list = field(default_factory=list)

    def style(self) -> dict:
        out = {}
        for part in str(self.attrs.get("style") or "").split(";"):
            if ":" in part:
                k, v = part.split(":", 1)
                out[k.strip().lower()] = v.strip().lower()
        return out

    def classes(self) -> set:
        return set(str(self.attrs.get("class") or "").split())


class _Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("root")
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = Node(tag.lower(), dict(attrs))
        self.stack[-1].children.append(node)
        if node.tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].children.append(Node(tag.lower(), dict(attrs)))

    def handle_endtag(self, tag):
        tag = tag.lower()
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def parse(html: str) -> Node:
    t = _Tree()
    t.feed(html or "")
    t.close()
    return t.root


def _px(value: str | None) -> float:
    m = re.match(r"(-?\d+(?:\.\d+)?)\s*(px|pt)?", str(value or ""))
    if not m:
        return 0.0
    n = float(m[1])
    return n if m[2] == "pt" else n * 0.75                     # CSS px -> pt


def _set_cell_border(cell, on: bool):
    tc_pr = cell._tc.get_or_add_tcPr()
    borders = OxmlElement("w:tcBorders")
    for edge in ("top", "left", "bottom", "right"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "single" if on else "nil")
        if on:
            el.set(qn("w:sz"), "4")
            el.set(qn("w:color"), "000000")
        borders.append(el)
    tc_pr.append(borders)


def _bottom_rule(paragraph):
    p_pr = paragraph._p.get_or_add_pPr()
    bdr = OxmlElement("w:pBdr")
    bottom = OxmlElement("w:bottom")
    for k, v in (("w:val", "single"), ("w:sz", "6"), ("w:space", "1"), ("w:color", "000000")):
        bottom.set(qn(k), v)
    bdr.append(bottom)
    p_pr.append(bdr)


class Builder:
    """Writes parsed HTML into a container that has add_paragraph / add_table (a Document body or a table cell)."""

    def __init__(self, doc, typo: Typography):
        self.doc = doc
        self.typo = typo

    # ---- inline content into one paragraph
    def _inline(self, para, node, fmt: dict):
        for ch in node.children:
            if isinstance(ch, str):
                text = re.sub(r"\s+", " ", ch)
                if not text:
                    continue
                if not para.runs and not para.text:
                    text = text.lstrip()
                if not text:
                    continue
                run = para.add_run(text)
                run.bold = fmt.get("b") or None
                run.italic = fmt.get("i") or None
                run.underline = fmt.get("u") or None
                continue
            tag = ch.tag
            if tag == "br":
                para.add_run().add_break()
                continue
            sub = dict(fmt)
            if tag in ("b", "strong", "th"):
                sub["b"] = True
            if tag in ("i", "em"):
                sub["i"] = True
            if tag == "u":
                sub["u"] = True
            self._inline(para, ch, sub)

    @staticmethod
    def _trim(para):
        if para.runs:
            last = para.runs[-1]
            if last.text and last.text != last.text.rstrip():
                last.text = last.text.rstrip()

    def _para_format(self, para, node: Node, default_align: str | None):
        st = node.style()
        cls = node.classes()
        pf = para.paragraph_format
        align = st.get("text-align") or ("center" if "doc-center" in cls else "right" if "doc-right" in cls else default_align)
        if align in ALIGN:
            para.alignment = ALIGN[align]
        if st.get("margin-left"):
            pf.left_indent = Pt(_px(st["margin-left"]))
        if st.get("margin-right"):
            pf.right_indent = Pt(_px(st["margin-right"]))
        if st.get("text-indent"):
            pf.first_line_indent = Pt(_px(st["text-indent"]))
        if st.get("margin-top"):
            pf.space_before = Pt(_px(st["margin-top"]))

    def paragraph(self, container, node: Node, default_align="justify", fmt=None, prefix: str | None = None):
        para = container.add_paragraph()
        self._para_format(para, node, default_align)
        if prefix:
            para.add_run(prefix)
        self._inline(para, node, fmt or {})
        self._trim(para)
        return para

    def table(self, container, node: Node):
        rows = []
        for sect in node.children:
            if isinstance(sect, Node) and sect.tag in ("thead", "tbody", "tfoot"):
                rows += [r for r in sect.children if isinstance(r, Node) and r.tag == "tr"]
            elif isinstance(sect, Node) and sect.tag == "tr":
                rows.append(sect)
        rows = [[c for c in r.children if isinstance(c, Node) and c.tag in ("td", "th")] for r in rows]
        rows = [r for r in rows if r]
        if not rows:
            return
        ncols = max(len(r) for r in rows)
        borderless = "border:none" in str(node.attrs.get("style") or "").replace(" ", "")
        tbl = container.add_table(rows=len(rows), cols=ncols)
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        for i, r in enumerate(rows):
            for j in range(ncols):
                cell = tbl.cell(i, j)
                _set_cell_border(cell, not borderless)
                cell.paragraphs[0]._p.getparent().remove(cell.paragraphs[0]._p)
                if j < len(r):
                    td = r[j]
                    default = "center" if td.tag == "th" else "left"
                    self.blocks(cell, td, default_align=default, fmt={"b": True} if td.tag == "th" else {})
                if not cell.paragraphs:
                    cell.add_paragraph()

    def blocks(self, container, node: Node, default_align="justify", fmt=None):
        """Walk block-level children; loose inline content is gathered into paragraphs."""
        fmt = fmt or {}
        pending = Node("p", {})

        def flush():
            nonlocal pending
            if any((isinstance(c, str) and c.strip()) or isinstance(c, Node) for c in pending.children):
                self.paragraph(container, pending, default_align if node.tag not in ("td", "th") else
                               (node.style().get("text-align") or default_align), fmt)
            pending = Node("p", {})

        for ch in node.children:
            if isinstance(ch, str) or ch.tag not in BLOCK | {"br"}:
                pending.children.append(ch)
                continue
            if ch.tag == "br":
                if any((isinstance(c, str) and c.strip()) or isinstance(c, Node) for c in pending.children):
                    pending.children.append(ch)
                elif node.tag in ("root", "div"):
                    container.add_paragraph()                   # a <br> between blocks is a blank line
                continue
            flush()
            tag = ch.tag
            if tag in ("p", "h1", "h2", "h3", "h4", "li"):
                al = default_align if node.tag not in ("td", "th") else (node.style().get("text-align") or default_align)
                self.paragraph(container, ch, al, fmt)
            elif tag == "div":
                self.blocks(container, ch, default_align, fmt)
            elif tag in ("ol", "ul"):
                n = 0
                for li in ch.children:
                    if isinstance(li, Node) and li.tag == "li":
                        n += 1
                        p = self.paragraph(container, li, default_align, fmt, prefix=f"{n}.\t" if tag == "ol" else "•\t")
                        p.paragraph_format.left_indent = Pt(27)
                        p.paragraph_format.first_line_indent = Pt(-18)
                        p.paragraph_format.tab_stops.add_tab_stop(Pt(27))
            elif tag == "table":
                self.table(container, ch)
            elif tag == "hr":
                if "page-break" in str(ch.attrs.get("style") or ""):
                    container.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
                else:
                    _bottom_rule(container.add_paragraph())
        flush()


def apply_typography(doc, typo: Typography) -> None:
    normal = doc.styles["Normal"]
    normal.font.name = typo.font
    normal.font.size = Pt(typo.font_size)
    rpr = normal.element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = OxmlElement("w:rFonts")
        rpr.append(rfonts)
    for k in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
        rfonts.set(qn(k), typo.font)
    pf = normal.paragraph_format
    pf.space_before = Pt(0)
    pf.space_after = Pt(0)
    pf.line_spacing_rule = WD_LINE_SPACING.MULTIPLE
    pf.line_spacing = typo.line_spacing
    for name in ("Table Grid",):
        try:
            doc.styles[name].font.name = typo.font
        except KeyError:
            pass


def setup_page(doc, typo: Typography) -> None:
    for s in doc.sections:
        s.orientation = WD_ORIENT.PORTRAIT
        s.page_width, s.page_height = Mm(210), Mm(297)
        for side in ("left_margin", "right_margin", "top_margin", "bottom_margin"):
            setattr(s, side, Mm(typo.margin_mm))
        s.header_distance = Mm(8)
        s.footer_distance = Mm(8)


def new_document(typo: Typography):
    doc = Document()
    apply_typography(doc, typo)
    setup_page(doc, typo)
    body = doc.element.body
    for p in list(body.iterchildren(qn("w:p"))):            # the default template's empty first paragraph
        body.remove(p)
    return doc


def write_html(container, html: str, typo: Typography) -> None:
    Builder(container, typo).blocks(container, parse(html))


def html_to_docx(html: str, typo: Typography | None = None):
    typo = typo or Typography()
    doc = new_document(typo)
    write_html(doc, html, typo)
    if not doc.paragraphs and not doc.tables:
        doc.add_paragraph()
    return doc


def to_bytes(doc) -> bytes:
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def html_to_docx_bytes(html: str, typo: Typography | None = None) -> bytes:
    return to_bytes(html_to_docx(html, typo))


def content_width_emu(doc) -> int:
    s = doc.sections[0]
    return int(s.page_width - s.left_margin - s.right_margin)


def add_letterhead_images(doc, header_img: bytes | None, footer_img: bytes | None) -> None:
    """A per-company letterhead as real page header/footer images, repeated on every page (injectDocxLetterhead)."""
    width = Emu(content_width_emu(doc))
    for section in doc.sections:
        for part, img in ((section.header, header_img), (section.footer, footer_img)):
            if not img:
                continue
            part.is_linked_to_previous = False
            p = part.paragraphs[0] if part.paragraphs else part.add_paragraph()
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_after = Pt(0)
            p.add_run().add_picture(io.BytesIO(img), width=width)


def _p_text(p) -> str:
    out = []
    for r in p.iter(qn("w:r")):
        for el in r:
            if el.tag == qn("w:t"):
                out.append(el.text or "")
            elif el.tag == qn("w:tab"):
                out.append("\t")
            elif el.tag in (qn("w:br"), qn("w:cr")):
                out.append("\n")
    return "".join(out)


def docx_text(doc) -> str:
    """Every paragraph and table cell of a document's body, in order (for review, diff and tests)."""
    out = []
    body = doc.element.body
    for el in body.iterchildren():
        if el.tag == qn("w:p"):
            out.append(_p_text(el))
        elif el.tag == qn("w:tbl"):
            for tc in el.iter(qn("w:tc")):
                for p in tc.iter(qn("w:p")):
                    out.append(_p_text(p))
    return "\n".join(out)


def docx_bytes_text(data: bytes) -> str:
    return docx_text(Document(io.BytesIO(data)))
