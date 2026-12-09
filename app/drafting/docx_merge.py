"""Copying Word content between documents: a letterhead's header and footer (injectDocxLetterhead / the client's
verbatim transplant of a .docx letterhead) and whole documents appended one after another (the Board Meeting pack).

Images and other related parts referenced from copied XML (r:embed, r:id, r:link) are re-linked into the target.
"""
from __future__ import annotations

import copy
import io

from docx import Document
from docx.enum.section import WD_SECTION
from docx.oxml.ns import qn

_REL_ATTRS = (qn("r:embed"), qn("r:id"), qn("r:link"), qn("r:pict"))


def _relink(el, src_part, dst_part) -> None:
    for node in el.iter():
        for attr in _REL_ATTRS:
            rid = node.get(attr)
            if not rid or rid not in src_part.rels:
                continue
            rel = src_part.rels[rid]
            if rel.is_external:
                new = dst_part.relate_to(rel.target_ref, rel.reltype, is_external=True)
            else:
                new = dst_part.relate_to(rel.target_part, rel.reltype)
            node.set(attr, new)


def _copy_story(src_story, dst_story) -> None:
    dst_el = dst_story._element
    for child in list(dst_el):
        dst_el.remove(child)
    for child in src_story._element:
        new = copy.deepcopy(child)
        _relink(new, src_story.part, dst_story.part)
        dst_el.append(new)


def copy_header_footer(src_doc, dst_doc, sections=None) -> bool:
    """Put the first section's header and footer of src_doc on every (or the given) section of dst_doc."""
    s0 = src_doc.sections[0]
    copied = False
    for section in sections if sections is not None else dst_doc.sections:
        for src_story, dst_story in ((s0.header, section.header), (s0.footer, section.footer)):
            if src_story.is_linked_to_previous:
                continue
            dst_story.is_linked_to_previous = False
            _copy_story(src_story, dst_story)
            copied = True
        try:
            section.header_distance, section.footer_distance = s0.header_distance, s0.footer_distance
            section.top_margin = max(section.top_margin, s0.top_margin)
            section.bottom_margin = max(section.bottom_margin, s0.bottom_margin)
        except (TypeError, ValueError):
            pass
    return copied


def letterhead_from_docx(data: bytes) -> tuple[bytes | None, bytes | None]:
    """The largest image in an uploaded letterhead's header and in its footer (for a preview thumbnail)."""
    doc = Document(io.BytesIO(data))
    out = []
    for story in (doc.sections[0].header, doc.sections[0].footer):
        best = None
        for rel in story.part.rels.values():
            if "image" in rel.reltype and not rel.is_external:
                blob = rel.target_part.blob
                if best is None or len(blob) > len(best):
                    best = blob
        out.append(best)
    return out[0], out[1]


def append_document(master, src) -> None:
    """Append src's body to master as a new section (new page) that keeps src's own header and footer."""
    new_section = master.add_section(WD_SECTION.NEW_PAGE)
    s0 = src.sections[0]
    for attr in ("page_width", "page_height", "left_margin", "right_margin", "top_margin", "bottom_margin",
                 "header_distance", "footer_distance"):
        try:
            setattr(new_section, attr, getattr(s0, attr))
        except (TypeError, ValueError):
            pass
    for src_story, dst_story in ((s0.header, new_section.header), (s0.footer, new_section.footer)):
        dst_story.is_linked_to_previous = False
        if src_story.is_linked_to_previous:
            for child in list(dst_story._element):
                dst_story._element.remove(child)
            dst_story._element.append(copy.deepcopy(master.element.body.makeelement(qn("w:p"), {})))
        else:
            _copy_story(src_story, dst_story)
    body = master.element.body
    sect_pr = body.find(qn("w:sectPr"))
    for child in src.element.body:
        if child.tag == qn("w:sectPr"):
            continue
        new = copy.deepcopy(child)
        _relink(new, src.part, master.part)
        sect_pr.addprevious(new)


def merge(docs: list[bytes]) -> bytes:
    if not docs:
        raise ValueError("Nothing to merge")
    master = Document(io.BytesIO(docs[0]))
    for data in docs[1:]:
        append_document(master, Document(io.BytesIO(data)))
    buf = io.BytesIO()
    master.save(buf)
    return buf.getvalue()
