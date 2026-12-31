"""Reading a list of allottees and an MCA page: pure functions, compared with the client's own import where they should agree."""
import io
import json
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from docx import Document
from openpyxl import Workbook, load_workbook

from app.errors import ApiError
from app.placement import importer, mca, official

CLIENT = json.loads((Path(__file__).parent / "fixtures" / "client_list_import.json").read_text(encoding="utf-8"))
OURS = {"folio": "folio_no", "fatherSpouse": "father_or_spouse_name", "status": "category", "numSecurities": "number_of_securities", "faceValue": "face_value",
        "amountToBePaid": "amount_payable", "distFrom": "distinctive_from", "distTo": "distinctive_to",
        "consideration": "", "dateOfAllotment": "", "pctPost": ""}                      # not held for each allottee here
ISSUE, NOW = {"face_value": Decimal(10), "premium": Decimal(90)}, date(2026, 6, 30)


def read(grid, issue=ISSUE):
    p = importer.find([("", grid)])
    return importer.rows_of(grid, p["header"], p["columns"], issue, NOW)


def refused(fn, *a):
    with pytest.raises(ApiError) as e:
        fn(*a)
    return e.value.message


@pytest.mark.parametrize("heading,key", CLIENT["headings"].items())
def test_headings_are_matched_as_the_client_does(heading, key):
    assert importer.field_of(heading) == OURS.get(key, key)


@pytest.mark.parametrize("case", CLIENT["grids"])
def test_the_table_and_its_rows_are_found_as_the_client_does(case):
    c = CLIENT["grids"][case]
    assert importer.find([("", [["x"]]), ("", c["grid"])])["header"] == c["header"]
    assert [r["values"]["name"] for r in read(c["grid"])] == c["names"]


def test_values_are_read_or_reported_never_guessed():
    head = ["Name", "PAN", "No. of shares", "Amount received", "Received on", "Distinctive from", "Distinctive to", "Face value", "Address", "City", "Non-resident"]
    good, bad, nameless = read([head,
        ["A One", "abcde 1234f", "1,00,000", "Rs. 12,34,567.50/-", "04/05/2026", "1", "100000", "10", "1 Street", "Pune", "No"],
        ["B Two", "XYZ", "10 lakh", "12.5.1", "31/02/2026", "50", "10", "100", "", "", "maybe"],
        ["", "FGHIJ5678K", "5", "", "", "", "", "", "", "", ""]])
    v = good["values"]
    assert not good["problems"] and not good["notes"] and good["row"] == 2
    assert v["pan"] == "ABCDE1234F" and v["number_of_securities"] == 100000 and v["amount_received"] == Decimal("1234567.50")
    assert v["received_on"] == date(2026, 5, 4) and v["address"] == "1 Street, Pune" and v["is_non_resident"] is False
    text = " ".join(bad["problems"])
    assert len(bad["problems"]) == 5 and all(w in text for w in ("10 lakh", "12.5.1", "31/02/2026", "maybe", "backwards"))
    assert "number_of_securities" not in bad["values"] and "Face value differs" in " ".join(bad["notes"])
    assert nameless["problems"] == ["No name"]


@pytest.mark.parametrize("text,want", [("4th May, 2026", date(2026, 5, 4)), ("2026-05-04 00:00:00", date(2026, 5, 4)), ("46146", date(2026, 5, 4)), ("4-5-2026", date(2026, 5, 4))])
def test_dates(text, want):
    assert importer.day(text) == want


def test_a_demat_account_in_two_columns_is_one_value():
    [r] = read([["Name", "DP ID", "Client ID"], ["A One", "IN300123", "12345678"]])
    assert official.demat(r["values"]["folio_no"]) == ("IN300123", "12345678")


def test_people_already_listed_are_recognised():
    rows = read([["Name", "PAN"], ["Someone Renamed", "ABCDE1234F"], ["b  two", ""], ["B Two", "FGHIJ5678K"], ["C Three", ""], ["C Three", ""]])
    importer.compare(rows, [{"id": 1, "name": "A One", "pan": "ABCDE1234F"}, {"id": 2, "name": "B Two", "pan": None}, {"id": 3, "name": "C Three", "pan": None}, {"id": 4, "name": "C Three", "pan": None}])
    assert [r["match"] for r in rows] == [1, 2, 2, None, None]                                  # two of one name: not decided
    assert "row 5" in rows[4]["notes"][0]


def test_excel_csv_and_word_give_the_same_rows():
    grid = [["Name", "Address", "No. of shares"], ["A, One", "1 Street", "10"]]
    wb = Workbook()
    for r in grid:
        wb.active.append(r)
    x, d = io.BytesIO(), Document()
    wb.save(x)
    t = d.add_table(2, 3)
    for i, r in enumerate(grid):
        for j, c in enumerate(r):
            t.cell(i, j).text = c
    w = io.BytesIO()
    d.save(w)
    files = [("a.xlsx", x.getvalue()), ("a.csv", b'Name,Address,No. of shares\n"A, One",1 Street,10\n'), ("a.docx", w.getvalue())]
    assert [importer.tables(n, raw)[0][1] for n, raw in files] == [grid] * 3
    assert "could not be read" in refused(importer.tables, "a.xlsx", b"not a workbook")


def test_the_downloaded_form_is_read_back_whole_and_holds_no_formula():
    a = {k: None for k in importer.COLUMNS} | {"name": "=1+1", "pan": "ABCDE1234F", "number_of_securities": 5, "amount_payable": Decimal("500.50"), "received_on": NOW, "is_non_resident": True}
    raw = importer.workbook([a])
    assert load_workbook(io.BytesIO(raw)).active["A2"].data_type == "s"
    grid = importer.tables("a.xlsx", raw)[0][1]
    p = importer.find([("", grid)])
    assert sorted(p["columns"]) == sorted(importer.COLUMNS)                                       # every column finds its own field
    [r] = importer.rows_of(grid, p["header"], p["columns"], ISSUE, NOW)
    assert r["values"] == {k: v for k, v in a.items() if v is not None} and not r["problems"]


PAGE = """Company Master Data
CIN U24230MH2010PTC204567
Company Name EXAMPLE MEDICAL PRIVATE LIMITED
ROC Name ROC Mumbai
Date of Incorporation 22/07/2010
Email Id office[at]example[dot]com
Registered Address 5 New Road, Pune
Authorised Capital (Rs) 2,00,00,000
Paid up Capital (Rs) 1,50,00,000
"""


def test_an_mca_page_beside_the_record():
    company = {"cin": "U24230MH2010PTC204567", "name": "Example Medical Private Limited", "date_of_incorporation": date(2010, 7, 22), "roc": None, "email": "old@example.com", "registered_address": "1 Old Road"}
    issue = {"authorised_equity_shares": 2000000, "authorised_equity_value": Decimal(10), "existing_equity_shares": 1000000, "existing_equity_value": Decimal(10)}
    out = mca.compare(PAGE, company, issue, set())
    rows = {r["key"]: r for r in out["rows"]}
    assert rows["name"]["same"] and rows["date_of_incorporation"]["same"] and not rows["email"]["same"]
    assert rows["email"]["found"] == "office@example.com" and rows["roc"]["suggest"] and not rows["email"]["suggest"]
    assert [(c["same"], c["found"]) for c in out["capital"]] == [(True, 20000000), (False, 15000000)]
    assert "another company" in refused(mca.compare, PAGE, {**company, "cin": "U24230MH2010PTC999999"}, issue, set())
    assert "No CIN" in refused(mca.compare, "A letter about nothing.", company, issue, set())


def test_a_demat_account_is_told_from_a_folio():
    assert official.demat("IN300123 / 12345678") == ("IN300123", "12345678") and official.demat("1208160012345678") == ("12081600", "12345678")
    assert official.demat("BRM001") is None and official.demat(None) is None
