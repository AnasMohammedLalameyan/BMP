"""The share capital history: read, grouped and laid out as the client's own dashboard does, and where it deliberately differs. No database."""
import io
import json
import zipfile
from datetime import date, datetime
from pathlib import Path

import pytest
from openpyxl import Workbook

from app.errors import ApiError
from app.ipo import capital as c

CLIENT = json.loads((Path(__file__).parent / "fixtures" / "client_capital.json").read_text(encoding="utf-8"))
ROLES = {"asha rao": {"role": "promoter", "print_as": "Asha Rao (Founder)"}, "vikram rao": {"role": "promoter"}, "meera iyer": {"role": "selling"}}
HEAD = ["Date of allotment", "Nature of allotment", "Number of equity shares", "Face value", "Issue price", "Nature of consideration", "Names of allottees", "Cumulative number of equity shares"]


def cap(rows, holders=None, sheet="Sheet1", **more):
    p = c.parse(rows, sheet)
    return p, c.Capital([{**e, "uid": e["id"], "sheet": sheet} for e in p["events"]], holders, **more)


def cells(t):
    return [r.get("text") or r["cells"] for r in t["rows"]]


def told(k):
    return " | ".join(d["message"] for d in k.differences())


# ---- the same as the client's dashboard
def test_numbers_dates_and_names_are_read_as_the_client_does():
    assert {k: c.number(json.loads(k)) for k in CLIENT["numbers"]} == CLIENT["numbers"]
    assert {k: c.day(json.loads(k)) for k in CLIENT["dates"]} == CLIENT["dates"]
    assert {k: c.norm(k) for k in CLIENT["names"]} == CLIENT["names"]
    assert {k: c.names_in(k, 1520) for k in CLIENT["prose"]} == CLIENT["prose"]


@pytest.mark.parametrize("name", list(CLIENT["sheets"]))
def test_the_annexures_are_the_clients(name):
    want = CLIENT["sheets"][name]
    p, k = cap(want["rows"], ROLES)
    assert [[e["row"], e["cls"], e["kind"], e["date"], e["shares"], e["name"], e.get("from") or "", e.get("to") or ""] for e in p["events"]] == want["events"]
    assert [[g["kind"], g["date"], g["shares"], g["cum"], g["capital"], g["cum_differs"], g["total_said"] is not None and abs(g["shares"]) != abs(g["total_said"]), g["ties"]]
            for g in k.groups] == want["groups"]
    read = {c.norm(a["name"]) for g in k.groups if g["read"] for a in g["read"]}      # names read from a sentence can be given a role here
    assert k.base == want["base"] and [h["key"] for h in k.holders if h["key"] not in read] == want["holders"]
    assert k.reconcile() == {"total": want["placed"], "missing": [], "repeated": []}
    mine = {t["key"]: t for t in k.annexures()}
    for key, theirs in (("B", want["B"]), ("B_pref", want["Bpref"]), ("C", want["C"]), ("D", want["D"])):
        if not theirs:
            assert key not in mine
            continue
        assert mine[key]["cols"] == theirs["cols"]
        got = [{"kind": r["kind"], "text": r.get("text"), "cells": r.get("cells"), "nested": r.get("nested")} for r in mine[key]["rows"]]
        for r in got:
            if r["kind"] == "total" and r["cells"][2].startswith("("):             # the client prints a total below zero as -10
                r["cells"][2] = "-" + r["cells"][2].strip("()")
        if key == "C" and name == "nested":
            continue                                                             # the client does not restate a promoter's holding on a split: see below
        assert got == [{"kind": r["kind"], "text": r.get("text"), "cells": r.get("cells"), "nested": r.get("nested")} for r in theirs["rows"]], key


# ---- where it differs, on purpose
def test_a_promoters_holding_is_restated_on_a_split():
    _, k = cap(CLIENT["sheets"]["nested"]["rows"], ROLES)
    rows = cells(k.annexure_c("equity"))
    assert rows[1][2] == "100" and "160 shares of face value of ₹ 10 each held became 320 shares of face value of ₹ 5 each" in rows[3]
    assert rows[4][0] == "Total (A)" and rows[4][2] == "320" and rows[4][6] == "41.03"
    assert [r[6] for r in rows[1:3]] == ["25.64", "15.38"]                        # the rows before the split add up to the total


@pytest.mark.parametrize("nature,cls,kind", [
    ("Preferential allotment", "equity", "allotment"), ("Transmission of shares", "equity", "transfer"), ("Allotment under Business Transfer Agreement", "equity", "allotment"),
    ("Redemption of preference shares", "preference", "redemption"), ("Forfeiture", "equity", "forfeiture"), ("Conversion of CCPS into equity shares", "preference", "converted"),
    ("Conversion of CCPS into equity shares", "equity", "conversion"), ("Consolidation of equity shares", "equity", "split")])
def test_kinds(nature, cls, kind):
    assert c.kind_of(nature, cls) == kind


def test_a_line_saying_preferential_allotment_does_not_start_the_preference_shares():
    _, k = cap([HEAD, ["", "Preferential allotment"], ["1.1.2020", "", 10, 10, 10, "Cash", "Asha Rao", 10]])
    assert k.classes == ["equity"] and k.groups[0]["nature"] == "Preferential allotment"
    _, k = cap([["Preference Share Capital"], HEAD, ["1.1.2020", "Allotment", 10, 10, 10, "Cash", "A B Rao"], ["Equity shares"], ["1.1.2020", "Allotment", 5, 10, 10, "Cash", "A B Rao"]])
    assert [g["cls"] for g in k.groups] == ["preference", "equity"]
    assert cap([HEAD, ["1.1.2020", "Allotment", 10, 10, 10, "Cash", "A B Rao"]], sheet="CCPS")[1].classes == ["preference"]


def test_a_split_keeps_the_old_face_value():
    _, k = cap([HEAD, ["1.1.2020", "Allotment", 10, 10, 10, "Cash", "Asha Rao", 10], ["1.1.2021", "Split of shares", "", 2, "", "", "", 50]])
    assert "face value of ₹ 10 each has been split into equity shares of face value of ₹ 2 each" in cells(k.annexure_b("equity"))[1] and "sub-divided to 50 " in cells(k.annexure_b("equity"))[1]
    assert not k.differences()
    _, k = cap([HEAD, ["1.1.2020", "Allotment", 100, 1, 1, "Cash", "Asha Rao"], ["1.1.2021", "The equity shares of Rs. 1 each were consolidated into Rs. 10 each"]], {"asha rao": {"role": "promoter"}})
    assert "have been consolidated into equity shares of face value of ₹ 10 each" in cells(k.annexure_b("equity"))[1] and k.issued == 10 and cells(k.annexure_c("equity"))[-1][2] == "10"


def test_a_split_without_a_number_is_not_lost():
    p, k = cap([HEAD, ["1.1.2020", "Allotment", 10, 10, 10, "Cash", "Asha Rao"], ["1.1.2021", "Sub-division of shares", "", 2, "", "", ""], ["1.1.2022", "Something else"]])
    assert [(g["kind"], g["cum"], g["capital"]) for g in k.groups] == [("allotment", 10, 100), ("split", 50, 100)] and [i["row"] for i in p["issues"]] == [4]


def test_shares_taken_back_from_a_name_in_a_sentence_reduce_the_holding():
    _, k = cap([HEAD, ["1.1.2020", "Allotment", 1000, 10, 10, "Cash", "Asha Rao"], ["1.1.2021", "Buy-back", 300, 10, 20, "Cash", "made to Asha Rao; as per the offer"]], {"asha rao": {"role": "promoter"}})
    assert [r[2] for r in cells(k.annexure_c("equity"))[1:]] == ["1,000", "(300)", "700", "700"] and k.issued == 700


def test_what_cannot_be_read_is_reported():
    p, _ = cap([["Date of transfer", "Name of transferor", "Name of transferee", "No. of shares"], ["31/02/2020", "Asha Rao", "Meera Iyer", 5], ["1.1.2020", "Asha Rao", "Meera Iyer", 5], ["Total", "", "", 10], ["Certified by the Board"]])
    assert [i["row"] for i in p["issues"]] == [2] and len(p["events"]) == 1 and [n["row"] for n in p["notes"]] == [5]
    p, _ = cap([HEAD, ["1.1.2020"], ["2.2.2021", "Allotment", 10, 10, 10, "Cash", "Asha Rao"], ["", "Allotment", 7, 10, 10, "Cash", "Asha Rao"], ["x", "Allotment", 7, 10, 10, "Cash", "Asha Rao"], ["3.3.2021", "Allotment", "", 10, 10, "Cash", "Asha Rao"]])
    assert [i["row"] for i in p["issues"]] == [2, 4, 5, 6] and len(p["events"]) == 2


def test_disagreements_are_told():
    row = ["1.1.2020", "Allotment", 10, 10, "", "Cash", "Asha Rao"]
    p, k = cap([HEAD, row, ["1.1.2020", "Allotment", 10, 10, 50, "Cash", "Meera Iyer"], ["1.1.2021", "Transfer", 30, 10, 5, "Cash", "Asha Rao to Meera Iyer"]], {"asha rao": {"role": "promoter"}}, base=5)
    said = told(k)
    assert "differ in price" in said and "has no price" in said and "parts with more" in said and "less than the shares in issue" in said
    e = [{**x, "uid": f"{f}{x['id']}", "sheet": "S", "file": f} for f in ("a", "b") for x in p["events"][:1]]
    assert "1 entry is in both a / S and b / S" in told(c.Capital(e))


def test_allottees_in_a_sentence():
    key = "equity|2021-10-11|bonus|bonus issue"
    rows = CLIENT["sheets"]["flat"]["rows"]
    _, k = cap(rows, ROLES)
    assert [(t["state"], t["date"]) for t in k.to_name()] == [("read", "2020-10-10"), ("open", "2021-10-11")] and "ratio" in k.to_name()[1]["why"]
    _, k = cap(rows, ROLES, allottees={key: [{"name": "Asha Rao", "shares": 13514}]})
    assert k.to_name()[1]["state"] == "typed" and "Asha Rao (Founder)" in cells(k.annexure_b("equity"))[4][6] and "typed in" not in told(k)
    _, k = cap(rows, ROLES, allottees={key: [{"name": "Asha Rao", "shares": 1}]})
    assert "typed in add up to 1 shares" in told(k)


def test_roles_from_the_matrix_and_by_hand():
    _, k = cap(CLIENT["sheets"]["flat"]["rows"], {"vikram rao": {"role": "other"}}, matrix={"promoter": ["Ms. Asha Rao", "Vikram Rao", "Nobody Known"], "promoter_group": ["Meera Iyer"]})
    assert {h["key"]: (h["role"], h["role_by"]) for h in k.holders if h["role_by"]} == {"asha rao": ("promoter", "matrix"), "vikram rao": ("other", "hand"), "meera iyer": ("promoter_group", "matrix")}
    assert [u["name"] for u in k.unmatched] == ["Nobody Known"] and len(k.annexure_d(related_only=True)["rows"]) == 2


# ---- the file
def book(**sheets):
    wb, out = Workbook(), io.BytesIO()
    wb.remove(wb.active)
    for name, rows in sheets.items():
        ws = wb.create_sheet(name)
        ws.sheet_state = "hidden" if name.startswith("old") else "visible"
        for r in rows:
            ws.append(r)
    wb.save(out)
    return out.getvalue()


def test_a_workbook():
    rows = [HEAD, [datetime(2020, 1, 1, 23, 59, 50), "Allotment", 10.0, 10, 10.5, "Cash", "Asha Rao"], [date(2021, 1, 1), "Allotment", 10, 10, 10, "Cash", "Asha Rao"]]
    got = c.read("a.xlsx", book(Allotments=rows, Notes=[["hello"]], old=rows))
    assert [e["date"] for e in got["events"]] == ["2020-01-02", "2021-01-01"] and [(s["name"], s["entries"]) for s in got["sheets"]] == [("Allotments", 2), ("Notes", 0), ("old", 0)]
    json.dumps(got)
    for bad in (b"not a workbook", book(Notes=[["hello"]])):
        with pytest.raises(ApiError):
            c.read("a.xlsx", bad)


def test_a_file_that_unpacks_to_something_enormous_is_refused(monkeypatch):
    monkeypatch.setattr(c, "MAX_UNPACKED", 1000)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/workbook.xml", "0" * 5000)
    with pytest.raises(ApiError):
        c.read("a.xlsx", out.getvalue())
