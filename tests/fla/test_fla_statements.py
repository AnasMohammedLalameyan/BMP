"""Reading financial statements and FLA files: the same figures as the client's own dashboard on the same sheets, and what is done differently on purpose."""
import io
import json
from datetime import date
from decimal import Decimal
from pathlib import Path

import pytest
from openpyxl import Workbook

from app.errors import ApiError
from app.fla import form, imports, returnfile, workbook
from app.fla.statements import Statements, classify, columns, currency, foreign, num, period, unit_of

BOOKS = json.loads((Path(__file__).parent / "fixtures" / "client_statements.json").read_text(encoding="utf-8"))
HEAD = ["Particulars", "Note", "31 March 2026", "31 March 2025"]


def xlsx(sheets: dict) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    for title, rows in sheets.items():
        ws = wb.create_sheet(title)
        for row in rows:
            ws.append(row)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def values(st, item):
    ids = st.picks.get(item)
    return [None if v is None else float(v) for v in (st.value(item, ids, "cur", {}), st.value(item, ids, "prev", {}))] if ids else None


def statements(bs, pl, notes=None, unit="(₹ in lakhs)", head=HEAD):
    return {"Balance Sheet": [[unit], head, *bs, ["Total assets", None, 900, 800]], "Profit and Loss": [[unit], head, *pl, ["Total expenses", None, 5, 4]], **({"Notes": [["Notes to the financial statements"], head, *notes]} if notes else {})}


@pytest.mark.parametrize("name", BOOKS)
def test_the_same_figures_as_the_clients_dashboard(name):
    sheets, was = BOOKS[name]["sheets"], BOOKS[name]["client"]
    st = Statements(xlsx(sheets), 2026)
    assert {t: k for t, k in was["kinds"].items() if k in ("bs", "pl", "notes")} == st.kinds
    names = {"totalRevenue": "revenue", "totalExpenses": "expenses"}
    for key, pair in was["items"].items():
        item = names.get(key, key)
        if item in ("totalIncome", "relatedRev", "assetAdditions", "depreciation", "exports", "imports") or (item == "1.1a" and was["split"]):
            continue
        assert values(st, item) == pytest.approx(pair, abs=1e-6, nan_ok=True) if None not in pair else values(st, item) == pair, (name, item, pair)
    for item in ("imports", "exports", "additions", "payable", "receivable"):
        if was[item] and any(was[item]):
            assert values(st, item) == pytest.approx(was[item]), (name, item)
    if was["split"]:
        assert values(st, "1.1a") == was["split"]["equity"] and values(st, "1.1b") == was["split"]["pps"]
    if was["shares"]:
        assert values(st, "shares")[0] == was["shares"][0]
    if was["retained"]:
        assert values(st, "4.2") == pytest.approx(was["retained"])
    assert [(p["name"], float(p["pct_cur"])) for p in st.people] == [(n, p) for n, p, abroad in was["holders"] if abroad]


def test_the_figures_that_would_be_put_in_the_return():
    st = Statements(xlsx(BOOKS["Ind AS, rupees"]["sheets"]), 2026)
    got = imports.figures_of(st, st.picks, st.units)
    assert {k: got[k] for k in ("1.1a.amtCur", "1.1a.shCur", "1.1a.shPrev", "4.1.amtCur", "3.1.amtPrev", "3.2.amtCur", "5.1.amtCur", "5.2.amtCur", "5.5.amtCur", "5.4.amtCur")} == {
        "1.1a.amtCur": "150", "1.1a.shCur": "1500000", "1.1a.shPrev": "1500000", "4.1.amtCur": "412.3457", "3.1.amtPrev": "94", "3.2.amtCur": "111.1111", "5.1.amtCur": "900", "5.2.amtCur": "300", "5.5.amtCur": "90", "5.4.amtCur": "915"}
    assert st.lines[st.picks["1.1a"][0]]["cells"] == ["C8", "D8"] and (st.people[0]["pct_prev"], st.people[0]["country"]) == (Decimal(55), "Germany")
    assert "1.2.amtCur" not in got and "3.3.amtCur" in got                          # not found is not nil; a written nil is


@pytest.mark.parametrize("year, filled, said", [(2027, {"1.1a.amtPrev": "150"}, "Only the previous-year column"), (2029, {}, "not for this return's years"), (2025, {"1.1a.amtCur": "150"}, None)])
def test_columns_go_where_their_year_belongs(year, filled, said):
    st = Statements(xlsx(BOOKS["Ind AS, rupees"]["sheets"]), year)
    got = imports.figures_of(st, st.picks, st.units)
    assert {k: v for k, v in got.items() if k.startswith("1.1a.amt")} == filled and (said is None or any(said in n for n in st.notes))


def test_a_loss_and_costs_in_brackets():
    st = Statements(xlsx(statements([["Share capital", 1, 10, 10]], [["Revenue from operations", 2, 100, 90], ["Loss before tax", None, 40, 30], ["Loss for the year", None, "(35.5)", 28], ["Depreciation", 3, "(7)", "(6)"]])), 2026)
    assert (values(st, "3.1"), values(st, "3.2"), values(st, "depreciation")) == ([-40, -30], [-35.5, 28], [7, 6]) and any("no minus sign" in n for n in st.notes)


def test_a_guess_is_marked_and_nothing_found_is_left_out():
    st = Statements(xlsx(statements([["Total of issued and paid-up ordinary shares", 1, 10, 9]], [["Income from sale of services", 2, 100, 90]])), 2026)
    assert "1.1a" in st.unsure and "revenue" in st.unsure and "3.2" not in st.picks and "1.2" not in st.picks


def test_last_years_choice_is_found_again():
    sheets = statements([["Share capital", 1, 10, 10], ["Owners' stake", 1, 7, 6]], [["Revenue from operations", 2, 100, 90]])
    st = Statements(xlsx(sheets), 2026, remembered={"lines": {"1.1a": [["Balance Sheet", "Owners' stake"]], "4.1": [["Balance Sheet", "Not there now"]]}, "units": {"Balance Sheet": "crore"}})
    assert values(st, "1.1a") == [7, 6] and "4.1" not in st.picks and st.units["Balance Sheet"] == "lakh"            # the unit written in the file wins


def test_shares_from_the_reconciliation_and_from_the_face_value():
    note = [["Share capital"], ["Reconciliation of the number of equity shares"], [None, None, "31 March 2026", None, "31 March 2025"], [None, None, "Number of shares", "Amount", "Number of shares", "Amount"],
            ["At the beginning of the year", None, 90000, 9, 90000, 9], ["At the end of the year", None, 100000, 10, 90000, 9]]
    assert values(Statements(xlsx(statements([["Share capital", 1, 10, 9]], [], note)), 2026), "shares") == [100000, 90000]
    st = Statements(xlsx(statements([["Share capital", 1, 10, 9]], [], [["Shares have a face value of ₹10"]])), 2026)
    assert imports.figures_of(st, st.picks, st.units)["1.1a.shCur"] == "100000" and "shares" in st.unsure


def test_two_sets_of_columns_and_consolidated_statements_are_pointed_out():
    twice = statements([["Share capital", 1, 10, 9, 20, 19]], [], head=["Particulars", "Note", "31 March 2026", "31 March 2025", "31 March 2026", "31 March 2025"])
    twice["Balance Sheet"].insert(0, ["Consolidated balance sheet"])
    st = Statements(xlsx(twice), 2026)
    assert values(st, "1.1a") == [10, 9] and any("more than one set" in n for n in st.notes) and any("consolidated" in n for n in st.notes)


def test_a_first_year_statement_has_one_column():
    st = Statements(xlsx(statements([["Share capital", 1, 10]], [["Revenue from operations", 2, 30], ["Profit before tax", None, 25]], head=["Particulars", "Note", date(2026, 3, 31)])), 2026)
    assert values(st, "1.1a") == [10, None] and values(st, "revenue") == [30, None]


def test_an_overseas_company():
    head = ["", "Note", "31 Dec 2025", "31 Dec 2024"]
    book = {"Balance Sheet": [["Statement of financial position, in USD thousands"], head, ["Total assets", None, 5000, 4000], ["Share capital", 1, 100, 100], ["Accumulated losses", None, -30, -20], ["Capital contribution", None, 430, 400], ["Total equity", None, 500, 480]],
            "Income Statement": [["In USD thousands"], head, ["Revenue", 2, 900, 800], ["Total expenses", None, 910, 790], ["Loss for the year", None, -10, 10]]}
    st = Statements(xlsx(book), 2026, overseas=True)
    got = imports.figures_of(st, st.picks, st.units)
    assert {k: got[k] for k in ("acc.3.2.amtCur", "acc.3.4.amtCur", "acc.3.4.amtPrev", "acc.3.4.1.amtCur", "acc.3.7.amtCur", "acc.3.8.amtPrev")} == {
        "acc.3.2.amtCur": "100000", "acc.3.4.amtCur": "400000", "acc.3.4.amtPrev": "380000", "acc.3.4.1.amtCur": "-30000", "acc.3.7.amtCur": "900000", "acc.3.8.amtPrev": "790000"}
    assert currency(st.book, st.order) == "USD"


@pytest.mark.parametrize("v, want", [("31 March 2025", (2025, 3)), ("2024-25", (2025, 3)), ("31.03.2025", (2025, 3)), ("2025-03-31", (2025, 3)), ("FY 2024-2025", (2025, 3)), ("Mar-25", (2025, 3)), (2025, (2025, None)), (date(2025, 12, 31), (2025, 12)), (46112, None), ("Note", None), (150.5, None)])
def test_headings(v, want):
    assert period(v) == want


@pytest.mark.parametrize("text, want", [("(₹ in lakhs)", "lakh"), ("(Rs. in '000)", "thousands"), ("All amounts in INR crores unless stated", "crore"), ("(Amount in ₹)", "units"), ("₹ Lakhs", "lakh"), ("In US$ million", "million"), ("Particulars", None)])
def test_units(text, want):
    assert unit_of([[text]]) == want


def test_a_unit_that_cannot_be_right_is_not_believed():
    assert unit_of([["(₹ in lakhs)"], *[["x", 15000000 + n] for n in range(6)]]) == "units"


def test_numbers_names_and_sheets():
    assert [num(v) for v in ("1,23,456.78", "(769.75)", "-", "", "n/a", 12, True, date(2025, 1, 1))] == [Decimal("123456.78"), Decimal("-769.75"), None, None, None, 12, None, None]
    assert [foreign(n) for n in ("Example Pte. Ltd.", "Example India Private Limited", "Mukul Mukherjee", "Example LLC", "Example Holdings B.V.", "Example Limited")] == [True, False, False, True, True, False]
    assert classify({"Trial Balance": [["Balance Sheet"]], "Sheet1": [["Equity and liabilities"], ["Total assets"]]}) == {"Sheet1": "bs"}
    assert columns([["Particulars", "31 March 2026", "31 March 2026"], ["a", 1, 2], ["b", 1, 2]])["twice"]


@pytest.mark.parametrize("raw", [b"not a workbook", b"PK\x03\x04broken"])
def test_a_file_that_cannot_be_opened(raw):
    with pytest.raises(ApiError):
        Statements(raw, 2026)


# ---- an FLA return in Excel ----
def filed(year_end=2025):
    parties = [{"id": 1, "kind": "fdi_10", "name": "Example Parent GmbH", "country": "Germany", "pct_prev": Decimal(55), "pct_cur": Decimal(60), "figures": {"cap.2.1.amtCur": "7.5", "cap.1.1.amtCur": "100"}},
               {"id": 2, "kind": "fdi_10", "name": "Second Investor Inc", "country": "United States", "pct_prev": None, "pct_cur": Decimal(12), "figures": {"cap.2.2.amtCur": "3"}},
               {"id": 3, "kind": "fdi_lt10", "name": None, "country": "Japan", "pct_prev": Decimal(2), "pct_cur": Decimal(2), "figures": {}},
               {"id": 4, "kind": "odi_10", "name": "Example Overseas Ltd", "country": "Singapore", "pct_prev": Decimal(60), "pct_cur": Decimal(60), "figures": {"currency": "SGD", "acc.3.2.amtCur": "1000", "acc.3.3.amtCur": "600", "acc.3.4.amtCur": "-50", "acc.3.6.amtCur": "62.5"}}]
    row = {"year_end": year_end, "particulars": {"name": "Example Private Limited", "pan": "AAAAA0000A", "cin": "U00000MH2000PTC000000", "contact": "A Person", "closing": f"{year_end}-03-31", "identification": form.SUBSIDIARY, "merged": "No", "listed": "No"},
           "figures": {"1.1a.shCur": "100000", "1.1a.amtCur": "10", "1.1a.amtPrev": "9", "1.1b.amtCur": "2", "eq2.amtCur": "6", "pps10.amtCur": "1", "2.2.amtCur": "0.5", "3.2.amtCur": "-4.25", "4.1.amtCur": "50", "6.1.amtCur": "12", "fdiFirst": "2019-06", "pfInPctCur": "1.5",
                       "pfIn.2.1.amtCur": "3", "otherLiab.1.1.amtCur": "8", "otherAsset.1.4.amtCur": "9", "piCountries": "2"}}
    return row, parties, workbook.write(row, parties, form.work_out(row["particulars"], row["figures"], parties))


def test_last_years_return_fills_the_previous_year():
    row, parties, raw = filed()
    got = returnfile.read(raw, 2026)
    assert got["year"] == 2025 and not got["notes"]
    assert {k: v for k, (v, _) in got["cells"].items()} == {"1.1a.shPrev": "100000", "1.1a.amtPrev": "10", "1.1b.amtPrev": "2", "eq2.amtPrev": "6", "pps10.amtPrev": "1", "2.2.amtPrev": "0.5", "3.2.amtPrev": "-4.25", "4.1.amtPrev": "50", "6.1.amtPrev": "12",
                                                             "fdiFirst": "2019-06", "pfInPctPrev": "1.5", "pfIn.2.1.amtPrev": "3", "otherLiab.1.1.amtPrev": "8", "otherAsset.1.4.amtPrev": "9", "piCountries": "2"}
    assert {k: v for k, (v, _) in got["particulars"].items()} == {k: v for k, v in {**row["particulars"], "closing": "2026-03-31"}.items() if k != "merged"}
    assert [(p["kind"], p["name"], p["country"], p["pct_prev"], p["pct_cur"]) for p in got["parties"]] == [
        ("fdi_10", "Example Parent GmbH", "Germany", 60, None), ("fdi_10", "Second Investor Inc", "United States", 12, None), ("fdi_lt10", None, "Japan", 2, None), ("odi_10", "Example Overseas Ltd", "Singapore", 60, None)]
    one, two, _, abroad = ({k: v for k, (v, _) in p["figures"].items()} for p in got["parties"])
    assert one == {"cap.1.1.amtPrev": "100", "cap.2.1.amtPrev": "7.5"} and two["cap.2.2.amtPrev"] == "3" and {k: abroad[k] for k in ("currency", "acc.3.2.amtPrev", "acc.3.4.amtPrev", "acc.3.6.amtPrev")} == {"currency": "SGD", "acc.3.2.amtPrev": "1000", "acc.3.4.amtPrev": "-50", "acc.3.6.amtPrev": "62.5"}


def test_the_same_years_return_fills_both_columns():
    row, parties, raw = filed(2026)
    got = returnfile.read(raw, 2026)
    assert {k: v for k, (v, _) in got["cells"].items()} == row["figures"] and got["particulars"]["merged"][0] == "No"
    assert [(p["pct_prev"], p["pct_cur"]) for p in got["parties"]] == [(p["pct_prev"], p["pct_cur"]) for p in parties]


def test_the_clients_layout_with_one_block_for_all_investors():
    heads = ["Name of the Non-Resident Investor", "Country", "% End March 2024", "% End March 2025"]
    block = [["FDI ≥10% — Capital (INR lakh)"], ["Type of Capital (INR Lakh)", "End March 2024", "End March 2025"], ["1.1 Liabilities to Direct Investor", 5, 6], ["2.1 Liabilities to Direct Investor", 1, 2]]
    start = [["Section 3 — Foreign Liabilities (FDI in India)"], ["End March 2025"], [], ["1. Investment in India under FDI Scheme (10% or more Equity)"], ["1.a.1 Month & Year of receiving FDI first time", "2019-06"], [], ["1.b FDI — Non-resident investors (≥ 10%)"], heads, ["Example Parent GmbH", "Germany", 50, 51]]
    one = returnfile.read(xlsx({"Section 3": [*start, [], *block]}), 2026)
    assert {k: v for k, (v, _) in one["parties"][0]["figures"].items()} == {"cap.1.1.amtPrev": "6", "cap.2.1.amtPrev": "2"} and one["cells"]["fdiFirst"][0] == "2019-06"
    two = returnfile.read(xlsx({"Section 3": [*start, ["Second Investor Inc", "USA", 12, 12], [], *block]}), 2026)
    assert not any(p["figures"] for p in two["parties"]) and any("one set of amounts for 2 investors" in n for n in two["notes"])


def test_another_file_is_refused_and_an_old_return_gives_details_only():
    with pytest.raises(ApiError):
        returnfile.read(xlsx({"Sheet": [["Anything"]]}), 2026)
    got = returnfile.read(filed(2020)[2], 2026)
    assert not [k for k in got["cells"] if "amt" in k] and got["particulars"]["pan"][0] == "AAAAA0000A" and any("not for this return's years" in n for n in got["notes"])
