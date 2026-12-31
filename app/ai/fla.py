"""AI for the FLA return: an answer to a question about one return, the lines of the financial statements that the fixed rules did not
find, and the covering words of an e-mail to the client. Nothing here saves or sends anything.

The model only recognises and words. Of a file that is read only the wording of its lines is sent, never an amount; a line that is
suggested must be in the file, and its figure is taken from there by code. In questions the names of investors and overseas companies
are replaced; the contact person, PAN, phone numbers, e-mail addresses and the text of the client's e-mails are never sent."""
from __future__ import annotations

import json
import re
from decimal import Decimal
from math import log
from pathlib import Path

from ..drafting.fmt import fmt_date
from ..errors import ApiError
from ..fla import form, service
from ..fla.checks import KEY_FIGURES
from ..fla.imports import INPUTS
from ..fla.records import norm
from ..fla.statements import KINDS, Statements, is_loss
from . import ipo, placement
from .llm import invoke_structured
from .schemas import LinePicks, NoticeCover
from .settings import AiSettings
from .suggest import _alnum, prompt

GUIDANCE = json.loads((Path(__file__).parent.parent / "fla" / "guidance.json").read_text(encoding="utf-8"))
PRIVATE = ("name", "pan", "contact", "phone", "mobile", "emailHead", "emailContact")        # of Section 1: only whether they are entered
MAX_PIECES, MAX_PARTIES, MAX_ADDED = 4, 15, 4


# ---- names -------------------------------------------------------------------------------------------------------
_WORD = re.compile(r"[a-z][a-z-]{2,}")
_stem = lambda w: re.sub(r"(ies|y)$", "i", w) if w.endswith(("ies", "y")) else w.rstrip("s")             # noqa: E731
_ENTRIES = {k: " ".join(g[p] for p in ("what", "calc", "how", "example", "avoid") if g.get(p)) for k, g in GUIDANCE.items()}
_WORDS = {k: ({_stem(w) for w in _WORD.findall(GUIDANCE[k]["title"].lower())}, {_stem(w) for w in _WORD.findall(text.lower())}) for k, text in _ENTRIES.items()}
_COMMON = set().union(*(a | b for a, b in _WORDS.values())) | {"global", "international", "limited", "group", "asia", "pacific", "first", "north", "south", "east", "west"}


def hider(parties: list[dict]):
    """What masks a text of this return: ipo.hide, and before it the names of the investors and overseas companies."""
    names, counts = [], {}
    for p in parties:
        if p["name"]:
            kind = "INVESTOR" if form.PARTIES[p["kind"]]["section"] == "s3" else "OVERSEAS"
            counts[kind] = counts.get(kind, 0) + 1
            names.append((p["name"], f"[{kind}_{counts[kind]}]"))
    names.sort(key=lambda x: -len(x[0]))
    firsts = [n.split()[0].strip(",.").lower() for n, _ in names]

    def hide(text: str, mapping: dict | None = None) -> tuple[str, dict]:
        question, mapping = mapping is None, {} if mapping is None else mapping
        for (name, ph), first in zip(names, firsts):
            forms = [r"\s+".join(map(re.escape, name.split()))]
            if question and len(first) >= 4 and firsts.count(first) == 1 and _stem(first) not in _COMMON:      # "Alpine" for "Alpine Capital GmbH"
                forms.append(re.escape(first))
            for rx in forms:
                text, n = re.subn(rf"(?<!\w){rx}(?!\w)", ph, text, flags=re.I)
                if n:
                    mapping[ph] = name
        return ipo.hide(text, mapping)
    return hide


# ---- a question ------------------------------------------------------------------------------------------------------
def money(v) -> str:
    """'1234567.5' -> '12,34,567.5'"""
    sign, whole, rest = re.fullmatch(r"(-?)(\d+)(\.\d+)?", form.plain(Decimal(v))).groups()
    if len(whole) > 3:
        whole = re.sub(r"\B(?=(\d\d)+$)", ",", whole[:-3]) + "," + whole[-3:]
    return f"{sign}{whole}{rest or ''}"


def _rows(y: int, rows: list[dict], values: dict, prefix: str = "", sources: dict | None = None, at: str = "", when: str = "at") -> list[str]:
    """Every row with a figure in it: 'label: at 31 March 2025: x; at 31 March 2026: y'. The date stands beside its figure, so an answer can give both."""
    out = []
    for r in rows:
        unit = "%" if "pct" in r else ""
        bits = [f"{word}: {money(values[k])}{unit}" for word, col in ((f"{when} 31 March {y - 1}", "amtPrev"), (f"{when} 31 March {y}", "amtCur"), (f"shares at 31 March {y - 1}", "shPrev"), (f"shares at 31 March {y}", "shCur"))
                if values.get(k := f"{prefix}{r['id']}.{col}") is not None]
        nil = not any(Decimal(values.get(f"{prefix}{r['id']}.{c}") or 0) for c in (*form.AMOUNTS, *form.SHARES))
        if bits and not (nil and re.match(r"(eq|pps)\d", r["id"])):                 # of the twelve kinds of investor, only those that hold something
            source = (sources or {}).get(f"{at}{prefix}{r['id']}.amtCur")
            out.append(f"{r['label']}: {'; '.join(bits)}" + (f" (the {y} figure was read from {source['from']})" if source else ""))
    return out


def facts(d: dict, letters: dict, papers: list[dict], files: list[dict], sources: dict) -> list[dict]:
    """What is recorded, in passages. d: service.detail. Names of investors are replaced later, by hider()."""
    r, w, day = d["return"], d["work"], lambda v: fmt_date(v) if v else "not recorded"                       # noqa: E731
    out, y, s1 = [], r["year_end"], r["particulars"]

    def add(title: str, rows: list) -> None:
        if rows := [x for x in rows if x]:
            out.append({"title": title, "text": "\n".join(rows)})
    left = d["days_left"]
    add("Return", [f"Financial year: {r['year']}", f"Current year: the year ended 31 March {y}", f"Previous year: the year ended 31 March {y - 1}", f"Status: {r['status']}",
                   f"Figures: {'unaudited (provisional)' if r['is_provisional'] else 'not marked as provisional'}", r["status"] != service.NOT_DUE and f"Due on: {day(d['due_on'])}",
                   left is not None and (f"Days left: {left}" if left >= 0 else f"Days late: {-left}"), r["filed_on"] and f"Filed on: {day(r['filed_on'])}",
                   f"Required fields filled: {w['percent']}%", r["notes"] and f"Notes: {' '.join(r['notes'].split())}"])
    add("Section 1, company details", [f"{f['label']}: " + (("entered" if s1.get(f["id"]) else "not entered") if f["id"] in PRIVATE else s1.get(f["id"]) or "not entered") for f in form.PARTICULARS])
    level = {"error": "To put right", "warning": "To check", "note": "Note"}
    counts = {k: sum(f["level"] == k for f in w["findings"]) for k in level}
    add("Checks", [f"Things to put right: {counts['error']}", f"Things to check: {counts['warning']}", *(f"{level[f['level']]}, Section {f['section'][1]}: {f['text']}" for f in w["findings"])])
    for b in form.SECTION2:
        add(f"Section 2, {b['title'].split('. ', 1)[1]}{'' if b.get('whole') else ' (₹ lakh)'}", _rows(y, b["rows"], w["values"], sources=sources, when="year ended" if b.get("flow") else "at"))
    for n, p in enumerate(d["parties"]):
        if n == MAX_PARTIES:
            out.append({"title": "Other investors", "text": f"{len(d['parties']) - n} more are in the return and are not given here."})
            break
        shape, mine, worked = form.PARTIES[p["kind"]], w["parties"][str(p["id"])], w["worked"].get(str(p["id"]), {})
        pct = lambda v: "not entered" if v is None else f"{money(round(v, 4))}%"                              # noqa: E731
        add(f"Section {shape['section'][1]}, {p['name'] or p['country']} (₹ lakh)", [
            f"{p['name'] or p['country']}: {shape['title'].split('. ', 1)[1]}", f"Country: {p['country'] or 'not entered'}", f"Holding: at 31 March {y - 1}: {pct(p['pct_prev'])}; at 31 March {y}: {pct(p['pct_cur'])}",
            *_rows(y, shape["rows"], mine, "cap.", sources, f"p{p['id']}:"), *(f"{k.split('.', 1)[1].rsplit('.', 1)[0]} at 31 March {y if k.endswith('Cur') else y - 1} was worked out as {how}" for k, how in worked.items())])
        if shape["accounts"]:
            add(f"Section 4, accounts of {p['name']} (in its own currency)", [f"Currency: {p['figures'].get('currency') or 'not entered'}", *_rows(y, shape["accounts"], mine, "acc.", sources, f"p{p['id']}:")])
    for sec, blocks in form.BLOCKS.items():
        for b in blocks:
            add(f"Section {sec[1]}, {b['title'].split('. ', 1)[1]} (₹ lakh)", _rows(y, b["rows"], w["values"], f"{b['id']}."))
        add(f"Section {sec[1]}, other answers", [f"{v['label']}: {r['figures'][k]}" for k, v in form.SINGLES.items() if v["section"] == sec and r["figures"].get(k)])
    ack, mails = next((p for p in papers if p["kind"] == "acknowledgement"), None), [p for p in papers if p["kind"] == "nil_email"]
    add("Letters and papers", [*(f"{x['title']}: " + (f"still blank: {', '.join(x['missing'])}" if x["missing"] else "every detail is filled in") for x in letters["letters"]),
                               f"RBI's acknowledgement: {'kept, dated ' + day(ack['dated']) if ack else 'not kept yet'}",
                               f"Client's e-mails saying that nothing is due: {', '.join(day(m['dated']) for m in mails) or 'none'}",
                               *(f"File read: {f['filename']}, {f['figures']} figures used" for f in files)])
    return out


def guidance(question: str, limit: int = 5) -> list[dict]:
    """The entries of the built-in guidance that speak of the question: by the number of an item, then by its words, the rare ones first."""
    q = question.lower()
    asked, codes = {_stem(w) for w in _WORD.findall(q)}, set(re.findall(r"(?<![\w.])\d\.\d(?:\.\d)?(?:\s?\(?[ab]\)?(?!\w))?", q))
    codes = {re.sub(r"[\s()]", "", c) for c in codes}
    rare = lambda w: log(len(_WORDS) / sum(w in a or w in b for a, b in _WORDS.values()))                     # noqa: E731
    score = {}
    for k, (title, text) in _WORDS.items():
        score[k] = sum(rare(w) * (3 if w in title else 1) for w in asked if w in title or w in text) + (20 if k in codes else 10 if k.split(":")[-1] in codes else 0)
    best = sorted((k for k in score if score[k] > 1), key=lambda k: -score[k])[:limit]
    return [{"title": f"Guidance: {GUIDANCE[k]['title']}", "text": _ENTRIES[k]} for k in best]


# whether a return is right, or a rule was broken, is for the firm to say
JUDGES = re.compile(r"\bbreach|\bviolat|\bcontraven|\bnon-?complian|\b(not|is|are|fully) complian|\breturn is (correct|accurate|incorrect|wrong)", re.I)


def ask(s: AiSettings, question: str, passages: list[dict], parties: list[dict], *, meta: dict | None = None) -> dict:
    nothing = "I could not find this in what is recorded about the return or in the guidance on the form."
    out = placement.ask(s, question, passages, [], documents=guidance(question), prompt_name="ask_fla_v1.txt", hide=hider(parties), nothing=nothing, meta=meta)
    kept = [a for a in out["answer"] if not JUDGES.search(a["text"])]
    if len(kept) == len(out["answer"]):
        return out
    note = "Whether the return is right, or a rule was broken, is for you to decide: that part of the answer was left out."
    return {**out, "answer": kept, "note": " ".join(n for n in (out["note"], note) if n)} if kept else {"declined": True, "answer": [], "note": None, "message": note}


# ---- lines the rules did not find ---------------------------------------------------------------------------------------
MEANS = {
    "1.1a": "paid-up equity (ordinary) share capital, an amount", "shares": "number of equity shares issued, a count", "1.1b": "preference shares that share in surplus profit, or instruments entirely equity in nature",
    "1.2": "all other preference share capital", "4.1": "reserves and surplus, or other equity, in total", "4.2": "balance of the profit and loss account within the reserves (retained earnings)",
    "3.1": "profit or loss before tax", "3.2": "profit or loss after tax for the year, without other comprehensive income", "3.3": "dividend paid or declared for the year", "3.4": "tax paid on that dividend",
    "revenue": "sales or revenue from operations, without other income", "exports": "sales to customers abroad, or earnings in foreign currency", "expenses": "total expenses of the year",
    "depreciation": "depreciation and amortisation of the year", "additions": "additions to fixed assets during the year", "imports": "value of imports, or spending in foreign currency",
    "6.1": "number of employees, a count and not a cost", "payable": "amount the company owes to its foreign parent or direct investor", "receivable": "amount its foreign parent or direct investor owes to the company"}
VAGUE = re.compile(r"(sub-?\s?)?totals?|others?|(opening|closing) balance|balance at the (beginning|end).*|less|add|nil", re.I)
SHARED = {"4.1", "4.2"}                                                      # may be one and the same line


def lines(s: AiSettings, st: Statements, picks: dict[str, list[str]], wanted: list[str], parties: list[dict], *, meta: dict | None = None) -> dict:
    """picks: what is chosen now; wanted: the inputs with nothing chosen. Only the wording of the lines is sent."""
    taken, hide, mapping, seen, listed = {x for ids in picks.values() for x in ids}, hider(parties), {}, set(), []
    for x in st.lines.values():
        key = (x["sheet"], norm(x["label"]))
        if x["made"] or x["id"] in taken or key in seen or VAGUE.fullmatch(x["label"].strip(" :.-")) or not any(Decimal(x[c] or 0) for c in ("cur", "prev")):
            continue
        seen.add(key)
        listed.append(x)
    sent = {f"L{n}": (x, hide(x["label"], mapping)[0]) for n, x in enumerate(listed, 1)}
    left, found, limited = list(wanted), {}, False
    room, parts, sheet, cur = max(1200, s.max_input_tokens * 4 - 3500), [], None, ""
    for n, (x, label) in sent.items():
        text = ("" if x["sheet"] == sheet and cur else f"\n{x['sheet']} ({KINDS[st.kinds[x['sheet']]].lower()}):\n") + f"{n}: {label}\n"
        if cur and len(cur) + len(text) > room:
            parts.append(cur)
            cur, text = "", f"\n{x['sheet']} ({KINDS[st.kinds[x['sheet']]].lower()}):\n{n}: {label}\n"
        cur, sheet = cur + text, x["sheet"]
    parts += [cur] if cur else []
    read = 0
    for part in parts[:MAX_PIECES]:
        if not left:
            break
        intro = "Items to find:\n" + "\n".join(f"{k}: {MEANS[k]}" for k in left)
        try:
            out = invoke_structured(s, "extract", prompt("lines_fla_v1.txt"), f"{intro}\n\nLines in the workbook:\n{part}", LinePicks, meta=meta)
        except ApiError as e:                                                    # the limit was reached part-way: keep what was found
            if e.code != "ai_rate_limited" or not read:
                raise
            limited = True
            break
        read += 1
        new = {}
        for p in out.picks:
            item, n = p.item.strip().strip("[]"), re.match(r"\W*L?\s?(\d+)", p.line.upper())
            x, label = sent.get(f"L{n[1]}", (None, "")) if n else (None, "")
            words, own = _alnum(p.words), _alnum(label)
            if item not in left or x is None or f"\nL{n[1]}: " not in part or len(words) < 3 or not (words in own or own in words):
                continue
            if any(x["id"] in ids and not {item, k} <= SHARED for k, ids in {**found, **new}.items() if k != item):
                continue
            have = new.setdefault(item, [])
            if x["id"] not in have and (not have or st.lines[have[0]]["sheet"] == x["sheet"]):               # one sheet: the notes repeat the balance sheet
                have.append(x["id"])
        found |= {k: _without_total(st, ids)[:MAX_ADDED] for k, ids in new.items()}
        left = [k for k in left if k not in found]
    used = {i for ids in found.values() for i in ids}
    return {"picks": found, "lines": [{**x, "loss": is_loss(x)} for x in st.lines.values() if x["id"] in used], "not_found": [INPUTS[k] for k in left], "limited": limited,
            "all_read": limited is False and (read == len(parts) or not left)}


def _without_total(st: Statements, ids: list[str]) -> list[str]:
    """A line that is the sum of the others chosen with it stands alone: the amount must not count twice."""
    if len(ids) > 1:
        for col in ("cur", "prev"):
            v = {i: Decimal(st.lines[i][col] or 0) for i in ids}
            total = next((i for i in ids if v[i] and v[i] == sum(v.values()) - v[i]), None)
            if total:
                return [total]
    return ids


# ---- an e-mail to the client ------------------------------------------------------------------------------------------------
def awaited(d: dict, letters: dict) -> list[str]:
    """What the client still has to give, in words for the client."""
    r, w = d["return"], d["work"]
    s1, f, y = r["particulars"], r["figures"], r["year_end"]
    has = lambda store, k: store.get(k) not in (None, "")                                                    # noqa: E731
    out = []
    blank = [x["label"] for x in form.PARTICULARS if x.get("required") and not has(s1, x["id"])]
    if blank:
        out.append(f"Details of the company: {'; '.join(blank)}")
    figures = [k for k in KEY_FIGURES if not has(f, k) and not (k == "5.1.amtCur" and (s1.get("anyBusiness") == "No" or has(f, "5.2.amtCur")))]
    if figures:
        out.append(f"The balance sheet, profit and loss account and notes for the year ended 31 March {y}, in Excel if possible (unaudited figures if the audit is not finished)")
    elif r["is_provisional"]:
        out.append(f"The audited accounts for the year ended 31 March {y}, once they are signed: the figures we have are unaudited")
    if any(x.get("cell") == "5.2.amtCur" for x in w["findings"]):
        out.append("Sales to customers abroad during the year, group companies included, or your confirmation that there were none")
    if not d["parties"]:
        out.append(f"The shareholders abroad and the investments of the company abroad as at 31 March {y}, with country and percentage held")
    for p in d["parties"]:
        shape, who = form.PARTIES[p["kind"]], p["name"] or p["country"]
        gaps = [t for t, gap in (("country", not p["country"]), (f"percentage held as at 31 March {y}", p["pct_cur"] is None)) if gap]
        if gaps:
            out.append(f"{who}: {' and '.join(gaps)}")
        if shape["accounts"] and not has(p["figures"], "acc.3.2.amtCur"):
            out.append(f"{who}: its latest balance sheet and profit and loss account up to 31 March {y}, with the currency")
        elif shape["accounts"] and not has(p["figures"], "currency"):
            out.append(f"{who}: the currency of its accounts")
    if letters["saved"]:                                                       # the letters are only wanted by a company that is not registered yet
        need = list(dict.fromkeys(m for x in letters["letters"] if x["kind"] in ("authority", "verification") for m in x["missing"]))
        if need:
            out.append(f"For the FLAIR registration letters: {'; '.join(need)}")
    return out


# kind -> (label, what the model is told, subject, wording used when the model's is not fit)
MESSAGES = {
    "missing": ("Ask for what is missing", "It asks the client for the information and papers that are still needed to prepare the return", "Information needed for the FLA return",
                "We are preparing the company's yearly return on foreign liabilities and assets with the Reserve Bank of India. We still need the details below. We would be grateful if you could send them to us."),
    "again": ("Remind, asked before", "The details were asked for before and are still awaited. It is firm but courteous, says that the return cannot be finished without them, and asks when they can be expected",
              "Reminder: information needed for the FLA return", "We have written to you earlier about the details below, which we have still not received. We cannot finish the return without them. Please send them to us, or let us know when we can expect them."),
    "nil": ("Ask to confirm that nothing is due", "It asks the client to confirm by reply whether the statement below is right, or to tell the firm if it is not", "Confirmation needed: FLA return",
            "Before we record that no FLA return is due for the year, we need your confirmation of the details below. Please reply to this e-mail if they are correct, or tell us if they are not."),
}


def message(s: AiSettings, kind: str, d: dict, need: list[str], *, meta: dict | None = None) -> dict:
    """The model is told only the kind of message. Names, dates and the list are added by code. need: awaited()."""
    _, purpose, subject, standard = MESSAGES[kind]
    r, company = d["return"], d["return"]["particulars"].get("name") or d["company"]["name"]
    out = invoke_structured(s, "chat", prompt("message_fla_v1.txt"), f"{purpose}.", NoticeCover, meta=meta)
    text = re.sub(r"^\s*Dear [^\n,]*,?\s*", "", out.cover.strip()).strip()
    fit = 20 <= len(text) <= 1200 and not ipo.UNFIT.search(text)
    if kind == "nil":
        below = (f"As at 31 March {r['year_end']}, {company}:\n1. had no shares or other capital held by persons resident outside India;\n2. owed nothing to a foreign investor or its group as a result of such an investment;\n"
                 "3. held no shares or other investment in any company or entity outside India.")
    else:
        below = "\n".join(f"{n}. {x}" for n, x in enumerate(need, 1)) + f"\n\nThe return for {r['year']} {'was' if (d['days_left'] or 0) < 0 else 'is'} due by {fmt_date(d['due_on'])}."
    return {"kind": kind, "subject": f"{subject} {r['year']} - {company}", "standard": not fit,
            "text": f"Dear {r['particulars'].get('contact') or '{recipient_name}'},\n\n{text if fit else standard}\n\n{below}\n\nRegards,\nFor BMP & Co. LLP\nCompany Secretaries"}
