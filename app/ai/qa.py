"""Capability 4: answer a question from retrieved passages, with checked citations. Code, not the model, decides what is
shown: a claim survives only if it cites a passage that was really retrieved and quotes words that are really in it."""
from __future__ import annotations

import re

from .llm import invoke_structured
from .masking import mask, unmask
from .schemas import AskAnswer
from .settings import AiSettings
from .suggest import _alnum, _fuzzy_in, prompt

DECLINED = "I could not find this in the company's documents or the statute library."
STATUTE_NOTE = "Statute text can change: please check the current official text before relying on this."


def _squash(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip().casefold()


def _quote_in(quote: str, passage: str) -> bool:
    """Is the model's quote really from the passage? Case, spacing, punctuation and curly quotes are ignored, and a
    near match is accepted (the model may drop or change a word or two). Numbers and dates must match exactly: a
    quote whose figures are not in the passage is never accepted."""
    if len(_alnum(quote)) < 8:
        return False
    passage_numbers = set(re.findall(r"\d+", passage))
    if any(n not in passage_numbers for n in re.findall(r"\d+", quote)):
        return False
    return _alnum(quote) in _alnum(passage) or _fuzzy_in(quote, passage)


def answer(s: AiSettings, question: str, passages: list[dict], *, meta: dict | None = None) -> dict:
    if not passages:
        return {"declined": True, "message": DECLINED, "answer": [], "note": None}
    masked_q, mq = mask(question)
    labelled, mapping = {}, dict(mq)
    lines = []
    for i, p in enumerate(passages, 1):
        cid = f"c{i}"
        mtext, mm = mask(p["text"])
        mapping.update(mm)
        labelled[cid] = (p, mtext)
        lines.append(f"[{cid}] {mtext}")
    out = invoke_structured(s, "chat", prompt("ask_v1.txt"), f"Question: {masked_q}\n\nPassages:\n" + "\n\n".join(lines),
                            AskAnswer, meta=meta)
    claims = []
    if not out.insufficient:
        for c in out.claims:
            hit = labelled.get(c.chunk_id)
            if hit is None or not _quote_in(c.quote, hit[1]):
                continue                                    # cited a passage that was not retrieved, or quoted words not in it
            if not c.text.strip():
                continue
            p = hit[0]["meta"]
            where = p["section_ref"] if p["source"] == "library" else (f"{p['filename']}, page {p['page']}")
            if p["source"] == "library":
                where = f"Library: {where}"
            claims.append({"text": unmask(c.text.strip(), mapping), "citation": where, "quote": unmask(c.quote.strip(), mapping),
                           "source": p["source"]})
    if not claims:
        return {"declined": True, "message": DECLINED, "answer": [], "note": None}
    return {"declined": False, "message": None, "answer": claims,
            "note": STATUTE_NOTE if any(c["source"] == "library" for c in claims) else None}


# ---------------------------------------------------------------- answering from the relevant document

def pick_documents(passages: list[dict], docs: list[dict], limit: int = 2, margin: float = 0.08) -> list[dict]:
    """The stored documents the best-matching passages come from: the closest one, and a second only if nearly as close.
    `docs` are this company's documents ({id, filename, storage_path, updated_at}); of several files with the same
    name the newest is used."""
    best: dict[str, float] = {}
    for p in passages:
        meta = p["meta"]
        if meta.get("source") != "company":
            continue
        name = meta.get("filename")
        if name not in best or p["distance"] < best[name]:
            best[name] = p["distance"]
    ranked = sorted(best.items(), key=lambda kv: kv[1])
    chosen = []
    for name, dist in ranked:
        if chosen and (len(chosen) >= limit or dist > ranked[0][1] + margin):
            break
        same = [d for d in docs if d["filename"] == name]
        if same:
            chosen.append(max(same, key=lambda d: str(d.get("updated_at") or "")))
    return chosen


def _document_text(doc: dict, room: int) -> str:
    """The whole document if it fits in `room` characters; otherwise only the passages of it that matched the question."""
    full = "\n".join(f"=== Page {n} ===\n{t.strip()}" for n, t in enumerate(doc["pages"], 1))
    if len(full) <= room:
        return full
    return "\n\n".join(doc.get("hits") or [])[:room]


def _locate(quote: str, docs: list[dict], prefer: dict | None = None) -> tuple[dict, int] | None:
    """The document and page a quote really comes from (a near match is enough), looking in `prefer` first."""
    if len(_alnum(quote)) < 8:
        return None
    for d in ([prefer] if prefer else []) + docs:
        for n, page in enumerate(d["pages"], 1):
            if _quote_in(quote, page):
                return d, n
    return None


def answer_from_documents(s: AiSettings, question: str, docs: list[dict], library: list[dict], *,
                          meta: dict | None = None) -> dict:
    """Give the model the relevant document(s) in full and let it reason; the answer is still cited. docs are
    {filename, pages, hits}; library are statute passages. A quote that can be found in the document is shown with its
    page; a claim the model reasoned out (no matching quote) is kept but marked as inferred."""
    masked_q, mapping = mask(question)
    room = max(12000, s.max_input_tokens * 4)                 # characters for all documents together
    labelled: dict[str, tuple] = {}
    blocks = []
    for i, d in enumerate(docs, 1):
        cid = f"d{i}"
        body, mm = mask(_document_text(d, room))
        room = max(2000, room - len(body))
        mapping.update(mm)
        labelled[cid] = ("doc", d)
        blocks.append(f'[{cid}] Company document "{d["filename"]}"\n{body}')
    for j, p in enumerate(library, 1):
        cid = f"c{j}"
        mtext, mm = mask(p["text"])
        mapping.update(mm)
        labelled[cid] = ("lib", p)
        blocks.append(f"[{cid}] Statute library: {p['meta'].get('section_ref', '')}\n{mtext}")
    out = invoke_structured(s, "chat", prompt("ask_v2.txt"), f"Question: {masked_q}\n\nPassages:\n" + "\n\n".join(blocks),
                            AskAnswer, meta=meta)
    claims = []
    if not out.insufficient:
        for c in out.claims:
            text = unmask(c.text.strip(), mapping)
            if not text:
                continue
            quote = unmask(c.quote.strip(), mapping)
            kind, ref = labelled.get(c.chunk_id, (None, None))
            if kind == "lib":
                claims.append({"text": text, "citation": f"Library: {ref['meta'].get('section_ref', '')}", "quote": quote,
                               "source": "library"})
                continue
            found = _locate(quote, docs, ref)
            if found:
                d, page = found
                claims.append({"text": text, "citation": f"{d['filename']}, page {page}", "quote": quote, "source": "company"})
            else:                                             # reasoned from the document rather than quoted from it
                d = ref or (docs[0] if len(docs) == 1 else None)
                claims.append({"text": text, "citation": (d["filename"] if d else "company documents") + " (inferred)",
                               "quote": "", "source": "company"})
    if not claims:
        return {"declined": True, "message": DECLINED, "answer": [], "note": None}
    return {"declined": False, "message": None, "answer": claims,
            "note": STATUTE_NOTE if any(c["source"] == "library" for c in claims) else None}
