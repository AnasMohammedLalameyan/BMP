"""Reading an FLA return kept in Excel, in the firm's layout (sheets "Section 1" to "Section 4") or as downloaded from here.

Columns are matched by the year in their heading: last year's return fills the previous-year column. Totals are not read."""
from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal

from ..errors import bad_request
from . import form
from .statements import I, first_text, norm, num, open_book, period, ref, squash, words

_SECTION1 = {"name": r"name of the .*compan", "pan": r"\bpan\b", "cin": r"\bcin\b", "contact": r"name of the contact", "phone": r"telephone", "mobile": r"mobile", "emailHead": r"e.?mail.*(head|institution)",
             "emailContact": r"e.?mail.*contact", "designation": r"designation", "website": r"website", "closing": r"account closing date", "nic": r"nature of business|\bnic\b", "merged": r"merg|amalgamat",
             "listed": r"is\s+listed|is the company listed|company is listed", "identification": r"identification", "coType": r"type of company", "amc": r"asset management", "techCollab": r"foreign.*collaborat",
             "anyBusiness": r"business activity"}
_CAP, _ACC = {"1.1", "1.2", "2.1", "2.2", "3.0"}, {r["id"] for r in form.ACCOUNTS} | {"3.1"}


def _iso(v) -> str | None:
    if isinstance(v, (date, datetime)):
        return f"{v:%Y-%m-%d}"
    s = squash(str(v))
    if m := re.search(r"\b(\d{4})[./-](\d{1,2})[./-](\d{1,2})\b", s):
        return f"{m[1]}-{int(m[2]):02d}-{int(m[3]):02d}"
    if m := re.search(r"\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b", s):
        return f"{m[3]}-{int(m[2]):02d}-{int(m[1]):02d}"
    return None


def _option(options: list[str], s: str) -> str | None:
    low = s.lower()
    if options == form.YES_NO:
        return "Yes" if low.startswith("y") else "No" if low.startswith("n") else None
    exact = next((o for o in options if o.lower() == low), None)
    if exact or options[0] != form.ASSOCIATE:
        return exact
    keys = [(r"subsidiar", "Subsidiary"), (r"associate", "Associate"), (r"spv|special purpose", "Special"), (r"limited liability|\bllp\b", "Limited"), (r"other", "Others")]
    return next((o for p, start in keys if re.search(p, low) for o in options if o.startswith(start)), None)


def _particulars(rows: list[list]) -> dict[str, tuple[str, str]]:
    out, used = {}, set()
    for f in form.PARTICULARS:
        for r, row in enumerate(rows[:80]):
            c = next((c for c, v in enumerate(row[:4]) if re.search(_SECTION1[f["id"]], squash(v), I)), None)
            if r in used or c is None:
                continue
            at = next((x for x in range(c + 1, len(row)) if row[x] not in (None, "")), None)
            if at is None:
                continue                                                             # a title, or not filled in
            used.add(r)
            v = row[at]
            s = _iso(v) if f.get("type") == "date" else str(int(v)) if isinstance(v, float) and v.is_integer() else " ".join(str(v).split())
            s = _option(f["options"], s) if f.get("options") and s else s
            try:
                s = form.particular(f["id"], s)
            except ValueError:
                s = None
            if s:
                out[f["id"]] = (s, ref("", r, at))
            break
    return out


def _code(label: str) -> str | None:
    if m := re.match(r"\(?([ab])\)", label, I):
        return f"1.1{m[1].lower()}"
    if m := re.match(r"(\d+(?:\.\d+)*)\.?\s", label + " "):
        return m[1]
    return "T" if re.match(r"total$", label, I) else None


def _month(v) -> str | None:
    if isinstance(v, (date, datetime)):
        return f"{v:%Y-%m}"
    if m := re.match(r"\s*((?:19|20)\d\d)-(\d\d)\b", str(v or "")):
        return f"{m[1]}-{m[2]}"
    p = period(v)
    return f"{p[0]}-{p[1]:02d}" if p and p[1] else None


def sections(book: dict[str, list[list]]) -> dict[int, tuple[str, list[list]]]:
    """{1 to 4: (sheet, rows)}: empty when the workbook is not an FLA return."""
    sheets = {}
    for title, rows in book.items():
        m = re.search(r"sec(?:tion|\.)?\s*[-_]?\s*([1-4])\b", title, I) or re.search(r"\bsection\s*([1-4])\b", " ".join(words(r) for r in rows[:4]), I)
        if m:
            sheets.setdefault(int(m[1]), (title, rows))
        elif 1 not in sheets:
            t = " ".join(words(r, 10) for r in rows[:30]).lower()
            if re.search(r"name of the .*compan", t) and re.search(r"\bcin\b", t) and re.search(r"\bpan\b", t):
                sheets[1] = (title, rows)
    return sheets


def read(raw: bytes, year_end: int) -> dict:
    """{"year", "particulars": {id: (value, cell)}, "cells": {cell: (value, where)}, "parties": [{kind, name, country, pct_prev, pct_cur, figures, where}], "notes"}"""
    book, notes = open_book(raw), []
    sheets = sections(book)
    if not sheets:
        raise bad_request("This does not look like an FLA return. It needs sheets named Section 1 to Section 4.", {"file": "Not an FLA return"})
    seen_years = set()

    def headings(row: list) -> list[tuple[int, int]]:
        found = [(c, p[0]) for c, v in enumerate(row) if c and not (isinstance(v, str) and len(v) > 40) and num(v) is None and (p := period(v))]
        return found if len(found) >= 2 else []

    def side(year: int) -> str | None:
        return "Cur" if year == year_end else "Prev" if year == year_end - 1 else None

    def keep(into: dict, key: str, reader, v, where: str) -> None:
        d = num(v) if not isinstance(v, str) or num(v) is not None else v
        if d is None or d == "":
            return
        try:
            s = reader(key, str(round(d, 6)) if isinstance(d, Decimal) else d)
        except (ValueError, KeyError) as e:
            notes.append(f"{where}: {e if isinstance(e, ValueError) else 'not an item of the return'}. It was left out.")
            return
        if s is not None:
            into[key] = (s, where)

    cells = {}
    if 2 in sheets:
        title, rows = sheets[2]
        cols, group = [], None
        for r, row in enumerate(rows):
            if h := headings(row):
                seen_years |= {y for _, y in h}
                kinds = ["sh", "sh", "amt", "amt"] if len(h) == 4 else ["amt"] * len(h)
                cols = [(c, k + s) for (c, y), k in zip(h, kinds) if (s := side(y))]
                continue
            label = first_text(row, 3)[1]
            code = _code(label)
            if code is None:
                continue
            if code in ("2.1.1", "2.1.2"):
                group = {"2.1.1": "eq", "2.1.2": "pps"}[code]
            elif "." in code:
                group = None
            item = f"{group}{code}" if group and code.isdigit() and 1 <= int(code) <= 12 else code
            for c, col in cols:
                if f"{item}.{col}" in form.RETURN_CELLS and c < len(row):
                    keep(cells, f"{item}.{col}", form.figure, row[c], f"{title}!{ref('', r, c)}")

    parties = []
    for n, sec, prefix in ((3, "s3", "fdi"), (4, "s4", "odi")):
        if n not in sheets:
            continue
        title, rows = sheets[n]
        cols, kind, block, party, table, lost = [], None, None, None, None, set()
        for r, row in enumerate(rows):
            lc, label = first_text(row, 3)
            low, where = label.lower(), lambda c: f"{title}!{ref('', r, c)}"                                      # noqa: B023
            if not label:
                table = None
                continue
            value = next((c for c in range(lc + 1, len(row)) if row[c] not in (None, "")), None)
            mine = [p for p in parties if p["kind"] == kind]
            if re.search(r"month", low) and re.search(r"first", low):
                key = "fdiFirst" if sec == "s3" else "odiFirst"
                if value is not None and (v := _month(row[value])):
                    cells[key] = (v, where(value))
                continue
            if sec == "s3" and re.search(r"%|holding", low) and re.search(r"(previous|current) year", low) and value is not None:
                latest, now = max(seen_years, default=year_end), "current" in low
                s = side(latest if now else latest - 1)
                if s:
                    keep(cells, f"pfInPct{s}", form.figure, row[value], where(value))
                continue
            if sec == "s4" and re.search(r"countries with portfolio", low):
                if value is not None:
                    keep(cells, "piCountries", form.figure, row[value], where(value))
                continue
            if h := headings(row):
                seen_years |= {y for _, y in h}
                cols = [(c, s) for c, y in h if (s := side(y))]
                table = next((c for c, v in enumerate(row) if c > lc and re.search(r"country", squash(v), I)), None)
                continue
            if table is not None and kind and not block:
                name, land = label, squash(row[table]) if table < len(row) else ""
                got = {f"pct_{s.lower()}": num(row[c]) for c, s in cols if c < len(row)}
                by_country = form.PARTIES[kind]["by_country"]
                if any(v is not None and not 0 <= v <= 100 for v in got.values()):
                    notes.append(f"{title}, {name}: the holding % is not between 0 and 100. It was left out.")
                    got = {}
                parties.append({"kind": kind, "name": None if by_country else name, "country": land or (name if by_country else None), "pct_prev": got.get("pct_prev"), "pct_cur": got.get("pct_cur"),
                                "figures": {}, "where": f"{title}!{ref('', r, lc)}", "shown": name})
                continue
            code = _code(label)
            if code in (_CAP | _ACC | {"1.3", "1.4"}) and any(c < len(row) and row[c] not in (None, "") for c, _ in cols):
                if block:
                    for c, s in cols:
                        if c < len(row) and f"{block}.{code}.amt{s}" in form.RETURN_CELLS:
                            keep(cells, f"{block}.{code}.amt{s}", form.figure, row[c], where(c))
                elif kind and party != "sum":
                    who = party or (mine[0] if len(mine) == 1 else None)
                    for c, s in cols:
                        if c >= len(row) or row[c] in (None, ""):
                            continue
                        if who is None:
                            if num(row[c]):
                                lost.add(kind)
                            continue
                        key = "currency" if code == "3.1" else f"{'acc' if code in _ACC else 'cap'}.{code}.amt{s}"
                        if key == "currency" or key in form.PARTY_CELLS[kind]:
                            keep(who["figures"], key, lambda k, v, kd=kind: form.party_figure(kd, k, v), row[c], where(c))
                continue
            known = next((p for p in mine if norm(p["shown"]) == norm(label)), None)
            if known:
                party = known
            elif re.search(r"total of all", low):
                party = "sum"
            elif code not in (_CAP | _ACC):
                if re.search(r"portfolio", low):
                    block, party = "pfIn" if sec == "s3" else "pfAbroad", None
                elif re.search(r"other investment", low):
                    block, party = "otherLiab" if sec == "s3" else "otherAsset", None
                elif re.search(r"less than 10|<\s*10", low):
                    kind, block, party = f"{prefix}_lt10", None, None
                elif re.search(r"10\s*%?\s*(or more|and above)|(≥|>=?)\s*10", low):
                    kind, block, party = f"{prefix}_10", None, None
        for k in lost:
            notes.append(f"{title} has one set of amounts for {sum(p['kind'] == k for p in parties)} {'investors' if sec == 's3' else 'overseas companies'}. Here each has its own, so enter those amounts yourself.")
    latest = max(seen_years, default=None)
    if latest is None:
        notes.append("No column headings with a year were found, so only the company details can be used.")
    elif latest not in (year_end, year_end - 1):
        notes.append(f"This file is the return for {form.year_text(latest)}. Its amounts are not for this return's years and were left out.")
    particulars = _particulars(sheets[1][1]) if 1 in sheets else {}
    if latest != year_end:
        for k in form.ABOUT_THE_YEAR:
            particulars.pop(k, None)
        if "closing" in particulars:
            v, where = particulars["closing"]
            particulars["closing"] = (f"{year_end}{v[4:]}", where)
    parties = [p for p in parties if p["figures"] or p["pct_prev"] is not None or p["pct_cur"] is not None]
    return {"year": latest, "particulars": {k: (v, f"{sheets[1][0]}!{w}") for k, (v, w) in particulars.items()}, "cells": cells, "parties": parties, "notes": list(dict.fromkeys(notes))}
