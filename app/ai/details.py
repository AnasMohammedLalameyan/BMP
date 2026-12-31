"""Details of a decision that the rules (app/updates/reader.py) could not find in the minutes: read by the model, and kept only when the words
it quotes are in the text and say the same. The model is never asked for a detail the rules have found, and nothing here is saved."""
from __future__ import annotations

import re

from ..updates import reader
from .llm import invoke_structured
from .masking import mask, unmask
from .schemas import DetailsFound
from .settings import AiSettings
from .suggest import prompt

LIMIT = 24000                                                    # characters of minutes in one request


def _agrees(f: dict, value: str, quote: str) -> str | None:
    """The value as the form takes it, if the quote really gives it."""
    if f["type"] == "date":
        d = reader.day(value)
        return d if d and any(reader.day(m[0]) == d for m in re.finditer(reader.DATE, quote, re.I)) else None
    if f["type"] in ("int", "decimal"):
        said = {reader.money(m[1], m[2]) for m in re.finditer(rf"({reader.NUMBER}){reader.UNIT}", quote, re.I)}
        m = re.search(rf"({reader.NUMBER}){reader.UNIT}", value, re.I)
        n = reader.money(m[1], m[2]) if m else None
        return n if n in said else None
    if f["type"] == "select":
        o = next((o for o in f["options"] if o[0] and reader.flat(o[1]) == reader.flat(value)), None)
        if o is None:
            return None
        named = f["name"].endswith("_id")                        # a person or a committee has to be named; a kind can be worded otherwise
        return o[0] if not named or reader._where(o[1].split(" (")[0].split(",")[0], quote) else None
    return value.strip() if reader.flat(value) and reader.flat(value) in reader.flat(quote) else None


def find(s: AiSettings, wanted: list[dict], *, meta: dict | None = None) -> dict[str, dict]:
    """wanted: [{key, label, text, fields (only the missing ones)}] -> {key: {"values": {...}, "quotes": [...]}}"""
    mapping, parts, size, sent = {}, [], 0, []
    for w in wanted:
        text = mask(w["text"], mapping)[0]
        if size + len(text) > LIMIT:
            break
        size += len(text)
        asks = "\n".join(f"- {f['name']}: {f['label']}" + (f" (one of: {'; '.join(o[1] for o in f['options'] if o[0])})" if f["type"] == "select" else "") for f in w["fields"])
        sent.append((w, text))
        parts.append(f"=== Change {len(sent)}: {w['label']} ===\nDetails wanted:\n{asks}\nText:\n{text}")
    if not sent:
        return {}
    got = invoke_structured(s, "extract", prompt("record_details_v1.txt"), "\n\n".join(parts), DetailsFound, meta=meta or {})
    out: dict[str, dict] = {}
    squash = lambda t: re.sub(r"\s+", " ", t or "").strip(" “”\"").lower()                     # noqa: E731
    for d in got.details:
        if not 1 <= d.change <= len(sent):
            continue
        w, text = sent[d.change - 1]
        f = next((f for f in w["fields"] if f["name"] == d.field), None)
        if f is None or f["type"] in ("multi", "check") or len(squash(d.source_quote)) < 6 or squash(d.source_quote) not in squash(text):
            continue
        quote = unmask(d.source_quote, mapping)
        value = _agrees(f, unmask(d.value, mapping), quote)
        if value:
            e = out.setdefault(w["key"], {"values": {}, "quotes": []})
            e["values"].setdefault(f["name"], value)
            if quote not in e["quotes"]:
                e["quotes"].append(quote)
    return out
