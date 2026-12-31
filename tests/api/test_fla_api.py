"""FLA Return end to end through the API: starting and pre-filling, carrying forward, figures, investors, checks, status, Excel, history, access."""
import io
from datetime import date

import pytest
from openpyxl import load_workbook

TODAY = date.today()
Y = TODAY.year if TODAY > date(TODAY.year, 3, 31) else TODAY.year - 1       # the latest 31 March that has passed
FOREIGN_OWNED = 5                                                            # sample company: 50,000 of 1,50,000 shares held in Germany


def new(sess, company, year_end, **more):
    return sess.ok(sess.post(f"/companies/{company}/fla", {"year_end": year_end, **more}), 201)


def url(d, rest=""):
    return f"/fla/{d['return']['id']}{rest}"


def edit(sess, d, **body):
    return sess.patch(url(d), {"updated_at": d["return"]["updated_at"], **body})


def move(sess, d, to, **more):
    return sess.post(url(d, "/status"), {"status": to, "updated_at": d["return"]["updated_at"], **more})


def drop(sess, d):
    sess.ok(sess.post(url(d, "/archive")))


@pytest.fixture
def manager(admin):
    """The sample manager does not work on the foreign-owned company; the administrator does."""
    return admin


@pytest.fixture
def ret(manager):
    """A fresh return of the foreign-owned company, put away afterwards so its year is free again."""
    d = new(manager, FOREIGN_OWNED, Y)
    yield d
    drop(manager, d)


COMPLETE = {"contact": "A Person", "designation": "Director", "mobile": "0000000000", "emailHead": "head@example.com", "emailContact": "contact@example.com", "coType": "Others",
            "techCollab": "No", "anyBusiness": "Yes", "pan": "AAAAA0000A", "identification": "Associate of Foreign Entity (single foreign investor holds 10%–50% of equity)"}


def complete(sess, d):
    return sess.ok(edit(sess, d, particulars=COMPLETE, figures={"1.1a.amtCur": "15", "1.1a.amtPrev": "15", "4.1.amtCur": "85", "4.1.amtPrev": "45", "3.2.amtCur": "40", "5.1.amtCur": "100", "5.2.amtCur": "50"}))


def test_a_return_is_filled_from_the_records(manager, ret):
    r, p = ret["return"], ret["parties"]
    assert (r["status"], r["year"], ret["due_on"]) == ("Draft", f"{Y - 1}-{Y}", f"{Y}-07-15") and r["particulars"]["cin"] == ret["company"]["cin"] and r["particulars"]["listed"] == "No"
    assert [(x["kind"], x["name"], x["country"], float(x["pct_cur"])) for x in p] == [("fdi_10", "Alpine Capital GmbH", "Germany", 33.333333)]
    assert r["figures"]["eq2.amtCur"] == "5" and r["figures"]["eq2.shCur"] == "50000" and any("Foreign shareholders" in n for n in ret["filled"])
    assert r["figures"] == manager.ok(manager.get(url(ret)))["return"]["figures"]
    listed = manager.ok(manager.get(f"/companies/{FOREIGN_OWNED}/fla"))
    assert listed["returns"][0]["year_end"] == Y and listed["suggested_year"] >= Y
    assert manager.post(f"/companies/{FOREIGN_OWNED}/fla", {"year_end": Y}).status_code == 409
    for bad in ({}, {"year_end": "2025"}, {"year_end": 1990}, {"year_end": Y + 5}, {"year_end": Y - 3, "is_provisional": "x"}, {"year_end": Y, "status": "Filed"}):
        assert manager.post(f"/companies/{FOREIGN_OWNED}/fla", bad).status_code == 422, bad


def test_figures_are_kept_and_worked_out(manager, ret):
    d = complete(manager, ret)
    party = str(d["parties"][0]["id"])
    assert d["work"]["values"]["4.3.amtCur"] == "100" and d["work"]["parties"][party]["cap.1.1.amtCur"] == "33.333333" and d["work"]["percent"] == 100
    assert not [f for f in d["work"]["findings"] if f["level"] == "error"], d["work"]["findings"]
    d2 = manager.ok(edit(manager, d, figures={"5.1.amtCur": None, "4.1.amtCur": "(1,000.5)"}))
    assert "5.1.amtCur" not in d2["return"]["figures"] and d2["return"]["figures"]["4.1.amtCur"] == "-1000.5" and d2["return"]["figures"]["5.2.amtCur"] == "50"
    assert edit(manager, d, notes="old page").json()["error"]["code"] == "stale"
    bad = edit(manager, d2, figures={"5.1.amtCur": "ten", "1.0.amtCur": "5", "6.1.amtCur": "1.5"}, particulars={"listed": "Maybe", "closing": "soon"}).json()["error"]["fields"]
    assert set(bad) == {"5.1.amtCur", "1.0.amtCur", "6.1.amtCur"} | {"listed", "closing"}             # a total cannot be typed
    assert manager.patch(url(d2), {"figures": {}}).status_code == 422 and edit(manager, d2, status="Filed").status_code == 422
    for junk in (5, [1], "x"):
        assert edit(manager, d2, figures=junk).status_code == 422


def test_working_out_saves_nothing(manager, ret):
    w = manager.ok(manager.post(url(ret, "/work-out"), {"figures": {"1.1a.amtCur": "15", "4.1.amtCur": "85"}, "party": {"id": ret["parties"][0]["id"], "pct_cur": "50"}}))
    assert w["values"]["4.3.amtCur"] == "100" and w["parties"][str(ret["parties"][0]["id"])]["cap.1.1.amtCur"] == "50"
    w = manager.ok(manager.post(url(ret, "/work-out"), {"party": {"kind": "odi_10", "name": "New", "figures": {"acc.3.2.amtCur": "2", "acc.3.4.amtCur": "3"}}}))
    assert w["parties"]["0"]["acc.3.5.amtCur"] == "5"
    assert manager.post(url(ret, "/work-out"), {"party": "x"}).status_code == 422 and manager.post(url(ret, "/work-out"), {"party": {"kind": "zz"}}).status_code == 422
    assert manager.ok(manager.get(url(ret)))["return"]["figures"] == ret["return"]["figures"]


def test_investors_and_overseas_companies(manager, ret):
    add = lambda **b: manager.post(url(ret, "/parties"), b)                                                                            # noqa: E731
    d = manager.ok(add(kind="odi_10", name="Example Overseas Pte Ltd", country="Singapore", pct_cur="60", figures={"currency": "sgd", "acc.3.2.amtCur": "100", "acc.3.3.amtCur": "60", "acc.3.4.amtCur": "400", "acc.3.6.amtCur": "62.5"}), 201)
    p = next(x for x in d["parties"] if x["kind"] == "odi_10")
    assert p["figures"]["currency"] == "SGD" and d["work"]["parties"][str(p["id"])]["cap.1.1.amtCur"] == "0.1875" and d["work"]["worked"][str(p["id"])]
    d = manager.ok(add(kind="fdi_lt10", country="France", pct_cur="2"), 201)
    assert add(kind="fdi_lt10", name="x").json()["error"]["fields"].keys() == {"country"} and add(kind="fdi_10", country="x").json()["error"]["fields"].keys() == {"name"}
    assert add(kind="fdi_10", name="x", pct_cur="101").status_code == 422 and add(name="x").status_code == 422 and add(kind="fdi_10", name="x", figures={"acc.3.2.amtCur": "1"}).status_code == 422
    one = f"/parties/{p['id']}"
    changed = manager.ok(manager.patch(url(ret, one), {"pct_cur": "55", "figures": {"cap.2.1.amtCur": "9"}, "updated_at": p["updated_at"]}))
    q = next(x for x in changed["parties"] if x["id"] == p["id"])
    assert float(q["pct_cur"]) == 55 and q["figures"]["acc.3.2.amtCur"] == "100" and q["figures"]["cap.2.1.amtCur"] == "9"
    assert manager.patch(url(ret, one), {"pct_cur": "50", "updated_at": p["updated_at"]}).json()["error"]["code"] == "stale" and manager.patch(url(ret, one), {"pct_cur": "50"}).status_code == 422
    gone = manager.ok(manager.post(url(ret, one + "/archive")))
    assert p["id"] not in [x["id"] for x in gone["parties"]] and manager.post(url(ret, one + "/archive")).status_code == 404


def test_ready_filed_and_reopened(manager, ret):
    r = move(manager, ret, "Ready")
    assert r.status_code == 409 and r.json()["error"]["code"] == "not_ready"
    d = complete(manager, ret)
    assert move(manager, d, "Filed", filed_on=TODAY.isoformat()).status_code == 409
    d = manager.ok(move(manager, d, "Ready"))
    assert not d["can_edit"] and edit(manager, d, notes="x").json()["error"]["code"] == "not_draft"
    assert manager.post(url(d, "/parties"), {"kind": "fdi_10", "name": "x"}).status_code == 409 and manager.post(url(d, "/fill")).status_code == 409
    for bad in (None, "soon", f"{Y}-03-31", "2999-01-01"):
        assert move(manager, d, "Filed", filed_on=bad).status_code == 422, bad
    d = manager.ok(move(manager, d, "Filed", filed_on=TODAY.isoformat()))
    assert d["return"]["filed_on"] == TODAY.isoformat() and d["days_left"] is None
    d = manager.ok(move(manager, d, "Draft"))
    assert d["return"]["filed_on"] is None and d["can_edit"]


def test_next_year_starts_from_this_years_figures(manager):
    last = complete(manager, new(manager, FOREIGN_OWNED, Y - 1))
    manager.ok(manager.post(url(last, "/parties"), {"kind": "fdi_10", "name": "Left the Company BV", "country": "Netherlands", "pct_prev": "12", "pct_cur": "0", "figures": {"cap.1.1.amtCur": "0"}}), 201)
    d = new(manager, FOREIGN_OWNED, Y)
    try:
        r = d["return"]
        assert r["carried_from_id"] == last["return"]["id"] == d["previous_id"] and "Carried forward" in d["filled"][0]
        assert r["figures"]["4.1.amtPrev"] == "85" and "4.1.amtCur" not in r["figures"] and r["figures"]["eq2.amtCur"] == "5"      # this year's holding from the register
        assert r["particulars"]["contact"] == "A Person" and "anyBusiness" not in r["particulars"] and r["particulars"]["closing"] == f"{Y}-03-31"
        assert [p["name"] for p in d["parties"]] == ["Alpine Capital GmbH"]
        p = d["parties"][0]
        assert p["figures"]["cap.1.1.amtPrev"] == "33.333333" and (float(p["pct_prev"]), float(p["pct_cur"])) == (33.333333, 33.333333)
        d = manager.ok(edit(manager, d, figures={"4.1.amtPrev": "80"}))
        assert any("last year's return has 85" in f["text"] for f in d["work"]["findings"])
    finally:
        drop(manager, d)
        drop(manager, last)


def test_the_paid_up_capital_comes_from_the_records(manager):
    d = new(manager, 2, 2025)                                                      # sample: ₹1.5 crore in 15,00,000 shares at 31 March 2025; its CIN begins with L but it is not ticked as listed
    try:
        assert d["return"]["figures"]["1.1a.amtCur"] == "150" and d["return"]["figures"]["1.1a.shCur"] == "1500000" and d["return"]["particulars"].get("listed") is None and not d["parties"]
    finally:
        drop(manager, d)


def test_a_year_that_has_not_ended_takes_nothing_from_the_register(manager, ret):
    d = new(manager, FOREIGN_OWNED, Y + 1)
    try:
        assert not [k for k in d["return"]["figures"] if k.endswith("Cur")] and d["parties"][0]["pct_cur"] is None and float(d["parties"][0]["pct_prev"]) == 33.333333
        assert not any("first FDI" in n for n in d["filled"])                      # carried forward, not filled again
        complete(manager, d)
        d = manager.ok(manager.get(url(d)))
        assert move(manager, d, "Ready").status_code == 409
    finally:
        drop(manager, d)


def test_filling_again_leaves_what_was_typed(manager, ret):
    d = manager.ok(edit(manager, ret, figures={"eq2.amtCur": "6", "eq2.shCur": None}))
    d = manager.ok(manager.post(url(d, "/fill")))
    assert d["return"]["figures"]["eq2.amtCur"] == "6" and "eq2.shCur" not in d["return"]["figures"] and len(d["parties"]) == 1 and "nothing to add" in d["filled"][0]


def test_an_archived_return(manager, ret):
    other = None
    drop(manager, ret)
    assert edit(manager, ret, notes="x").status_code == 409
    try:
        other = new(manager, FOREIGN_OWNED, Y)
        assert manager.post(url(ret, "/restore")).status_code == 409
    finally:
        drop(manager, other)
    manager.ok(manager.post(url(ret, "/restore")))
    assert manager.ok(manager.get(url(ret)))["can_edit"]


def test_excel_and_history(manager, ret):
    d = complete(manager, ret)
    r = manager.get(url(d, "/workbook"))
    assert r.status_code == 200 and load_workbook(io.BytesIO(r.content)).sheetnames == ["Section 1", "Section 2", "Section 3", "Section 4"]
    h = manager.ok(manager.get(url(d, "/history")))["entries"]
    assert h[0]["what"] == "Return" and h[0]["changes"]["4.1 Reserves and surplus (current year)"] == {"from": None, "to": "85"} and h[0]["changes"]["Designation"]["to"] == "Director"
    assert any(e["what"] == "Investor: Alpine Capital GmbH" and e["operation"] == "INSERT" for e in h) and not any("figures" in e["changes"] for e in h)


def test_who_may_see_and_change_it(manager, client, anon, ret):
    form = manager.ok(manager.get("/fla/form"))
    assert len(form["particulars"]) == 19 and form["guidance"]["topic:ofbv"] and anon.get("/fla/form").status_code == 401
    assert anon.get(url(ret)).status_code == 401 and client.get(url(ret)).status_code in (403, 404) and client.get(f"/companies/{FOREIGN_OWNED}/fla").status_code in (403, 404)
    for call in (client.patch(url(ret), {"notes": "x"}), client.post(url(ret, "/archive")), client.post(url(ret, "/work-out"), {}), client.post(f"/companies/{FOREIGN_OWNED}/fla", {"year_end": Y - 5}), client.get(url(ret, "/history")), client.get(url(ret, "/workbook"))):
        assert call.status_code in (403, 404)
    assert manager.post("/entities/fla_return", {"company_id": FOREIGN_OWNED, "year_end": 2020}).status_code == 405
    row = manager.ok(manager.get(f"/entities/fla_return/{ret['return']['id']}"))
    assert row and manager.patch(f"/entities/fla_return/{ret['return']['id']}", {"status": "Filed"}).status_code == 422


def test_someone_who_may_only_read(client, admin):
    readable = client.ok(client.get("/companies"))["companies"][0]["id"]
    d = new(admin, readable, Y - 4)
    try:
        assert not client.ok(client.get(url(d)))["can_write"]
        assert client.patch(url(d), {"notes": "x", "updated_at": d["return"]["updated_at"]}).status_code == 403 and move(client, d, "Ready").status_code == 403
        assert client.post(url(d, "/parties"), {"kind": "fdi_10", "name": "x"}).status_code == 403 and client.post(f"/companies/{readable}/fla", {"year_end": Y - 5}).status_code == 403
    finally:
        drop(admin, d)
