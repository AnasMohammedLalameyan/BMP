"""IPO due diligence: the firm's list, readiness, ageing and reading the tracker workbook. No database."""
import io
from datetime import date

import pytest
from openpyxl import Workbook

from app.errors import ApiError
from app.ipo import service as s, workbook as w
from app.ipo.requirements import CERTIFICATES

NOW = date(2026, 6, 30)


def items(*statuses):
    return [{"status": x} for x in statuses]


def test_the_firms_list_is_complete():
    assert {k: len(v[1]) for k, v in CERTIFICATES.items()} == {"A": 4, "B": 5, "C": 6, "D": 9, "E": 11}
    assert all(len({w._norm(t) for t in v[1]}) == len(v[1]) for v in CERTIFICATES.values())


@pytest.mark.parametrize("statuses,state,percent", [
    (["Received", "Not Applicable"], "ready", 100), (["Not Applicable"], "na", 0), (["Received"] * 199 + ["Pending"], "near", 99),
    (["Received", "Partially Received"], "blocked", 50), (["Received"] * 3 + ["Partially Received"] * 2, "near", 60)])
def test_readiness(statuses, state, percent):
    c = s.count(items(*statuses))
    assert (s.readiness(c), c["percent"]) == (state, percent)


@pytest.mark.parametrize("engagement,item,days", [
    ({"requested_on": date(2026, 6, 1)}, {}, 29), ({"requested_on": date(2026, 6, 1)}, {"requested_on": date(2026, 6, 20)}, 10), ({"requested_on": None}, {}, None),
    ({"requested_on": date(2026, 7, 5)}, {}, None), ({"requested_on": date(2026, 6, 1)}, {"status": "Received"}, None), ({"requested_on": date(2026, 6, 1), "status": "Withdrawn"}, {}, None)])
def test_ageing(engagement, item, days):
    assert s.age({"status": "Active", **engagement}, {"status": "Pending", "requested_on": None, **item}, NOW) == days


@pytest.mark.parametrize("text,want", [("", None), ("Received", "Received"), ("not received", "Pending"), ("N.A.", "Not Applicable"), ("Partially received", "Partially Received"), ("Yes", "Received")])
def test_status_words(text, want):
    assert w.status_of(text) == want


def book(rows):
    wb = Workbook()
    wb.active.append(["Notes"])
    ws = wb.create_sheet("Tracker")
    for r in rows:
        ws.append(r)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def test_reading_a_tracker():
    got = w.read("t.xlsx", book([["", "S. No.", "Document / Information Requested", "Status"], ["", "A.", "Certificate on Articles"], ["", 1, "Certified copy of the MoA", "Received", date(2026, 5, 4), "ok"],
                                 ["", "2", "Certified copies of resolutions", "maybe", "31/02/2026"], ["", "Summary"], ["", "Received", 1]]))
    assert [(g["certificate"], g["status"], g["date"], g["remarks"]) for g in got] == [("A", "Received", date(2026, 5, 4), "ok"), ("A", None, None, None)]
    assert len(got[1]["problems"]) == 2
    with pytest.raises(ApiError):
        w.read("t.xlsx", book([["nothing", "here"]]))
