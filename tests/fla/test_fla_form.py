"""The FLA form, its formulas and checks. The client's own dashboard is the reference (tests/fla/tools/client_fla.js);
where this one differs on purpose, the test says so."""
import io
import json
from datetime import date
from decimal import Decimal as D
from pathlib import Path

import pytest
from openpyxl import load_workbook

from app.fla import form, workbook
from app.fla.checks import check, percent_done
from app.fla.records import investor_type

CLIENT = json.loads((Path(__file__).parent / "fixtures" / "client_fla.json").read_text(encoding="utf-8"))
BLOCK_OF = {"fdi10cap": ("fdi_10", "cap."), "fdiLtCap": ("fdi_lt10", "cap."), "odi10cap": ("odi_10", "cap."), "odiLtCap": ("odi_lt10", "cap."), "dieFin": ("odi_10", "acc.")}


def ours(filing):
    """The client's filing as a return here: its one set of amounts goes to its one investor / overseas company."""
    figures = dict(filing["s2"])
    kinds = {k: {} for k in form.PARTIES}
    for store in (filing["s3"], filing["s4"]):
        for key, v in store.items():
            if "." not in key:
                continue
            block, cell = key.split(".", 1)
            if block in BLOCK_OF:
                kinds[BLOCK_OF[block][0]][BLOCK_OF[block][1] + cell] = v
            else:
                figures[key] = v
    p = lambda i, kind, e: {"id": i, "kind": kind, "name": e["name"], "country": e["country"], "figures": kinds[kind],                 # noqa: E731
                            "pct_prev": D(e["pctPrev"]) if e.get("pctPrev") else None, "pct_cur": D(e["pctCur"]) if e.get("pctCur") else None}
    blank = {"name": "x", "country": "x"}
    parties = [p(1, "fdi_10", filing["s3"]["fdiInvestors"][0]), p(2, "odi_10", filing["s4"]["dieList"][0]), p(3, "fdi_lt10", blank), p(4, "odi_lt10", blank)]
    return {k: v for k, v in filing["s1"].items() if k != "year"}, figures, parties


def close(a, b):
    return abs(float(a or 0) - float(b or 0)) < 2e-5


def test_the_form_has_the_clients_fields_and_rows():
    assert {f[0]: f[1] for f in CLIENT["particulars"] if f[0] != "year"} == {f["id"]: bool(f.get("required")) for f in form.PARTICULARS}
    assert {f[0]: f[2] for f in CLIENT["particulars"] if f[2]} == {f["id"]: f["options"] for f in form.PARTICULARS if f.get("options")}
    kind = lambda r: "calc" if "calc" in r or "pct" in r else "input"                                                                  # noqa: E731
    assert [[bool(b.get("shares")), [[r["id"], kind(r)] for r in b["rows"]]] for b in form.SECTION2] == CLIENT["section2"]
    for name, rows in CLIENT["blocks"].items():
        if name in BLOCK_OF:
            shape = form.PARTIES[BLOCK_OF[name][0]]
            here = shape["accounts"] if name == "dieFin" else shape["rows"]
            rows = [r for r in rows if r[1] != "text"]                                       # 3.1, the currency: one value here, not one a year
        else:
            here = next(b["rows"] for s in form.BLOCKS.values() for b in s if b["id"] == name)
        assert [[r["id"], kind(r)] for r in here] == rows, name


@pytest.mark.parametrize("n", range(len(CLIENT["cases"])))
def test_totals_are_the_clients(n):
    case = CLIENT["cases"][n]
    s1, figures, parties = ours(case["filing"])
    for k, v in figures.items():
        assert form.figure(k, v) is not None
    w = form.work_out(s1, figures, parties)
    for key, v in case["s2"].items():
        if key.startswith("2.3.sh"):
            continue
        assert close(w["values"][key], v), key
    by_kind = {p["kind"]: w["parties"][p["id"]] for p in parties}
    for key, v in case["blocks"].items():
        block, cell = key.split(".", 1)
        if block == "fdi10cap" and cell.startswith("1.0"):
            v = float(v) + dict(case["ofbv"]).get(cell[4:], 0)                               # the client fills 1.1 on screen; here it is part of the working
        if block == "odi10cap" and cell.startswith("1.0") and w["worked"][2].get(f"cap.1.1.{cell[4:]}"):
            continue                                                                         # the client leaves 1.1 abroad blank; its own guidance gives the formula used here
        got = by_kind[BLOCK_OF[block][0]][BLOCK_OF[block][1] + cell] if block in BLOCK_OF else w["values"][key]
        assert close(got, v), key
    for col, v in case["ofbv"]:
        assert close(w["parties"][1][f"cap.1.1.{col}"], v) and w["worked"][1][f"cap.1.1.{col}"]


@pytest.mark.parametrize("n", range(len(CLIENT["cases"])))
def test_the_clients_checks_are_all_made(n):
    case = CLIENT["cases"][n]
    s1, figures, parties = ours(case["filing"])
    found = check(s1, figures, parties, form.work_out(s1, figures, parties))
    says = lambda text: any(text in f["text"] for f in found)                                                                          # noqa: E731
    want = {"does not match Section 2": "The holdings in Section 3 add up to", "Net worth is negative": "The net worth is negative", "Exports (5.2) are nil": "exports (5.2) are blank", "Business activity is": "no sales are entered",
            "Non-resident equity (2.1) exceeds": "Non-resident capital (2.1) is more than"}
    for level, section, msg in case["findings"]:
        if "no equity capital amounts" in msg:
            continue                                                                         # the client checks before it fills 1.1 in
        assert next((says(v) for k, v in want.items() if k in msg), False), msg


def test_carrying_forward_is_the_clients():
    case = CLIENT["cases"][0]
    _, figures, parties = ours(case["filing"])
    s2 = {k: v for k, v in form.to_next_year(figures).items() if k in form.RETURN_CELLS and k.split(".")[0] not in ("pfIn", "otherLiab", "pfAbroad", "otherAsset")}
    assert s2 == {k: v for k, v in case["next"]["s2"].items() if v != ""}
    assert form.to_next_year({"acc.3.2.amtPrev": "1", "acc.3.2.amtCur": "2", "currency": "USD", "pfInPctCur": "3"}) == {"acc.3.2.amtPrev": "2", "currency": "USD", "pfInPctPrev": "3"}


# ---- values worked by hand ------------------------------------------------------------------------------------
def party(kind="fdi_10", **over):
    return {"id": 1, "kind": kind, "name": "Example Parent Inc", "country": "USA", "pct_prev": None, "pct_cur": D(40), "figures": {}, **over}


def test_equity_at_book_value_only_for_an_unlisted_company():
    figures = {"1.1a.amtCur": "100", "4.1.amtCur": "400", "eq2.amtCur": "40"}
    w = form.work_out({"listed": "No"}, figures, [party()])
    assert w["values"]["4.3.amtCur"] == 500 and w["parties"][1]["cap.1.1.amtCur"] == 200 and w["parties"][1]["cap.1.1.amtPrev"] is None
    listed = form.work_out({"listed": "Yes"}, figures, [party()])
    assert listed["parties"][1]["cap.1.1.amtCur"] is None
    assert any("closing price" in f["text"] for f in check({"listed": "Yes"}, figures, [party()], listed))
    half = form.work_out({"listed": "No"}, {"1.1a.amtCur": "100"}, [party()])                # reserves not entered yet: no half-made figure
    assert half["parties"][1]["cap.1.1.amtCur"] is None
    typed = form.work_out({"listed": "No"}, figures, [party(figures={"cap.1.1.amtCur": "150"})])
    assert typed["parties"][1]["cap.1.1.amtCur"] == 150 and not typed["worked"][1]
    assert any("gives 200" in f["text"] for f in check({"listed": "No"}, figures, [party(figures={"cap.1.1.amtCur": "150"})], typed))


def test_an_overseas_company_is_valued_from_its_accounts():
    acc = {"acc.3.2.amtCur": "1000", "acc.3.3.amtCur": "600", "acc.3.4.amtCur": "4000", "acc.3.6.amtCur": "80", "currency": "USD"}
    w = form.work_out({}, {}, [party("odi_10", figures=acc)])
    assert w["parties"][1]["acc.3.5.amtCur"] == 5000 and w["parties"][1]["cap.1.1.amtCur"] == D("2.4")         # 60% x 5,000 x 80 / 1,00,000
    assert form.work_out({}, {}, [party("odi_10", figures={k: v for k, v in acc.items() if k != "acc.3.6.amtCur"})])["parties"][1]["cap.1.1.amtCur"] is None


def test_several_investors_are_added_up():
    figures = {"1.1a.amtCur": "100", "4.1.amtCur": "0", "eq2.amtCur": "70"}
    w = form.work_out({"listed": "No"}, figures, [party(), party(id=2, name="Other", pct_cur=D(30), figures={"cap.2.1.amtCur": "5", "cap.2.2.amtCur": "7"})])
    assert w["sums"]["fdi_10"]["cap.1.0.amtCur"] == 70 and w["sums"]["fdi_10"]["cap.2.0.amtCur"] == -2 and w["sums"]["odi_10"]["cap.1.0.amtCur"] is None


@pytest.mark.parametrize("given,kept", [("1,23,456.50", "123456.5"), ("₹ 12", "12"), (0, "0"), ("0.00", "0"), ("", None), (None, None), ("100", "100"), ("-", None)])
def test_numbers_as_people_type_them(given, kept):
    assert form.number(given) == kept


def test_numbers_that_are_refused():
    assert form.number("(12.5)", signed=True) == "-12.5" and form.number("−3", signed=True) == "-3" and form.number("-0", signed=True) == "0"
    for bad, how in (("(12.5)", {}), ("abc", {}), ("1e5", {}), ("NaN", {}), ("1.5", {"whole": True}), ("1.2345678", {}), ("9" * 16, {}), (True, {}), ("1 2", {}), ([1], {})):
        with pytest.raises(ValueError):
            form.number(bad, **how)
    for bad in ("100.1", "-1", "x"):
        with pytest.raises(ValueError):
            form.percent(bad)
    assert form.party_figure("odi_10", "currency", "usd") == "USD"
    for bad in ("INR", "DOLLAR"):
        with pytest.raises(ValueError):
            form.party_figure("odi_10", "currency", bad)


def test_other_checks():
    said = lambda s1, fig, ps: " | ".join(f"{f['level']}: {f['text']}" for f in check(s1, fig, ps, form.work_out(s1, fig, ps)))        # noqa: E731
    assert "does not have to file" in said({}, {}, [])
    assert "country is missing" in said({}, {}, [party(country=None)]) and "country is India" in said({}, {}, [party(country="India ")])
    assert "less than 10%" in said({}, {}, [party(pct_cur=D(4))]) and "listed twice" in said({}, {}, [party(), party(id=2)])
    assert "largest holding listed is 40%" in said({"identification": form.SUBSIDIARY}, {}, [party()]) and "Above 50%" in said({"identification": form.ASSOCIATE}, {}, [party(pct_cur=D(60))])
    assert "no inward FDI" in said({"identification": form.OUTWARD_ONLY}, {}, [party()])
    assert "error: The holdings in Section 3 add up to 0%" in said({}, {"1.1a.amtCur": "10", "eq1.amtCur": "5"}, [])                      # nobody listed at all
    assert "in lakh, not rupees" in said({}, {"4.1.amtCur": "99999999"}, []) and "more shares" in said({}, {"1.1a.shCur": "10", "eq1.shCur": "11"}, [])
    assert "21 characters" in said({"cin": "AAB-1234"}, {}, []) and "21 characters" not in said({"cin": "AAB-1234", "identification": form.LLP}, {}, [])
    assert percent_done({}, {}) == 0 and form.due_date(2026) == date(2026, 7, 15)


def test_investor_types():
    assert [investor_type(*a) for a in (("PUB_VC", False, "X"), (None, True, "X"), ("PROMOTER_FOR", False, "Alpine GmbH"), (None, False, "Jane Doe"), (None, False, "Example Partners LLP"))] == [4, 3, 2, 1, 9]


def test_every_row_has_guidance_and_the_old_app_is_not_mentioned():
    text = (Path(form.__file__).parent / "guidance.json").read_text(encoding="utf-8")
    g = json.loads(text)
    rows = form.SECTION2_ROWS + [r for p in form.PARTIES.values() for r in p["rows"] + (p["accounts"] or [])] + [r for s in form.BLOCKS.values() for b in s for r in b["rows"]]
    assert {r.get("help", r["id"]) for r in rows} <= set(g) and {s["help"] for s in form.SINGLES.values()} <= set(g)
    assert not any(w in text.lower() for w in ("dashboard", "blue dot", "ⓘ", "password is"))


def test_the_workbook():
    row = {"year_end": 2026, "particulars": {"name": "=cmd()", "pan": "AAAAA0000A"}, "figures": {"1.1a.amtCur": "100", "1.1a.shCur": "1000000", "4.1.amtCur": "400.12345", "6.1.amtCur": "12", "fdiFirst": "2010-04", "pfInPctCur": "2.5", "otherLiab.1.1.amtCur": "7"}}
    parties = [party(), party(id=2, name="Second GmbH", pct_cur=D("12.5")), party("odi_10", id=3, name="Example Overseas", figures={"currency": "USD", "acc.3.2.amtCur": "5"})]
    wb = load_workbook(io.BytesIO(workbook.write(row, parties, form.work_out({"listed": "No"}, row["figures"], parties))))
    assert wb.sheetnames == ["Section 1", "Section 2", "Section 3", "Section 4"]
    cells = {ws.title: [[c.value for c in r] for r in ws.iter_rows()] for ws in wb}
    line = lambda sheet, label, nth=0: [r for r in cells[sheet] if r[0] == label][nth]                                                   # noqa: E731
    assert wb["Section 1"]["C4"].data_type == "s" and wb["Section 1"]["C4"].value == "=cmd()" and wb["Section 1"]["C3"].value == "2025-2026"
    assert line("Section 2", "(a) Ordinary / equity shares") == ["(a) Ordinary / equity shares", None, 1000000, None, 100]
    assert line("Section 2", "4.3 Net worth of the company")[2] == 500.12345 and line("Section 2", "6.1 Number of employees on payroll")[2] == 12
    assert len(wb["Section 2"].merged_cells.ranges) == 6
    eq = "1.1 Liabilities to direct investor"
    assert [line("Section 3", eq, n)[2] for n in range(3)] == [262.564811, 200.04938, 62.515431]                                           # the total, then each investor
    assert line("Section 3", "Portfolio holding %, current year")[1] == 2.5 and line("Section 3", "1.1 Trade credit")[2] == 7 and line("Section 4", "3.1 Reported foreign currency")[2] == "USD"
