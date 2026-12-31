"""An issue's company checked against its MCA master data page: what the page says beside what is on record, for a person to
choose from. The page is read by app/mca_import.py; a value it could not read is left out, never guessed."""
from __future__ import annotations

import re
from datetime import date
from decimal import Decimal

from ..errors import bad_request
from ..mca_import import parse

COMPANY = {"name": "Company name", "date_of_incorporation": "Date of incorporation", "roc": "Registrar of Companies", "email": "E-mail", "registered_address": "Registered office"}
CAPITAL = {"authorised_capital": ("Authorised capital", "authorised"), "paid_up_capital": ("Paid-up capital", "existing")}


def _same(a, b) -> bool:
    flat = lambda v: re.sub(r"[^a-z0-9@]+", " ", str(v or "").lower()).strip()                # noqa: E731  case and punctuation do not matter
    return flat(a) == flat(b)


def compare(text: str, company: dict, issue: dict, dins: set[str]) -> dict:
    found = parse(text)
    got = found["company"]
    if not got.get("cin"):
        raise bad_request("No CIN was found. Upload the company's “View Company Master Data” page.", {"file": "Not an MCA master data page"})
    if got["cin"] != (company["cin"] or "").upper():
        raise bad_request(f"This page is for another company: its CIN is {got['cin']}.", {"file": "Another company"})
    rows = []
    for key, label in COMPANY.items():
        value = got.get(key)
        if value and key == "date_of_incorporation":
            try:
                value = date.fromisoformat(value).isoformat()
            except ValueError:
                value = None
        if value:
            have = company[key].isoformat() if isinstance(company[key], date) else company[key]
            rows.append({"key": key, "label": label, "recorded": have, "found": value, "same": _same(have, value), "suggest": not have})
    capital = []
    for key, (label, side) in CAPITAL.items():
        if got.get(key) is None:
            continue
        amount = Decimal(str(got[key]))
        parts = [(issue.get(f"{side}_{c}_shares"), issue.get(f"{side}_{c}_value")) for c in ("equity", "preference")]
        recorded = sum((Decimal(n) * v for n, v in parts if n is not None and v is not None), Decimal(0)) if any(n is not None for n, _ in parts) else None
        capital.append({"label": label, "recorded": recorded, "found": amount, "same": recorded == amount})
    return {"rows": rows, "capital": capital, "not_read": [label for k, label in COMPANY.items() if not got.get(k)],
            "directors": [{**d, "recorded": bool(d["din"]) and d["din"] in dins} for d in found["directors"]]}
