"""What is missing or looks wrong in an FLA return before it is entered in RBI's FLAIR portal.

An error has to be put right before the return can be marked ready; a warning is for the reader to decide."""
from __future__ import annotations

import re
from decimal import Decimal

from .form import AMOUNTS, ASSOCIATE, LLP, OUTWARD_ONLY, PARTICULARS, PARTIES, RETURN_CELLS, SUBSIDIARY, book_value, plain

KEY_FIGURES = {"1.1a.amtCur": "Equity share capital (1.1a)", "3.2.amtCur": "Profit / loss after tax (3.2)", "4.1.amtCur": "Reserves and surplus (4.1)", "5.1.amtCur": "Domestic sales (5.1)"}
TIE = Decimal("0.5")                                                     # percentage points
IN_RUPEES = Decimal("5e7")                                               # lakh: a figure this large was probably entered in rupees
YEAR = {"amtPrev": "previous", "amtCur": "current"}


def show(v: Decimal, places: int = 2) -> str:
    return plain(round(v, places))


def _has(store: dict, *keys: str) -> bool:
    return any(store.get(k) not in (None, "") for k in keys)


def percent_done(particulars: dict, figures: dict) -> int:
    needed = [_has(particulars, f["id"]) for f in PARTICULARS if f.get("required")]
    needed += [_has(figures, k) for k in KEY_FIGURES if k != "5.1.amtCur" or particulars.get("anyBusiness") != "No"]
    return sum(needed) * 100 // len(needed)


def check(particulars: dict, figures: dict, parties: list[dict], work: dict) -> list[dict]:
    """[{level: error|warning|note, section: s1..s4, text, field?, cell?, party?}]"""
    out: list[dict] = []
    s1, values = particulars, work["values"]

    def add(level: str, section: str, text: str, **at) -> None:
        out.append({"level": level, "section": section, "text": text, **at})

    # ---- Section 1
    for f in PARTICULARS:
        if f.get("required") and not _has(s1, f["id"]):
            add("error", "s1", f"Missing: {f['label']}", field=f["id"])
    if s1.get("pan") and not re.fullmatch(r"[A-Z]{5}\d{4}[A-Z]", s1["pan"]):
        add("warning", "s1", "The PAN is not in the usual form (AAAAA0000A).", field="pan")
    cin = re.sub(r"\s", "", s1.get("cin") or "").upper()
    if cin and len(cin) != 21 and s1.get("identification") != LLP:
        add("warning", "s1", "A CIN has 21 characters.", field="cin")
    if len(cin) == 21 and (cin[0], s1.get("listed")) in (("L", "No"), ("U", "Yes")):
        add("warning", "s1", f"The CIN begins with {cin[0]}, which means the company is {'listed' if cin[0] == 'L' else 'not listed'}, but the answer here is {s1['listed']}.", field="listed")
    for k in ("emailHead", "emailContact"):
        if s1.get(k) and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", s1[k]):
            add("warning", "s1", "This does not look like an e-mail address.", field=k)

    # ---- Section 2
    for k, label in KEY_FIGURES.items():
        if not _has(figures, k) and k != "5.1.amtCur":
            add("warning", "s2", f"{label} is blank for the current year.", cell=k)
    for col in AMOUNTS:
        total, foreign, pct, worth = (values[f"{i}.{col}"] for i in ("1.1", "2.1", "2.3", "4.3"))
        if foreign is not None and foreign > (total or 0) + Decimal("0.005"):
            add("error", "s2", f"Non-resident capital (2.1) is more than the total equity (1.1) for the {YEAR[col]} year.", cell=f"2.1.{col}")
        if worth is not None and worth < 0 and _has(figures, f"4.1.{col}"):
            add("note", "s2", f"The net worth is negative ({show(worth)}) for the {YEAR[col]} year. This is allowed; check it against the balance sheet.", cell=f"4.3.{col}")
        sh_all, sh_foreign = values[f"1.1.{col.replace('amt', 'sh')}"], values[f"2.1.{col.replace('amt', 'sh')}"]
        if sh_all is not None and sh_foreign is not None and sh_foreign > sh_all:
            add("error", "s2", f"Non-residents hold more shares (2.1) than there are (1.1) for the {YEAR[col]} year.", cell=f"2.1.{col.replace('amt', 'sh')}")
    big = [k for k in RETURN_CELLS if ".amt" in k and _has(figures, k) and not RETURN_CELLS[k].get("whole") and abs(Decimal(figures[k])) > IN_RUPEES]
    if big:
        add("warning", "s2" if big[0][0].isdigit() or big[0][:2] in ("eq", "pp") else "s3" if big[0].startswith(("pfIn", "otherLiab")) else "s4",
            "Some amounts are very large. Check that they are in lakh, not rupees.", cell=big[0])
    sales = _has(figures, "5.1.amtCur", "5.2.amtCur")
    if s1.get("anyBusiness") == "Yes" and not sales:
        add("note", "s2", "There was business activity in the year but no sales are entered.", cell="5.1.amtCur")
    if s1.get("anyBusiness") == "No" and sales:
        add("warning", "s2", "Sales are entered though “any business activity” is No.", cell="5.1.amtCur")
    investors = [p for p in parties if PARTIES[p["kind"]]["section"] == "s3"]
    if (investors or s1.get("identification") in (ASSOCIATE, SUBSIDIARY)) and (values["5.3.amtCur"] or 0) > 0 and not _has(figures, "5.2.amtCur"):
        add("warning", "s2", "The company has foreign owners but exports (5.2) are blank. Revenue from the foreign parent or foreign customers is exports, not domestic sales.", cell="5.2.amtCur")

    # ---- Sections 3 and 4
    seen = set()
    for p in parties:
        shape, mine = PARTIES[p["kind"]], work["parties"][p["id"]]
        at, who = {"party": p["id"]}, p["name"] or p["country"]
        sec = shape["section"]
        if not p["country"]:
            add("error", sec, f"{who}: the country is missing.", **at)
        elif p["country"].strip().lower() in ("india", "bharat"):
            add("warning", sec, f"{who}: the country is India. Only non-residents belong here.", **at)
        key = (p["kind"], (p["country"] if shape["by_country"] else p["name"] or "").strip().lower())
        if key in seen:
            add("warning", sec, f"{who} is listed twice.", **at)
        seen.add(key)
        if p["pct_cur"] is None:
            add("warning", sec, f"{who}: the holding % for the current year is blank.", **at)
        elif not shape["by_country"] and 0 < p["pct_cur"] < 10:
            add("warning", sec, f"{who} holds {show(p['pct_cur'])}%, less than 10%. It belongs under “less than 10%”.", **at)
        elif shape["by_country"] and p["pct_cur"] >= 10 and sec == "s4":
            add("warning", sec, f"{who}: the holding is {show(p['pct_cur'])}%, not less than 10%.", **at)
        for col, pct in zip(AMOUNTS, (p["pct_prev"], p["pct_cur"])):
            if pct and mine[f"cap.1.1.{col}"] is None:
                why = ("The company is listed: enter the value at the closing price on 31 March." if s1.get("listed") == "Yes" else
                       "It is worked out once the paid-up capital, the reserves and the listing answer are entered." if sec == "s3" else "Enter the overseas company's accounts, or the amount." if shape["accounts"] else "Enter the amount.")
                add("warning", sec, f"{who}: the equity amount (1.1) is blank for the {YEAR[col]} year. {why}", **at)
        for col, pct in zip(AMOUNTS, (p["pct_prev"], p["pct_cur"])):
            typed, worth = p["figures"].get(f"cap.1.1.{col}"), values[f"4.3.{col}"]
            if sec == "s3" and typed and s1.get("listed") == "No" and pct is not None and worth is not None and _has(figures, f"4.1.{col}"):
                book = book_value(worth, pct)
                if abs(Decimal(typed) - book) >= Decimal("0.01"):
                    add("warning", sec, f"{who}: the equity amount (1.1) is {show(Decimal(typed))}, but net worth × holding % gives {show(book)} for the {YEAR[col]} year.", **at)
        if shape["accounts"] and not p["figures"].get("currency") and any(k.startswith("acc.") for k in p["figures"]):
            add("error", sec, f"{who}: the currency of its accounts is missing.", **at)

    top = max((p["pct_cur"] for p in investors if p["kind"] == "fdi_10" and p["pct_cur"] is not None), default=None)
    ident = s1.get("identification")
    if ident == SUBSIDIARY and top is not None and top <= 50:
        add("warning", "s1", f"The company is identified as a subsidiary of a foreign entity, but the largest holding listed is {show(top)}%.", field="identification")
    if ident == ASSOCIATE and top is not None and top > 50:
        add("warning", "s1", f"The company is identified as an associate, but one investor holds {show(top)}%. Above 50% it is a subsidiary.", field="identification")
    if ident == OUTWARD_ONLY and investors:
        add("warning", "s1", "The company is identified as having no inward FDI, but foreign investors are listed.", field="identification")

    for col, suffix, field in (("amtPrev", "Prev", "pct_prev"), ("amtCur", "Cur", "pct_cur")):
        want = values[f"2.3.{col}"]
        listed = [p[field] for p in investors if p[field] is not None]
        if _has(figures, f"pfInPct{suffix}"):
            listed.append(Decimal(figures[f"pfInPct{suffix}"]))
        if not want and not listed:
            continue
        if abs(sum(listed, Decimal(0)) - (want or 0)) > TIE:                    # RBI's portal refuses the return when the current year does not agree
            add("error" if col == "amtCur" else "warning", "s3", f"The holdings in Section 3 add up to {show(sum(listed, Decimal(0)))}%, but Section 2 (2.3) gives {show(want or Decimal(0))}% for the {YEAR[col]} year.")

    amounts = any(v not in (None, "", "0") for k, v in figures.items() if k.split(".")[0] in ("pfIn", "otherLiab", "pfAbroad", "otherAsset"))
    if not parties and not amounts and not _has(figures, "pfInPctCur"):
        add("note", "s3", "No foreign investment, in India or abroad, is entered. A company with none outstanding on 31 March does not have to file.")
    order = {"error": 0, "warning": 1, "note": 2}
    return sorted(out, key=lambda f: (order[f["level"]], f["section"]))
