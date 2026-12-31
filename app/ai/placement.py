"""AI for private placements: read a valuation report or resolution, turn a description into form values, draft a covering
message, and answer a question about one issue. Nothing here saves or sends anything.

The model only reads and words. Code decides what is shown: every value must stand in a quote that is really in the document,
figures are parsed by fixed rules, and an answer may not contain a figure that is not in what it cites. Allottees are never sent."""
from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import Optional

from pydantic import create_model

from ..drafting.fmt import fmt_date
from ..placement.compliance import PAN_PATTERN, inr
from ..errors import ApiError
from .llm import invoke_structured
from .masking import mask, unmask
from .qa import DECLINED, STATUTE_NOTE, _quote_in
from .schemas import AskAnswer, Found, NoticeCover
from .settings import AiSettings
from .suggest import _alnum, normalize_date, pieces, prompt, verify_quote

MAX_PIECES = 6                     # of a document, each read twice: 12 calls at most, under the limit for one minute

# field of core.private_placement -> (label, kind)
FIELDS = {
    "security_type": ("Type of security", "security"), "number_of_securities": ("Number of securities", "count"),
    "face_value": ("Face value per security (₹)", "money"), "issue_price": ("Issue price per security (₹)", "money"),
    "premium": ("Premium per security (₹)", "money"), "total_amount": ("Total amount (₹)", "money"),
    "identified_persons": ("Number of persons identified", "count"), "offer_validity_days": ("Offer open for (days)", "count"),
    "security_terms": ("Terms of the security", "text"),
    "board_meeting_date": ("Board Meeting held on", "date"), "special_resolution_date": ("Special resolution passed on", "date"),
    "valuer_name": ("Registered valuer", "text"), "valuer_ibbi_no": ("IBBI registration no.", "code"),
    "valuer_member_body": ("Valuers' organisation", "text"), "valuer_membership_no": ("Membership no.", "code"),
    "valuer_pan": ("PAN of the valuer", "pan"), "valuer_email": ("E-mail of the valuer", "email"), "valuer_mobile": ("Mobile of the valuer", "phone"),
    "valuation_method": ("Valuation method", "text"), "valuation_report_date": ("Date of the report", "date"),
    "valuation_relevant_date": ("Relevant date", "date"), "value_per_security": ("Value per security (₹)", "money"),
    "valuer_udin": ("UDIN", "code"), "valuer_udin_issued_on": ("UDIN issued on", "date"),
    "bank_account_no": ("Account number", "account"), "bank_name": ("Bank", "text"), "bank_branch": ("Branch", "text"), "bank_ifsc": ("IFSC", "ifsc"),
}
DESCRIBED = {"start_date": ("Start date", "date"), **FIELDS}
Extraction = create_model("PlacementExtraction", **{k: (Optional[Found], None) for k in FIELDS})
Description = create_model("PlacementDescription", **{k: (Optional[Found], None) for k in DESCRIBED})


# ---- values by fixed rules ------------------------------------------------------------------------------
_FIGURE = re.compile(r"(?<![\w.,])(?:rs\.?\s*|inr\s*|₹\s*)?(\d[\d,]*(?:\.\d+)?)(?:\s*(lakhs?|lacs?|crores?|cr)\b)?(?![\d.]*\d)", re.I)
_SCALE = {"l": 10 ** 5, "c": 10 ** 7}


def figures(text: str) -> list[Decimal]:
    """Every figure in the text, lakh and crore worked out: 'Rs. 2.5 crore' -> 25000000."""
    out = []
    for m in _FIGURE.finditer(text or ""):
        try:
            out.append(Decimal(m[1].replace(",", "")) * (_SCALE[m[2][0].lower()] if m[2] else 1))
        except InvalidOperation:
            pass
    return out


_DATE = re.compile(r"\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?[A-Za-z]{3,9}\.?,?\s+\d{4}"
                   r"|[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}")


def dates(text: str) -> list[str]:
    return [d for m in _DATE.finditer(text or "") if (d := normalize_date(m[0]))]


SECURITIES = ((r"non[\s-]*convertible\s+deb|\bncds?\b", "Non-Convertible Debentures (NCD)"), (r"optionally\s+convertible\s+deb|\bocds?\b", "Optionally Convertible Debentures (OCD)"),
              (r"compulsorily\s+convertible\s+deb|\bccds?\b", "Compulsorily Convertible Debentures (CCD)"), (r"preference|\bccps\b", "Preference Shares (CCPS)"),
              (r"warrants?\b", "Warrants"), (r"equity", "Equity Shares"))


def security(text: str) -> str | None:
    """One kind of security, or None when the words name none or more than one."""
    found = {label for rx, label in SECURITIES if re.search(rx, text or "", re.I)}
    return found.pop() if len(found) == 1 else None


def _plain(n: Decimal) -> str:
    return format(n.normalize(), "f")


def normalise(kind: str, value: str) -> str | None:
    v = re.sub(r"\s+", " ", value or "").strip()
    if not v:
        return None
    if kind in ("count", "money"):
        found = figures(re.sub(r"\([^)]*\)", " ", v))                                   # "10,000 (Ten Thousand)"
        if len(found) != 1 or (kind == "count" and found[0] != int(found[0])) or found[0] >= 10 ** 15:
            return None
        return _plain(found[0])
    if kind == "date":
        found = dates(v)
        return found[0] if len(set(found)) == 1 else None
    if kind == "security":
        return security(v)
    squeezed = re.sub(r"\s+", "", v)
    if kind == "pan":
        return squeezed.upper() if re.match(PAN_PATTERN, squeezed.upper()) else None
    if kind == "ifsc":
        return squeezed.upper() if re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", squeezed.upper()) else None
    if kind == "email":
        return squeezed if re.fullmatch(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}", squeezed) else None
    if kind == "phone":
        return v if 10 <= len(re.sub(r"\D", "", v)) <= 13 else None
    if kind == "account":
        digits = re.sub(r"[\s-]", "", v)
        return digits if re.fullmatch(r"\d{8,20}", digits) else None
    if "[" in v:                                                                       # a placeholder that is not ours to restore
        return None
    return v[:60] if kind == "code" else v[:1000]


def stands_in(kind: str, value: str, quote: str) -> bool:
    """Is this very value in its quote?"""
    if kind in ("count", "money"):
        return Decimal(value) in figures(quote)
    if kind == "date":
        return value in dates(quote)
    if kind == "security":
        return security(quote) == value
    return _alnum(value) in _alnum(quote)


def _collect(fields: dict, passes: list[list], pages: list[str], mapping: dict, ocr: set, current: dict) -> list[dict]:
    out = []
    for key, (label, kind) in fields.items():
        seen: dict[str, dict] = {}
        for n, results in enumerate(passes):
            for r in results:
                f = getattr(r, key)
                page = f and verify_quote(f.source_quote, f.page, pages, ocr)
                value = page and normalise(kind, unmask(f.value, mapping))
                if not value:
                    continue
                quote = unmask(f.source_quote, mapping)
                hit = seen.setdefault(value, {"passes": set(), "quote": quote, "page": page, "stands": False})
                hit["passes"].add(n)
                if not hit["stands"] and stands_in(kind, value, quote):
                    hit.update(quote=quote, page=page, stands=True)
        if not seen:
            continue
        ranked = sorted(seen.items(), key=lambda kv: (kv[1]["stands"], len(kv[1]["passes"])), reverse=True)
        value, hit = ranked[0]
        others = [v for v, h in ranked[1:] if h["stands"]]
        cur = _shown(kind, current.get(key))
        out.append({"key": key, "label": label, "proposed": value, "current": cur, "quote": hit["quote"], "page": hit["page"], "ocr": hit["page"] in ocr,
                    "tier": "unverified" if not hit["stands"] else "high" if len(passes) > 1 and len(hit["passes"]) == len(passes) and hit["page"] not in ocr and not others else "check",
                    "others": others[:3], "same": cur == value, "conflict": bool(cur) and _alnum(cur) != _alnum(value)})
    return out


def _shown(kind: str, v) -> str:
    if v is None or v == "":
        return ""
    return _plain(Decimal(v)) if kind in ("count", "money") else v.isoformat() if hasattr(v, "isoformat") else str(v)


# ---- a document -----------------------------------------------------------------------------------------
_TELLING = [re.compile(x, re.I) for x in (r"registered valuer", r"ibbi", r"udin", r"relevant date|valuation date", r"fair value|value per", r"discounted cash|net asset value|valuation method",
            r"face value|nominal", r"issue price|premium", r"private placement|preferential", r"resolved that", r"allot", r"terms and conditions|pari passu|conversion|redemption",
            r"ifsc|account n", r"membership n", r"conclusion|opinion", r"aggregat|not exceeding")]


def _score(text: str) -> int:
    return sum(bool(rx.search(text)) for rx in _TELLING)


def choose_pages(pages: list[str], max_tokens: int) -> list[int]:
    """The pages to read (from 1): all when they fit, otherwise the first and those that speak most of the issue."""
    room = MAX_PIECES * max(800, max_tokens * 4 - 1200)
    if sum(len(p) + 30 for p in pages) <= room * 0.8:                                    # pieces do not fill up exactly
        return [n for n, p in enumerate(pages, 1) if p.strip()]
    score = {n: _score(p) for n, p in enumerate(pages, 1) if p.strip()}
    out, used = [], 0
    for n in sorted(score, key=lambda n: (n != 1, -score[n], n)):
        size = len(pages[n - 1]) + 30
        if used + size <= room * 0.8 or not out:
            out.append(n)
            used += size
    return sorted(out)


def suggest(s: AiSettings, pages: list[str], current: dict, *, ocr_pages: set | None = None, meta: dict | None = None) -> dict:
    ocr, mapping = set(ocr_pages or ()), {}
    chosen = choose_pages(pages, s.max_input_tokens)
    masked = [mask(p, mapping)[0] if n in chosen else "" for n, p in enumerate(pages, 1)]
    parts = sorted(pieces(masked, s.max_input_tokens, set(chosen))[:MAX_PIECES], key=_score, reverse=True)      # the most telling first
    passes, read, limited = [[], []], set(), False
    try:
        for done, name in zip(passes, ("extract_placement_v1.txt", "extract_placement_v1_second.txt")):
            for part in parts:
                done.append(invoke_structured(s, "extract", prompt(name), part, Extraction, meta=meta))
                read |= {int(n) for n in re.findall(r"^=== Page (\d+) ===$", part, re.M)}
    except ApiError as e:                                                                  # the service's limit was reached part-way: keep what was read
        if e.code != "ai_rate_limited" or not passes[0]:
            raise
        limited = True
    chosen = sorted(read)
    return {"fields": _collect(FIELDS, passes, masked, mapping, ocr, current), "agenda": [], "pages": len([p for p in pages if p.strip()]), "pages_read": chosen, "limited": limited, "ocr_pages": sorted(ocr & set(chosen))}


# ---- a description --------------------------------------------------------------------------------------
def describe(s: AiSettings, text: str, *, meta: dict | None = None) -> list[dict]:
    """Values the person's own words contain. One that is not there word for word is left out."""
    masked, mapping = mask(text[:2000])
    out = invoke_structured(s, "extract", prompt("describe_placement_v1.txt"), f"=== Page 1 ===\n{masked}", Description, meta=meta)
    return [{k: f[k] for k in ("key", "label", "proposed")} for f in _collect(DESCRIBED, [[out]], [masked], mapping, set(), {}) if f["tier"] != "unverified"]


# ---- a question -----------------------------------------------------------------------------------------
def facts(d: dict, findings: list[dict]) -> list[dict]:
    """What is recorded about the issue, in passages. Left out: names of allottees, contact details, PAN and bank account numbers."""
    p, day = d["placement"], lambda v: fmt_date(v) if v else "not recorded"               # noqa: E731
    figure = lambda v: "not recorded" if v is None else f"{v:,}" if isinstance(v, int) else inr(v)        # noqa: E731
    a, c = d["allottees"], d["capital"]
    terms = [("Security", p["security_type"]), ("Status", p["status"]), ("Started", day(p["start_date"])), ("Target completion", day(p["due_date"])),
             ("Number of securities", figure(p["number_of_securities"])), ("Face value", figure(p["face_value"])), ("Premium", figure(p["premium"])),
             ("Issue price", figure(p["issue_price"])), ("Total amount", figure(p["total_amount"])), ("Consideration", p["consideration_type"]),
             ("Offer open for (days)", figure(p["offer_validity_days"])), ("Terms of the security", p["security_terms"] or "not recorded")]
    value = [("Registered valuer", p["valuer_name"] or "not recorded"), ("Method", p["valuation_method"] or "not recorded"), ("Report dated", day(p["valuation_report_date"])),
             ("Relevant date", day(p["valuation_relevant_date"])), ("Value per security", figure(p["value_per_security"]))]
    capital = [(f"{r['cls'].title()} shares", f"authorised {r['authorised_shares']:,}, before the issue {r['before_shares']:,}, after the issue {r['after_shares']:,}") for r in c["classes"]]
    people = [("Allottees listed", figure(a["listed"])), ("Counted towards the limit of 200", figure(a["counted"])), ("Securities taken", figure(a["securities"])),
              ("Amount payable", inr(a["payable"])), ("Amount received", inr(a["received"])), ("Without PAN", figure(a["without_pan"])), ("Non-resident", figure(a["non_resident"]))]
    steps = [(f"Step {s['number']} {s['title']}".replace("Step  ", ""), f"{s['status'].replace('_', ' ')}, due {day(s['due_date'])}" + (f", {s['date_label']} on {day(s['date'])}" if s["date"] else "")
              + (", overdue" if s["is_overdue"] else "")) for s in d["steps"]]
    papers = [(f"Required document {r['sr_no']}, {r['description'].splitlines()[0].rstrip(':')[:90]}", r["status"]) for r in d["required_documents"]]
    checks = [(f"{f['title']} ({f['ref']})", f"{ {'fail': 'FAILS', 'warn': 'to be checked', 'pass': 'passes', 'note': 'for information'}[f['level']]}. {f['detail']}") for f in findings]
    group = lambda title, rows: {"title": title, "text": "\n".join(f"{k}: {v}" for k, v in rows)}            # noqa: E731
    return [g for g in (group("Details", terms), group("Valuation", value), group("Share capital", capital), group("Allottees", people),
                        group("Checklist", steps), group("Required documents", papers), group("Compliance check", checks)) if g["text"]]


def _numbers(text: str) -> set[str]:
    return {re.sub(r"\D", "", n).lstrip("0") or "0" for n in re.findall(r"\d[\d,]*", re.sub(r"\.0+\b", "", text))}


def ask(s: AiSettings, question: str, passages: list[dict], library: list[dict], *, documents: list[dict] = (), prompt_name: str = "ask_placement_v1.txt", hide=mask,
        nothing: str | None = None, meta: dict | None = None) -> dict:
    """passages: what is recorded; documents: passages of files ({title, text}); hide: what masks the text."""
    masked_q, mapping = hide(question)
    known, blocks = {}, []
    for i, p in enumerate(passages, 1):
        known[f"f{i}"] = (p["title"], hide(p["text"], mapping)[0], "company")
        blocks.append(f"[f{i}] {hide(p['title'], mapping)[0]}\n{known[f'f{i}'][1]}")
    for i, p in enumerate(documents, 1):
        known[f"d{i}"] = (p["title"], hide(p["text"], mapping)[0], "document")
        blocks.append(f"[d{i}] {hide(p['title'], mapping)[0]}\n{known[f'd{i}'][1]}")
    for i, p in enumerate(library, 1):
        known[f"c{i}"] = (f"Library: {p['meta'].get('section_ref', '')}", hide(p["text"], mapping)[0], "library")
        blocks.append(f"[c{i}] {known[f'c{i}'][0]}\n{known[f'c{i}'][1]}")
    out = invoke_structured(s, "chat", prompt(prompt_name), f"Question: {masked_q}\n\nFacts:\n" + "\n\n".join(blocks), AskAnswer, meta=meta)
    claims, dropped = [], False
    for c in [] if out.insufficient else out.claims:
        where, text, source = known.get(c.chunk_id, (None, "", ""))
        # quoted words must be there, and the sentence may not bring in a figure of its own
        if where is None or not c.text.strip() or not _quote_in(c.quote, text) or _numbers(c.text) - _numbers(text) - _numbers(where) - _numbers(masked_q):
            dropped = True
            continue
        claims.append({"text": unmask(c.text.strip(), mapping), "citation": where, "quote": unmask(c.quote.strip(), mapping), "source": source})
    if not claims:
        return {"declined": True, "answer": [], "note": None, "message": nothing or (DECLINED if library else "I could not find this in what is recorded about the issue.")}
    notes = [dropped and "Part of the answer could not be confirmed from the record and was left out, so this may be incomplete.",
             any(c["source"] == "library" for c in claims) and STATUTE_NOTE]
    return {"declined": False, "message": None, "answer": claims, "note": " ".join(n for n in notes if n) or None}


# ---- a covering message -----------------------------------------------------------------------------------
# kind -> (label, who receives it and what for: all the model is told, subject, wording used when the model's is not fit)
MESSAGES = {
    "offer": ("To an allottee, with the offer letter", "to a person who is offered the securities. It says that the offer letter and application form are attached and asks them to read these before deciding",
              "Private placement offer cum application letter", "Please find attached the private placement offer cum application letter. Kindly read it before you decide whether to apply. Please write to us if you have any questions."),
    "allotment": ("To an allottee, after allotment", "to a person who applied for the securities. It informs them that the securities have been allotted to them",
                  "Allotment of securities", "We are pleased to inform you that the securities you applied for have been allotted to you. Please write to us if you have any questions."),
    "directors": ("To the directors, with the papers to approve", "to a director of the company. It asks them to go through the attached papers of the issue before the Board Meeting",
                  "Papers for the private placement", "Please find attached the papers of the proposed private placement for your review before the Board Meeting. Please let us know if anything needs to be corrected."),
    "valuer": ("To the registered valuer", "to a registered valuer. It asks them to carry out the valuation of the securities and to say what more they need; the information available is attached",
               "Valuation of securities for a private placement", "We request you to value the securities proposed to be issued by the company. The information available with us is attached. Please let us know what else you need."),
}


def message(s: AiSettings, kind: str, d: dict, *, meta: dict | None = None) -> dict:
    """The model is told only who receives it and what for. Names, dates and figures are added by code."""
    label, purpose, subject, standard = MESSAGES[kind]
    p, company = d["placement"], d["company"]["name"]
    out = invoke_structured(s, "chat", prompt("message_placement_v1.txt"), f"The message goes {purpose}.", NoticeCover, meta=meta)
    text = re.sub(r"^\s*Dear [^\n,]*,?\s*", "", out.cover.strip()).strip()
    fit = 20 <= len(text) <= 1200 and not re.search(r"[\[\]{}₹\d]|https?:|guarantee|assured return", text, re.I)
    rows = [("Company", company), ("Security", p["security_type"])]
    if kind in ("offer", "directors"):
        rows += [("Issue price per security", p["issue_price"] is not None and inr(p["issue_price"])), ("Date of the offer", p["offer_letter_date"] and fmt_date(p["offer_letter_date"])),
                 ("Offer open for", kind == "offer" and f"{p['offer_validity_days']} days")]
    if kind == "allotment":
        rows += [("Date of allotment", p["allotment_date"] and fmt_date(p["allotment_date"]))]
    if kind == "valuer":
        rows += [("Number of securities", p["number_of_securities"] and f"{p['number_of_securities']:,}")]
    body = "\n".join(f"{k}: {v}" for k, v in rows if v)
    return {"kind": kind, "subject": f"{subject} - {company}", "standard": not fit,
            "text": f"Dear {{recipient_name}},\n\n{text if fit else standard}\n\n{body}\n\nRegards,\nFor {company}"}
