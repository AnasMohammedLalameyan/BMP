"""Private Placement end to end through the API: starting an issue, its checklist, approvals, dates, allottees, required
documents, compliance check, history, and who may do what."""
from datetime import date, timedelta

import pytest

from app.placement.steps import DATE_FIELDS, REQUIRED_DOCUMENTS, STEPS

START = date(2026, 4, 1)


def new(sess, company=2, **over):
    body = {"security_type": "Equity Shares", "start_date": START.isoformat(), **over}
    return sess.ok(sess.post(f"/companies/{company}/placements", body), 201)


def step(d, key):
    return next(s for s in d["steps"] if s["step_key"] == key)


def load(sess, d):
    return sess.ok(sess.get(f"/placements/{d['placement']['id']}"))


def edit(sess, d, **body):
    return sess.patch(f"/placements/{d['placement']['id']}", {"updated_at": d["placement"]["updated_at"], **body})


def move(sess, d, key, status, **body):
    return sess.post(f"/placements/{d['placement']['id']}/steps/{step(d, key)['id']}/status", {"status": status, **body})


def approve(manager, admin, d, key):
    c = manager.ok(manager.post(f"/activities/tasks/{step(d, key)['id']}/confirmations"), 201)["confirmation"]
    admin.ok(admin.post(f"/confirmations/{c['id']}/confirm"))


def finish(manager, admin, d, key, on=None):
    """Complete a step, with its approval when it needs one."""
    if step(d, key)["requires_confirmation"]:
        approve(manager, admin, d, key)
    return manager.ok(move(manager, d, key, "completed", **({"done_on": on} if on else {})))


# ---- starting ------------------------------------------------------------------------------------
def test_starting_an_issue_creates_its_checklist_and_document_register(manager):
    d = new(manager, number_of_securities=1000)
    p = d["placement"]
    assert p["status"] == "Open" and p["reference"].startswith("PP-2026-") and p["due_date"] == "2026-06-20"        # start + 80 days
    assert [s["step_key"] for s in d["steps"]] == list(STEPS)                                                        # the code's table and the template agree
    assert [s["number"] for s in d["steps"]] == ["1", "", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"]
    offsets = [(date.fromisoformat(s["due_date"]) - START).days for s in d["steps"]]
    assert offsets == [0, 1, 4, 5, 7, 7, 8, 9, 9, 10, 11, 15, 15]                                                    # the firm's sheet
    assert [s["step_key"] for s in d["steps"] if s["requires_confirmation"]] == ["APPOINT_VALUER", "OFFER_BOARD_MEETING", "EGM", "ALLOTMENT_MEETING"]
    assert [(r["sr_no"], r["status"]) for r in d["required_documents"]] == [(i, "Pending") for i in range(1, len(REQUIRED_DOCUMENTS) + 1)]
    assert d["progress"] == 0 and d["counted"] == 13
    # the share capital already on record is filled in
    assert p["existing_equity_shares"] == 1500000 and p["authorised_equity_shares"] == 2000000 and d["capital"]["after_shares"] == 1501000


def test_no_date_of_a_past_matter_is_left_in_the_checklist(manager):
    text = " ".join(s["title"] + s["instructions"] for s in new(manager)["steps"])
    assert "2026" not in text and "May," not in text and " May " not in text


def test_references_are_numbered_per_company_and_year(manager):
    a, b = new(manager, 3)["placement"]["reference"], new(manager, 3)["placement"]["reference"]
    assert int(b[-3:]) == int(a[-3:]) + 1
    assert new(manager, 4)["placement"]["reference"] == "PP-2026-001"
    assert new(manager, 4, start_date="2027-01-05")["placement"]["reference"] == "PP-2027-001"


def test_what_starting_refuses(manager, admin):
    bad = manager.post("/companies/2/placements", {"security_type": "Equity Shares"})
    assert bad.status_code == 422 and "start_date" in bad.json()["error"]["fields"]
    assert manager.post("/companies/2/placements", {"start_date": "2026-04-01"}).status_code == 422
    assert manager.post("/companies/2/placements", {"start_date": "2026-04-01", "security_type": "Gold"}).status_code == 422
    r = manager.post("/companies/2/placements", {"start_date": "2026-04-01", "security_type": "Warrants", "reference": "MINE", "status": "Completed"})
    assert r.status_code == 422 and set(r.json()["error"]["fields"]) == {"reference", "status"}
    assert admin.post("/entities/private_placement", {"company_id": 2}).status_code == 405                 # never without its checklist


# ---- the checklist ---------------------------------------------------------------------------------
def test_steps_follow_their_order_need_approval_and_record_their_date(manager, admin):
    d = new(manager)
    r = move(manager, d, "OFFER_BOARD_MEETING", "completed", done_on="2026-04-06")
    assert r.status_code == 409 and r.json()["error"]["code"] == "blocked"
    r = move(manager, d, "APPOINT_VALUER", "completed")
    assert r.status_code == 409 and r.json()["error"]["code"] == "needs_confirmation"
    finish(manager, admin, d, "APPOINT_VALUER")
    d = finish(manager, admin, d, "OFFER_BOARD_NOTICE")
    assert d["placement"]["status"] == "In Progress" and d["done"] == 2 and d["progress"] == 15
    approve(manager, admin, d, "OFFER_BOARD_MEETING")
    # the date is asked for, and nothing is half-saved without it
    r = move(manager, d, "OFFER_BOARD_MEETING", "completed")
    assert r.status_code == 422 and "done_on" in r.json()["error"]["fields"]
    assert step(load(manager, d), "OFFER_BOARD_MEETING")["status"] == "not_started"
    future = move(manager, d, "OFFER_BOARD_MEETING", "completed", done_on=(date.today() + timedelta(days=3)).isoformat())
    assert future.status_code == 422 and "future" in future.json()["error"]["message"]
    assert step(load(manager, d), "OFFER_BOARD_MEETING")["status"] == "not_started"
    d = manager.ok(move(manager, d, "OFFER_BOARD_MEETING", "completed", done_on="2026-04-06"))
    s = step(d, "OFFER_BOARD_MEETING")
    assert s["status"] == "completed" and s["date"] == "2026-04-06" == d["placement"]["board_meeting_date"] and s["completed_by_name"] == manager.user["name"]


def test_a_whole_issue_can_be_completed_and_reopened(manager, admin):
    d = new(manager)
    r = edit(manager, d, status="Completed")
    assert r.status_code == 409 and r.json()["error"]["code"] == "steps_open"
    days = {"OFFER_BOARD_MEETING": "2026-04-05", "EGM": "2026-04-28", "FILE_MGT14": "2026-04-30", "ISSUE_PAS4": "2026-05-02", "RECEIVE_MONEY": "2026-05-05",
            "ALLOTMENT_MEETING": "2026-05-08", "FILE_PAS3": "2026-05-15", "SHARE_CERTIFICATES": "2026-06-10"}
    d = manager.ok(move(manager, d, "ALLOTMENT_NOTICE", "skipped"))
    for key in STEPS:
        if key != "ALLOTMENT_NOTICE":
            d = finish(manager, admin, d, key, days.get(key))
    assert d["progress"] == 100 and d["counted"] == 12
    d = manager.ok(edit(manager, d, status="Completed"))
    levels = {f["title"]: f["level"] for f in manager.ok(manager.get(f"/placements/{d['placement']['id']}/compliance"))["findings"]}
    assert all(levels[t] == "pass" for t in levels if "within" in t and "FC-GPR" not in t)
    assert manager.ok(move(manager, d, "REGISTER_MGT1", "in_progress"))["placement"]["status"] == "In Progress"


def test_a_linked_meeting_supplies_the_date_once_it_is_held(manager, admin, owner):
    d = new(manager)
    board = [m for m in d["meetings"]["board_meeting_id"] if m["status"] == "held"][0]
    d = manager.ok(edit(manager, d, board_meeting_id=board["id"]))
    assert step(d, "OFFER_BOARD_MEETING")["date"] == board["meeting_date"] and d["placement"]["board_meeting_date"] is None
    # a different date typed by hand is used, and pointed out
    d = manager.ok(edit(manager, d, board_meeting_date="2020-01-02"))
    assert step(d, "OFFER_BOARD_MEETING")["date"] == "2020-01-02"
    titles = [f["title"] for f in manager.ok(manager.get(f"/placements/{d['placement']['id']}/compliance"))["findings"]]
    assert "Board Meeting approving the offer: two dates" in titles
    # a Board Meeting is not a general meeting, and another company's meeting is refused
    r = edit(manager, d, general_meeting_id=board["id"])
    assert r.status_code == 422 and "general_meeting_id" in r.json()["error"]["fields"]
    other = owner.execute("SELECT id FROM core.meeting WHERE company_id = 1 LIMIT 1").fetchone()["id"]
    assert edit(manager, d, board_meeting_id=other).status_code == 422


def test_due_date_person_and_remarks_of_a_step(manager, admin, client):
    d = new(manager)
    s = step(d, "EGM_NOTICE")
    url = f"/placements/{d['placement']['id']}/steps/{s['id']}"
    assert manager.user["id"] in [u["id"] for u in d["people"]]
    r = manager.ok(manager.patch(url, {"assigned_to": admin.user["id"], "due_date": "2026-04-20", "notes": "Shorter notice", "updated_at": s["updated_at"]}))
    t = step(r, "EGM_NOTICE")
    assert (t["assigned_name"], t["due_date"], t["notes"]) == (admin.user["name"], "2026-04-20", "Shorter notice")
    stale = manager.patch(url, {"notes": "x", "updated_at": s["updated_at"]})
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale"
    assert manager.patch(url, {"notes": "x"}).status_code == 422
    outsider = manager.patch(url, {"assigned_to": client.user["id"], "updated_at": t["updated_at"]})        # reads another company only
    assert outsider.status_code == 422 and "assigned_to" in outsider.json()["error"]["fields"]
    # a step of another issue cannot be reached through this one
    foreign = step(new(manager), "EGM_NOTICE")
    assert manager.patch(f"/placements/{d['placement']['id']}/steps/{foreign['id']}", {"notes": "x", "updated_at": foreign["updated_at"]}).status_code == 404
    assert manager.post(f"/placements/{d['placement']['id']}/steps/{foreign['id']}/status", {"status": "in_progress"}).status_code == 404


def test_moving_the_start_date_moves_open_steps_but_not_the_ones_set_by_hand(manager):
    d = new(manager)
    s = step(d, "EGM_NOTICE")
    d = manager.ok(manager.patch(f"/placements/{d['placement']['id']}/steps/{s['id']}", {"due_date": "2026-05-01", "updated_at": s["updated_at"]}))
    d = manager.ok(move(manager, d, "OFFER_BOARD_NOTICE", "completed"))
    d = manager.ok(edit(manager, d, start_date="2026-04-11"))
    assert step(d, "EGM")["due_date"] == "2026-04-18" and step(d, "EGM_NOTICE")["due_date"] == "2026-05-01"
    assert step(d, "OFFER_BOARD_NOTICE")["due_date"] == "2026-04-02"                       # already done: left alone
    assert d["placement"]["due_date"] == "2026-06-30"


def test_a_cancelled_or_archived_issue_stops_reminding(manager):
    def overdue():
        o = manager.ok(manager.get("/notifications"))
        c = next(c for c in o["companies"] if c["company_id"] == 4)
        return sum(i["kind"] == "overdue_tasks" and i["view"] == "/activities-dashboard#/placements" for i in c["items"])
    before = overdue()
    d = new(manager, 4, start_date="2024-04-01")
    assert overdue() == before + 13
    d = manager.ok(edit(manager, d, status="Cancelled"))
    assert overdue() == before
    assert move(manager, d, "OFFER_BOARD_NOTICE", "completed").status_code == 409
    d = manager.ok(edit(manager, d, status="Open"))
    assert overdue() == before + 13
    pid = d["placement"]["id"]
    manager.ok(manager.post(f"/placements/{pid}/archive"))
    assert overdue() == before
    assert edit(manager, load(manager, d), notes="x").status_code == 409
    listed = lambda **q: [p["id"] for p in manager.ok(manager.get("/companies/4/placements", params=q))["placements"]]     # noqa: E731
    assert pid not in listed() and pid in listed(archived="true")
    manager.ok(manager.post(f"/placements/{pid}/restore"))
    assert pid in listed() and overdue() == before + 13


# ---- details -----------------------------------------------------------------------------------------
def test_every_detail_is_saved_and_a_stale_edit_is_refused(manager):
    d = new(manager)
    body = {"security_type": "Preference Shares (CCPS)", "number_of_securities": 500, "face_value": "10", "premium": "90.5", "issue_price": "100.5",
            "total_amount": "50250", "valuer_name": "R. Valuer", "valuation_relevant_date": "2026-03-20", "bank_account_no": "TEST-ACCOUNT-1",
            "officer_name": "An Officer", "security_terms": "Convertible 1:1", "notes": "n"}
    r = manager.ok(edit(manager, d, **body))["placement"]
    for k, v in body.items():
        assert (float(r[k]) == float(v)) if k in ("face_value", "premium", "issue_price", "total_amount") else r[k] == v, k
    stale = edit(manager, d, notes="older copy")
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "stale"
    assert manager.patch(f"/placements/{r['id']}", {"notes": "x"}).status_code == 422
    now = load(manager, d)
    for body in ({"reference": "X"}, {"company_id": 3}, {"start_date": None}, {"number_of_securities": -1}, {"nonsense": 1}):
        assert edit(manager, now, **body).status_code == 422, body


def test_an_event_date_cannot_be_in_the_future(manager):
    d = new(manager)
    ahead = (date.today() + timedelta(days=2)).isoformat()
    r = edit(manager, d, **{f: ahead for f in DATE_FIELDS})
    assert r.status_code == 422 and set(r.json()["error"]["fields"]) == set(DATE_FIELDS) and len(DATE_FIELDS) == 9


def test_the_generic_record_screen_cannot_break_the_link_to_the_checklist(admin):
    p = new(admin)["placement"]
    for body in ({"status": "Completed"}, {"start_date": "2020-01-01"}, {"activity_instance_id": 1}):
        assert admin.patch(f"/entities/private_placement/{p['id']}", {**body, "updated_at": p["updated_at"]}).status_code == 422


# ---- allottees ----------------------------------------------------------------------------------------
def test_allottees_are_listed_totalled_searched_and_removed(manager, owner):
    d = new(manager, number_of_securities=300, issue_price="100")
    pid = d["placement"]["id"]
    before = owner.execute("SELECT (SELECT count(*) FROM core.shareholder) AS s, (SELECT count(*) FROM core.allotment) AS a").fetchone()
    a = manager.ok(manager.post(f"/placements/{pid}/allottees", {"name": "First Person", "pan": " abcde1234f ", "number_of_securities": 100, "amount_received": "10000"}), 201)["row"]
    manager.ok(manager.post(f"/placements/{pid}/allottees", {"name": "Fund LLP", "number_of_securities": 200, "amount_payable": "15000", "is_excluded_from_limit": True,
                                                              "is_non_resident": True}), 201)
    assert a["pan"] == "ABCDE1234F"
    out = manager.ok(manager.get(f"/placements/{pid}/allottees"))
    assert [r["name"] for r in out["rows"]] == ["First Person", "Fund LLP"] and [float(r["due"]) for r in out["rows"]] == [10000, 15000]
    f = out["figures"]
    assert (f["listed"], f["counted"], f["securities"], float(f["payable"]), float(f["received"]), f["without_pan"], f["non_resident"]) == (2, 1, 300, 25000, 10000, 1, 1)
    assert [r["name"] for r in manager.ok(manager.get(f"/placements/{pid}/allottees", params={"q": "fund"}))["rows"]] == ["Fund LLP"]
    page = manager.ok(manager.get(f"/placements/{pid}/allottees", params={"page": 2, "size": 1}))
    assert page["total"] == 2 and [r["name"] for r in page["rows"]] == ["Fund LLP"]
    levels = {x["title"]: x["level"] for x in manager.ok(manager.get(f"/placements/{pid}/compliance"))["findings"]}
    assert levels["Allottee list adds up to the issue"] == "pass" and levels["Allottee PAN"] == "warn"
    url = f"/placements/{pid}/allottees/{a['id']}"
    b = manager.ok(manager.patch(url, {"number_of_securities": 150, "updated_at": a["updated_at"]}))["row"]
    assert b["number_of_securities"] == 150
    assert manager.patch(url, {"number_of_securities": 1, "updated_at": a["updated_at"]}).status_code == 409
    r = manager.patch(url, {"distinctive_from": 10, "distinctive_to": 5, "updated_at": b["updated_at"]})
    assert r.status_code == 422 and "distinctive_to" in r.json()["error"]["fields"]
    assert manager.post(f"/placements/{pid}/allottees", {"pan": "X"}).status_code == 422
    other = new(manager)["placement"]["id"]                                                       # not through another issue
    assert manager.patch(f"/placements/{other}/allottees/{a['id']}", {"name": "x", "updated_at": b["updated_at"]}).status_code == 404
    manager.ok(manager.post(url + "/archive"))
    assert manager.ok(manager.get(f"/placements/{pid}/allottees"))["figures"]["listed"] == 1
    # proposed people never reach the official records
    assert owner.execute("SELECT (SELECT count(*) FROM core.shareholder) AS s, (SELECT count(*) FROM core.allotment) AS a").fetchone() == before


def test_the_200_person_limit_looks_across_the_years_issues_of_the_same_security(manager):
    title = "No more than 200 persons in a financial year"
    verdict = lambda d: next(f for f in manager.ok(manager.get(f"/placements/{d['placement']['id']}/compliance"))["findings"] if f["title"] == title)["level"]   # noqa: E731
    kind = {"security_type": "Optionally Convertible Debentures (OCD)"}                        # not used by the other tests
    a = new(manager, 3, identified_persons=150, start_date="2025-06-01", **kind)
    assert verdict(a) == "pass"
    new(manager, 3, identified_persons=100, start_date="2026-04-01", **kind)                   # next financial year
    new(manager, 3, identified_persons=100, start_date="2025-06-01", security_type="Warrants") # another kind of security
    assert verdict(a) == "pass"
    b = new(manager, 3, identified_persons=51, start_date="2026-03-31", **kind)
    assert verdict(a) == verdict(b) == "fail"
    manager.ok(edit(manager, b, status="Cancelled"))
    assert verdict(a) == "pass"


# ---- required documents, history -----------------------------------------------------------------------
def test_the_document_register_is_kept_up(manager, owner):
    d = new(manager)
    r = d["required_documents"][5]
    url = f"/placements/{d['placement']['id']}/required-documents/{r['id']}"
    d2 = manager.ok(manager.patch(url, {"status": "Drafted", "remarks": "With the client", "updated_at": r["updated_at"]}))
    assert (d2["required_documents"][5]["status"], d2["required_documents"][5]["remarks"]) == ("Drafted", "With the client")
    assert manager.patch(url, {"status": "Filed", "updated_at": r["updated_at"]}).status_code == 409
    fresh = d2["required_documents"][5]["updated_at"]
    assert manager.patch(url, {"status": "Lost", "updated_at": fresh}).status_code == 422
    assert manager.patch(url, {"placement_id": 1, "updated_at": fresh}).status_code == 422
    other = owner.execute("SELECT id FROM core.document WHERE company_id = 1 LIMIT 1").fetchone()
    if other:
        assert manager.patch(url, {"document_id": other["id"], "updated_at": fresh}).status_code == 422


def test_the_history_tells_who_changed_what(manager, admin):
    d = new(manager)
    pid = d["placement"]["id"]
    d = manager.ok(edit(manager, d, valuer_name="R. Valuer"))
    manager.ok(manager.post(f"/placements/{pid}/allottees", {"name": "First Person"}), 201)
    s = step(d, "APPOINT_VALUER")
    manager.ok(manager.patch(f"/placements/{pid}/steps/{s['id']}", {"assigned_to": admin.user["id"], "updated_at": s["updated_at"]}))
    finish(manager, admin, d, "APPOINT_VALUER")
    new(manager)                                                                    # another issue's history stays out
    e = manager.ok(manager.get(f"/placements/{pid}/history"))["entries"]
    whats = [x["what"] for x in e]
    assert "Allottee: First Person" in whats and any(w.startswith("Approval: Pass a circular") for w in whats)
    assert sum(w == "Private placement" and x["operation"] == "INSERT" for w, x in zip(whats, e)) == 1
    changed = next(x for x in e if "valuer_name" in x["changes"])
    assert changed["actor"] == manager.user["name"] and changed["changes"]["valuer_name"] == {"from": None, "to": "R. Valuer"}
    assert next(x for x in e if "assigned_to" in x["changes"])["changes"]["assigned_to"]["to"] == admin.user["name"]
    first = manager.ok(manager.get(f"/placements/{pid}/history", params={"limit": 3}))
    assert len(first["entries"]) == 3 and first["has_more"] is True


# ---- who may do what ------------------------------------------------------------------------------------
@pytest.fixture(scope="module")
def of_company_1(admin):
    d = new(admin, 1)
    admin.ok(admin.post(f"/placements/{d['placement']['id']}/allottees", {"name": "First Person"}), 201)
    return load(admin, d)


def test_a_read_only_client_can_look_but_not_change(client, of_company_1):
    d = of_company_1
    pid, s, r = d["placement"]["id"], d["steps"][1], d["required_documents"][0]
    seen = load(client, d)
    assert seen["can_write"] is False and seen["people"] == [] and len(seen["steps"]) == 13
    for path in ("allottees", "compliance", "history"):
        assert client.get(f"/placements/{pid}/{path}").status_code == 200, path
    a = client.ok(client.get(f"/placements/{pid}/allottees"))["rows"][0]
    v = d["placement"]["updated_at"]
    tries = [client.post("/companies/1/placements", {"security_type": "Warrants", "start_date": "2026-04-01"}),
             client.patch(f"/placements/{pid}", {"notes": "x", "updated_at": v}), client.post(f"/placements/{pid}/archive"),
             client.patch(f"/placements/{pid}/steps/{s['id']}", {"notes": "x", "updated_at": s["updated_at"]}),
             client.post(f"/placements/{pid}/steps/{s['id']}/status", {"status": "completed"}),
             client.patch(f"/placements/{pid}/required-documents/{r['id']}", {"status": "Filed", "updated_at": r["updated_at"]}),
             client.post(f"/placements/{pid}/allottees", {"name": "x"}),
             client.patch(f"/placements/{pid}/allottees/{a['id']}", {"name": "x", "updated_at": a["updated_at"]}),
             client.post(f"/placements/{pid}/allottees/{a['id']}/archive")]
    assert [t.status_code for t in tries] == [403] * len(tries)


def test_another_companys_issue_does_not_exist_for_you(manager, anon, of_company_1):
    d = of_company_1
    pid, s = d["placement"]["id"], d["steps"][1]
    tries = [manager.get("/companies/1/placements"), manager.post("/companies/1/placements", {"security_type": "Warrants", "start_date": "2026-04-01"}),
             manager.get(f"/placements/{pid}"), manager.patch(f"/placements/{pid}", {"notes": "x", "updated_at": d["placement"]["updated_at"]}),
             manager.get(f"/placements/{pid}/allottees"), manager.get(f"/placements/{pid}/compliance"), manager.get(f"/placements/{pid}/history"),
             manager.post(f"/placements/{pid}/archive"), manager.post(f"/placements/{pid}/steps/{s['id']}/status", {"status": "completed"})]
    assert [t.status_code for t in tries] == [404] * len(tries)
    assert anon.get(f"/placements/{pid}").status_code == 401


def test_the_dashboard_has_the_screen(admin):
    html = admin.http.get("/activities-dashboard").text
    assert "activities-main.js" in html
    main = admin.http.get("/static/scripts/activities-main.js").text
    assert 'href="#/placements"' in main and "act-placements.js" in main
