"""The FLA return's form: its fields, its formulas, and the working out of every total.

Amounts are in INR lakh except an overseas company's own accounts, which are in its currency. A figure is kept under
"item.column" ("1.1a.amtCur"; "pfIn.2.1.amtPrev" for a block); columns are the previous and the current year."""
from __future__ import annotations

import re
from datetime import date
from decimal import Decimal, InvalidOperation

YES_NO = ["Yes", "No"]
ASSOCIATE = "Associate of Foreign Entity (single foreign investor holds 10%–50% of equity)"
SUBSIDIARY = "Subsidiary of Foreign Entity (single foreign investor holds more than 50% of equity)"
OUTWARD_ONLY = "Others (only outward investment / no inward FDI)"
LLP = "Limited Liability Partnership"

# ---- Section 1 ------------------------------------------------------------------------------------------
PARTICULARS = [
    {"id": "name", "label": "Name of the Indian company", "required": True},
    {"id": "pan", "label": "PAN", "required": True, "upper": True},
    {"id": "cin", "label": "CIN / LLPIN", "required": True, "upper": True},
    {"id": "contact", "label": "Name of the contact person", "required": True},
    {"id": "designation", "label": "Designation", "required": True},
    {"id": "phone", "label": "Telephone no. (with extension)"},
    {"id": "mobile", "label": "Mobile number", "required": True},
    {"id": "emailHead", "label": "E-mail of the head of the institution", "required": True, "type": "email"},
    {"id": "emailContact", "label": "E-mail of the contact person", "required": True, "type": "email"},
    {"id": "website", "label": "Website (if any)"},
    {"id": "closing", "label": "Account closing date", "required": True, "type": "date"},
    {"id": "nic", "label": "Nature of business (NIC 2025 code)"},
    {"id": "merged", "label": "Merged / amalgamated during the year?", "options": YES_NO},
    {"id": "listed", "label": "Is the company listed?", "required": True, "options": YES_NO},
    {"id": "identification", "label": "Identification (in terms of inward FDI)", "required": True,
     "options": [ASSOCIATE, SUBSIDIARY, "Special Purpose Vehicle (SPV)", OUTWARD_ONLY, LLP]},
    {"id": "coType", "label": "Type of company", "required": True, "options": ["Financial Company", "Other Financial Company", "Others"]},
    {"id": "amc", "label": "Is it an asset management company?", "options": YES_NO},
    {"id": "techCollab", "label": "Any foreign technical collaboration?", "required": True, "options": YES_NO},
    {"id": "anyBusiness", "label": "Any business activity during the latest year?", "required": True, "options": YES_NO},
]
ABOUT_THE_YEAR = ("merged", "anyBusiness")                               # asked afresh every year

# ---- rows: "calc" is a list of (sign, item); "pct" is (part, whole) ------------------------------------------
INVESTORS = ["Individuals", "Companies", "Foreign institutional investors (FIIs)", "Foreign venture capital investors (FVCIs)", "Foreign trusts", "Private equity funds",
             "Pension / provident funds", "Sovereign wealth funds", "Partnership / proprietorship firms", "Financial institutions", "NRIs / PIO", "Other non-resident holdings"]


def _row(id_: str, label: str, **more) -> dict:
    return {"id": id_, "label": label, **more}


def _investors(prefix: str) -> list[dict]:
    return [_row(f"{prefix}{n}", f"{n}. {label}", indent=True, help="2.1.1" if prefix == "eq" else "2.1.2") for n, label in enumerate(INVESTORS, 1)]


def _all(prefix: str) -> list:
    return [("+", f"{prefix}{n}") for n in range(1, 13)]


SECTION2 = [
    {"id": "capital", "title": "1. Total paid-up capital", "shares": True, "rows": [
        _row("1.0", "1.0 Total paid-up capital", calc=[("+", "1.1"), ("+", "1.2")]),
        _row("1.1", "1.1 Total equity and participating preference share capital", calc=[("+", "1.1a"), ("+", "1.1b")]),
        _row("1.1a", "(a) Ordinary / equity shares", indent=True),
        _row("1.1b", "(b) Participating preference shares", indent=True),
        _row("1.2", "1.2 Non-participating preference shares")]},
    {"id": "nonresident", "title": "2. Non-resident holdings", "shares": True, "rows": [
        _row("2.1", "2.1 Equity and participating preference share capital", calc=[("+", "2.1.1"), ("+", "2.1.2")]),
        _row("2.1.1", "2.1.1 Equity share capital (items 1 to 12)", calc=_all("eq")), *_investors("eq"),
        _row("2.1.2", "2.1.2 Participating preference share capital (items 1 to 12)", calc=_all("pps")), *_investors("pps"),
        _row("2.2", "2.2 Non-participating preference shares held by non-residents"),
        _row("2.3", "2.3 Non-resident equity and participating preference holding %", pct=("2.1", "1.1"))]},
    {"id": "profit", "title": "3. Profit and loss account", "flow": True, "rows": [
        _row("3.1", "3.1 Profit (+) / loss (−) before tax", signed=True), _row("3.2", "3.2 Profit (+) / loss (−) after tax", signed=True),
        _row("3.3", "3.3 Dividend (interim and final)"), _row("3.4", "3.4 Tax on dividend (if any)"),
        _row("3.5", "3.5 Retained profit", calc=[("+", "3.2"), ("-", "3.3"), ("-", "3.4")])]},
    {"id": "reserves", "title": "4. Reserves and surplus", "rows": [
        _row("4.1", "4.1 Reserves and surplus", signed=True), _row("4.2", "4.2 Of which, profit (+) / loss (−) account balance", signed=True),
        _row("4.3", "4.3 Net worth of the company", calc=[("+", "1.1"), ("+", "4.1")])]},
    {"id": "sales", "title": "5. Sales and purchases during the year", "flow": True, "rows": [
        _row("5.1", "5.1 Domestic sales"), _row("5.2", "5.2 Exports"), _row("5.3", "5.3 Total sales", calc=[("+", "5.1"), ("+", "5.2")]),
        _row("5.4", "5.4 Domestic purchases"), _row("5.5", "5.5 Imports"), _row("5.6", "5.6 Total purchases", calc=[("+", "5.4"), ("+", "5.5")])]},
    {"id": "staff", "title": "6. Employees", "whole": True, "rows": [_row("6.1", "6.1 Number of employees on payroll", whole=True)]},
]


def _direct(liability: str, claim: str, side: str) -> list[dict]:
    """The capital between a direct investor and the company it invested in. `side` picks the guidance."""
    return [_row("1.0", "1.0 Equity and participating preference capital", calc=[("+", "1.1"), ("-", "1.2")], help="fdi:cap"),
            _row("1.1", f"1.1 {liability}", signed=True, help=f"{side}:1.1"), _row("1.2", f"1.2 {claim}", help=f"{side}:1.2"),
            _row("2.0", "2.0 Other capital", calc=[("+", "2.1"), ("-", "2.2")], help="topic:othercapital"),
            _row("2.1", f"2.1 {liability}", help=f"{side}:2.1"), _row("2.2", f"2.2 {claim}", help=f"{side}:2.2"),
            _row("3.0", "3.0 Disinvestments during the year", help="topic:disinvestment")]


def _portfolio() -> list[dict]:
    return [_row("1.0", "1.0 Equity securities (at market value)", help="portfolio"), _row("2.0", "2.0 Debt securities", calc=[("+", "2.1"), ("+", "2.2")], help="portfolio"),
            _row("2.1", "2.1 Money market instruments (up to 1 year)", indent=True, help="portfolio"),
            _row("2.2", "2.2 Bonds and other instruments (over 1 year)", indent=True, help="topic:ccd"), _row("3.0", "3.0 Disinvestments during the year", help="topic:disinvestment")]


def _other(last: str) -> list[dict]:
    return [_row("1.1", "1.1 Trade credit", help="oi:trade"), _row("1.2", "1.2 Loans", help="oi:loans"), _row("1.3", "1.3 Currency and deposits", help="oi:currency"),
            _row("1.4", f"1.4 {last}", help="oi:other"), _row("T", "Total", calc=[("+", "1.1"), ("+", "1.2"), ("+", "1.3"), ("+", "1.4")], help="otherinv")]


IN = _direct("Liabilities to direct investor", "Claims on direct investor (reverse investment)", "in")
OUT = _direct("Claims on direct investment enterprise", "Liabilities to direct investment enterprise (reverse investment)", "out")
ACCOUNTS = [
    _row("3.2", "3.2 Total equity (paid-up capital)", help="die:fin"), _row("3.3", "3.3 Equity held by the Indian company (at face value)", help="die:fin"),
    _row("3.4", "3.4 Reserves and surplus", signed=True, help="die:fin"), _row("3.4.1", "3.4.1 Of which, profit (+) / loss (−) balance", signed=True, indent=True, help="die:fin"),
    _row("3.5", "3.5 Net worth", calc=[("+", "3.2"), ("+", "3.4")], help="die:fin"), _row("3.6", "3.6 Exchange rate (₹ per unit of the currency)", help="die:fin"),
    _row("3.7", "3.7 Total sales", help="die:fin"), _row("3.7.1", "3.7.1 Of which, exports", indent=True, help="die:fin"),
    _row("3.8", "3.8 Total purchases", help="die:fin"), _row("3.8.1", "3.8.1 Of which, imports", indent=True, help="die:fin"),
    _row("3.9", "3.9 Number of employees on payroll", whole=True, help="die:fin")]

# ---- Sections 3 and 4: who invested, and amounts that are not about one party --------------------------------------
PARTIES = {
    "fdi_10": {"section": "s3", "title": "1. Foreign direct investors holding 10% or more", "one": "investor", "by_country": False, "rows": IN, "accounts": None},
    "fdi_lt10": {"section": "s3", "title": "2. Direct investment of less than 10%, by country", "one": "country", "by_country": True, "rows": IN, "accounts": None},
    "odi_10": {"section": "s4", "title": "1. Overseas companies in which 10% or more is held", "one": "overseas company", "by_country": False, "rows": OUT, "accounts": ACCOUNTS},
    "odi_lt10": {"section": "s4", "title": "2. Direct investment abroad of less than 10%, by country", "one": "country", "by_country": True, "rows": OUT, "accounts": None},
}
BLOCKS = {
    "s3": [{"id": "pfIn", "title": "3. Portfolio investment in India", "rows": _portfolio()},
           {"id": "otherLiab", "title": "4. Other investment: liabilities to unrelated foreign parties", "rows": _other("Other payable accounts")}],
    "s4": [{"id": "pfAbroad", "title": "3. Portfolio investment abroad", "rows": _portfolio()},
           {"id": "otherAsset", "title": "4. Other investment: claims on unrelated foreign parties", "rows": _other("Other receivable accounts")}],
}
SINGLES = {                                                              # one value each, not a pair of columns
    "fdiFirst": {"section": "s3", "label": "Month in which FDI was first received", "type": "month", "help": "fdi:first"},
    "pfInPctPrev": {"section": "s3", "label": "Portfolio holding %, previous year", "type": "pct", "help": "portfolio"},
    "pfInPctCur": {"section": "s3", "label": "Portfolio holding %, current year", "type": "pct", "help": "portfolio"},
    "odiFirst": {"section": "s4", "label": "Month in which investment abroad was first made", "type": "month", "help": "s4:overview"},
    "piCountries": {"section": "s4", "label": "Number of countries with portfolio investment", "type": "count", "help": "s4:overview"},
}
SECTION2_ROWS = [r for b in SECTION2 for r in b["rows"]]
_SHARE_ROWS = {r["id"] for b in SECTION2 if b.get("shares") for r in b["rows"]}
_NOT_ENTERED = {"calc", "pct"}
AMOUNTS, SHARES = ("amtPrev", "amtCur"), ("shPrev", "shCur")


def _cells(rows: list[dict], prefix: str = "", shares: bool = False) -> dict[str, dict]:
    out = {}
    for r in rows:
        if _NOT_ENTERED & set(r):
            continue
        for col in AMOUNTS + (SHARES if shares and r["id"] in _SHARE_ROWS else ()):
            out[f"{prefix}{r['id']}.{col}"] = {**r, "whole": True} if col in SHARES else r
    return out


RETURN_CELLS = _cells(SECTION2_ROWS, shares=True) | {k: v for s in BLOCKS.values() for b in s for k, v in _cells(b["rows"], f"{b['id']}.").items()}
PARTY_CELLS = {kind: _cells(p["rows"], "cap.") | (_cells(p["accounts"], "acc.") if p["accounts"] else {}) for kind, p in PARTIES.items()}


# ---- reading what was typed: every function returns text to keep, None for blank, or raises ValueError -----------------
def number(value, *, signed: bool = False, whole: bool = False, limit: Decimal = Decimal(10) ** 15) -> str | None:
    """"1,23,456.50", "(12.5)" and 12.5 -> plain decimal text."""
    s = str(value if value is not None else "").replace(",", "").replace("₹", "").replace("−", "-").strip()
    if s in ("", "-"):
        return None
    if isinstance(value, bool):
        raise ValueError("Enter a number")
    if m := re.fullmatch(r"\((.+)\)", s):
        s = "-" + m[1].strip()
    if not re.fullmatch(r"[+-]?(\d+\.?\d*|\.\d+)", s):
        raise ValueError("Enter a number")
    try:
        d = Decimal(s)
    except InvalidOperation:
        raise ValueError("Enter a number")
    if d < 0 and not signed:
        raise ValueError("This cannot be negative")
    if whole and d != d.to_integral_value():
        raise ValueError("Enter a whole number")
    if abs(d) >= limit:
        raise ValueError("This number is too large")
    if d != round(d, 6):
        raise ValueError("Use at most 6 decimal places")
    return plain(d)


def plain(d: Decimal) -> str:
    s = format(d, "f") if d else "0"
    return s.rstrip("0").rstrip(".") if "." in s else s


def percent(value) -> str | None:
    s = number(str(value).replace("%", "") if value is not None else None)
    if s is not None and Decimal(s) > 100:
        raise ValueError("Enter a percentage from 0 to 100")
    return s


def month(value) -> str | None:
    s = str(value or "").strip()
    if s and not re.fullmatch(r"(19|20)\d\d-(0[1-9]|1[0-2])", s):
        raise ValueError("Choose a month and year")
    return s or None


def particular(name: str, value) -> str | None:
    f = next(f for f in PARTICULARS if f["id"] == name)
    if value is not None and not isinstance(value, str):
        raise ValueError("Enter text")
    s = " ".join((value or "").split())
    if not s:
        return None
    if len(s) > 300:
        raise ValueError("This is too long")
    if f.get("options") and s not in f["options"]:
        raise ValueError("Choose from the list")
    if f.get("type") == "date":
        try:
            date.fromisoformat(s)
        except ValueError:
            raise ValueError("Enter a valid date")
    return s.upper() if f.get("upper") else s


def figure(key: str, value) -> str | None:
    """One value of the return itself."""
    if key in SINGLES:
        kind = SINGLES[key]["type"]
        return month(value) if kind == "month" else percent(value) if kind == "pct" else number(value, whole=True)
    row = RETURN_CELLS[key]
    return number(value, signed=bool(row.get("signed")), whole=bool(row.get("whole")))


def party_figure(kind: str, key: str, value) -> str | None:
    if key == "currency" and PARTIES[kind]["accounts"]:
        s = str(value or "").strip().upper()
        if s and not re.fullmatch(r"[A-Z]{3}", s):
            raise ValueError("Enter the three-letter currency code, for example USD")
        if s == "INR":
            raise ValueError("Enter the overseas company's own currency")
        return s or None
    row = PARTY_CELLS[kind][key]
    return number(value, signed=bool(row.get("signed")), whole=bool(row.get("whole")))


# ---- working out -------------------------------------------------------------------------------------------------
def _amount(store: dict, key: str) -> Decimal | None:
    return Decimal(store[key]) if store.get(key) not in (None, "") else None


def totals(rows: list[dict], store: dict, prefix: str = "", columns=AMOUNTS) -> dict[str, Decimal | None]:
    """Every row's value in every column. A total is None while nothing under it has been entered, so blank is never shown as nil."""
    by, out = {r["id"]: r for r in rows}, {}

    def value(item: str, col: str) -> Decimal | None:
        key = f"{prefix}{item}.{col}"
        if key not in out:
            r = by[item]
            if "calc" in r:
                parts = [(sign, value(i, col)) for sign, i in r["calc"]]
                out[key] = sum(((v if sign == "+" else -v) for sign, v in parts if v is not None), Decimal(0)) if any(v is not None for _, v in parts) else None
            elif "pct" in r:
                part, whole = (value(i, col) for i in r["pct"])
                out[key] = round(part * 100 / whole, 6) if part is not None and whole else None
            else:
                out[key] = _amount(store, key)
        return out[key]
    for r in rows:
        for col in columns:
            if col in AMOUNTS or (r["id"] in _SHARE_ROWS and "pct" not in r):
                value(r["id"], col)
    return out


def book_value(net_worth: Decimal | None, pct: Decimal | None) -> Decimal | None:
    """Own funds at book value (OFBV): what a non-resident's equity in an unlisted company is reported at."""
    return round(net_worth * pct / 100, 6) if net_worth is not None and pct is not None else None


def overseas_value(acc: dict, col: str) -> Decimal | None:
    """The same for an overseas company, in INR lakh: share held x net worth in its currency x exchange rate."""
    equity, held, worth, rate = (acc.get(f"acc.{i}.{col}") for i in ("3.2", "3.3", "3.5", "3.6"))
    if not equity or held is None or acc.get(f"acc.3.4.{col}") is None or rate is None:
        return None
    return round(held / equity * worth * rate / 100000, 6)


def work_out(particulars: dict, figures: dict, parties: list[dict]) -> dict:
    """All values, with 1.1 of each party worked out where it was left blank.

    {"values": {cell: Decimal|None}, "parties": {id: {cell: ...}}, "worked": {id: {cell: how}}, "sums": {kind: {cell: ...}}}"""
    values = totals(SECTION2_ROWS, figures, columns=AMOUNTS + SHARES)
    for blocks in BLOCKS.values():
        for b in blocks:
            values |= totals(b["rows"], figures, f"{b['id']}.")
    # a net worth is only usable once both of its parts have been entered
    worth = {col: values[f"4.3.{col}"] if values[f"1.1.{col}"] is not None and values[f"4.1.{col}"] is not None else None for col in AMOUNTS}
    out, worked = {}, {}
    for p in parties:
        store, mine, how = dict(p["figures"]), {}, {}
        shape = PARTIES[p["kind"]]
        if shape["accounts"]:
            mine |= totals(shape["accounts"], store, "acc.")
        for col, pct in zip(AMOUNTS, (p["pct_prev"], p["pct_cur"])):
            key = f"cap.1.1.{col}"
            if store.get(key) not in (None, ""):
                continue
            if shape["section"] == "s3":
                v = book_value(worth[col], pct) if particulars.get("listed") == "No" else None
                text = "Net worth (4.3) × holding %"
            else:
                v, text = overseas_value(mine, col) if shape["accounts"] else None, "3.3 ÷ 3.2 × 3.5 × 3.6 ÷ 1,00,000"
            if v is not None:
                store[key], how[key] = plain(v), text
        out[p["id"]], worked[p["id"]] = mine | totals(shape["rows"], store, "cap."), how
    sums = {}
    for kind, shape in PARTIES.items():
        mine = [out[p["id"]] for p in parties if p["kind"] == kind]
        sums[kind] = {f"cap.{r['id']}.{col}": (sum((m[f"cap.{r['id']}.{col}"] or Decimal(0) for m in mine), Decimal(0)) if any(m[f"cap.{r['id']}.{col}"] is not None for m in mine) else None)
                      for r in shape["rows"] for col in AMOUNTS}
    return {"values": values, "parties": out, "worked": worked, "sums": sums}


def to_next_year(store: dict) -> dict:
    """The current-year column becomes the previous-year column."""
    out = {}
    for key, v in store.items():
        if key.endswith("Cur") and v not in (None, ""):
            out[key[:-3] + "Prev"] = v
        elif not key.endswith(("Cur", "Prev")):
            out[key] = v
    return out


def year_text(year_end: int) -> str:
    return f"{year_end - 1}-{year_end}"


def due_date(year_end: int) -> date:
    return date(year_end, 7, 15)


def describe() -> dict:
    """The form for the screen, so labels and rows are written once."""
    return {"particulars": PARTICULARS, "section2": SECTION2, "parties": PARTIES, "blocks": BLOCKS, "singles": SINGLES}
