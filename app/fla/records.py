"""What the platform already holds for an FLA return: the company, its capital, its foreign shareholders and its overseas companies.

Only blanks are filled. Nothing here is written back to those records."""
from __future__ import annotations

import re
from datetime import date
from decimal import Decimal

from .form import AMOUNTS, plain

LAKH = Decimal(100000)
_COMPANY = re.compile(r"\b(ltd|limited|pte|inc|llc|gmbh|b\.?v|s\.?a|corp|corporation|company|co|holdings?|plc|ag|kk|sarl|pty|ventures|group)\b\.?", re.I)
_TYPES = {"PUB_VC": 4, "PUB_BANK": 10, "PUB_CORP": 2, "PUB_IND": 1, "PUB_FII": 3}       # shareholder category -> investor type; otherwise by name


def norm(s: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).strip()


def investor_type(category: str | None, is_fii: bool, name: str) -> int:
    if is_fii:
        return 3
    return _TYPES.get(category or "") or (9 if re.search(r"\b(llp|partners|partnership)\b", name, re.I) else 2 if _COMPANY.search(name) else 1)


def company_particulars(company: dict, year_end: int) -> dict:
    """"Listed" is left to be answered when the record and the first letter of the CIN disagree (the record says no unless someone ticked it)."""
    return {k: v for k, v in {"name": company["name"], "pan": company["pan"], "cin": company["cin"], "phone": company["phone"], "emailHead": company["email"], "website": company["website"],
                              "closing": f"{year_end}-03-31", "listed": "Yes" if company["is_listed"] else "No" if company["cin"].startswith("U") else None}.items() if v}


def _capital(conn, company_id: int, year_end: int) -> dict[str, dict]:
    """Paid-up capital by class at the end of a year."""
    rows = conn.execute(
        """SELECT lv.code, sum(s.paid_up_shares) AS shares, sum(s.paid_up_amount) AS amount
           FROM core.capital_snapshot s JOIN core.share_class c ON c.id = s.share_class_id JOIN core.lookup_value lv ON lv.id = c.class_id
           WHERE s.company_id = %s AND s.financial_year = %s AND s.snapshot_type = 'closing' AND NOT s.is_archived AND lv.code IN ('EQUITY','PREFERENCE') GROUP BY lv.code""",
        (company_id, f"{year_end - 1}-{year_end % 100:02d}")).fetchall()
    return {r["code"]: r for r in rows}


def _holders(conn, company_id: int, on: date) -> list[dict]:
    """Every holding on a day, one row per holder and class."""
    return conn.execute(
        """SELECT s.id, s.name, s.country, s.is_foreign OR s.is_fii AS foreigner, s.is_fii, cat.code AS category, lv.code AS class,
                  sum(h.number_of_shares) AS shares, sum(h.number_of_shares * h.face_value) AS amount
           FROM core.shareholding h JOIN core.shareholder s ON s.id = h.shareholder_id JOIN core.share_class c ON c.id = h.share_class_id
                JOIN core.lookup_value lv ON lv.id = c.class_id LEFT JOIN core.lookup_value cat ON cat.id = s.category_id
           WHERE h.company_id = %s AND NOT h.is_archived AND h.valid_from <= %s AND (h.valid_to IS NULL OR h.valid_to > %s) AND lv.code IN ('EQUITY','PREFERENCE')
           GROUP BY s.id, s.name, s.country, s.is_foreign, s.is_fii, cat.code, lv.code ORDER BY sum(h.number_of_shares) DESC, s.id""", (company_id, on, on)).fetchall()


def read(conn, company_id: int, year_end: int) -> dict:
    """{"figures": {cell: text}, "parties": [...], "notes": {start of a cell, or a kind of party: what to check}} for the year and the one before it.
    A 31 March still to come has no figures yet."""
    figures, notes, people = {}, {}, {}
    now = conn.execute("SELECT current_date AS d").fetchone()["d"]
    portfolio = {}
    for col, y in zip(AMOUNTS, (year_end - 1, year_end)):
        if date(y, 3, 31) > now:
            continue
        sh = col.replace("amt", "sh")
        cap, holders = _capital(conn, company_id, y), _holders(conn, company_id, date(y, 3, 31))
        for code, row in (("EQUITY", "1.1a"), ("PREFERENCE", "1.2")):
            if code in cap:
                for c, v in ((col, cap[code]["amount"] / LAKH if cap[code]["amount"] is not None else None), (sh, cap[code]["shares"])):
                    if v is not None:
                        figures[f"{row}.{c}"] = plain(round(Decimal(v), 6))
        if "PREFERENCE" in cap and cap["PREFERENCE"]["amount"]:
            notes["1.2."] = "Preference shares were put under non-participating (1.2). Move them to 1.1(b) if they are participating."
        foreign = [h for h in holders if h["foreigner"]]
        if not foreign:
            continue
        equity = [h for h in foreign if h["class"] == "EQUITY"]
        for h in equity:
            row = f"eq{investor_type(h['category'], h['is_fii'], h['name'])}"
            for c, v in ((col, Decimal(h["amount"]) / LAKH), (sh, Decimal(h["shares"]))):
                figures[f"{row}.{c}"] = plain(round(Decimal(figures.get(f"{row}.{c}", 0)) + v, 6))
        notes["eq"] = "Foreign shareholders were placed in the 12 investor types by their category and name. Check the types."
        prefs = [h for h in foreign if h["class"] == "PREFERENCE"]
        if prefs:
            figures[f"2.2.{col}"] = plain(round(sum(Decimal(h["amount"]) for h in prefs) / LAKH, 6))
            figures[f"2.2.{sh}"] = plain(Decimal(sum(h["shares"] for h in prefs)))
        # the paid-up capital, or failing that everything held, is the whole
        whole = Decimal(figures[f"1.1a.{col}"]) * LAKH if Decimal(figures.get(f"1.1a.{col}", 0)) else sum(Decimal(h["amount"]) for h in holders if h["class"] == "EQUITY")
        for h in equity:
            pct = min(round(Decimal(h["amount"]) * 100 / whole, 6), Decimal(100)) if whole else None
            if h["is_fii"]:
                portfolio[col] = portfolio.get(col, Decimal(0)) + (pct or 0)
            else:
                people.setdefault(h["id"], {"name": h["name"], "country": (h["country"] or "").strip() or None})[col] = pct
    parties, countries, ended = [], {}, date(year_end, 3, 31) <= now
    for p in people.values():
        held, before = p.get("amtCur") or Decimal(0), p.get("amtPrev") or Decimal(0)
        if (held or before) >= 10:
            parties.append({"kind": "fdi_10", "name": p["name"], "country": p["country"], "pct_prev": before, "pct_cur": held if ended else None})
        else:
            c = countries.setdefault(norm(p["country"]) or p["name"], {"kind": "fdi_lt10", "name": None if p["country"] else p["name"], "country": p["country"], "pct_prev": Decimal(0), "pct_cur": Decimal(0) if ended else None})
            c["pct_prev"] = min(c["pct_prev"] + before, Decimal(100))
            if ended:
                c["pct_cur"] = min(c["pct_cur"] + held, Decimal(100))
    parties += countries.values()
    for col, v in portfolio.items():
        figures[f"pfInPct{col[3:]}"] = plain(min(v, Decimal(100)))
    for o in conn.execute("SELECT foreign_subsidiary_name AS name, country FROM core.odi WHERE company_id = %s AND NOT is_archived ORDER BY id", (company_id,)).fetchall():
        if not any(norm(p["name"]) == norm(o["name"]) for p in parties if p["kind"] == "odi_10"):
            parties.append({"kind": "odi_10", "name": o["name"], "country": o["country"], "pct_prev": None, "pct_cur": None})
            notes["odi_10"] = "Overseas companies were added from the ODI records. Enter the holding % and their accounts."
    first = conn.execute("SELECT min(funds_received_date) AS d FROM core.foreign_investment WHERE company_id = %s AND NOT is_archived AND allotment_id IS NOT NULL", (company_id,)).fetchone()["d"]
    if first and first <= date(year_end, 3, 31):
        figures["fdiFirst"] = f"{first:%Y-%m}"
        notes["fdiFirst"] = "The first FDI month is the earliest receipt recorded here. Check that there was none before it."
    return {"figures": figures, "parties": parties, "notes": notes}
