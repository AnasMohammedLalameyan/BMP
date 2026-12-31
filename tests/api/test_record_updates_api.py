"""The popup after a save: what an activity changes in the company's records, asked for by one person and confirmed by another.
A company of its own is used, so that the records the other tests read stay as seeded."""
import re
from datetime import date, timedelta
from pathlib import Path

import psycopg
import pytest

from app.updates.kinds import suggest

M = "/record-updates/meeting"


@pytest.fixture(scope="module")
def co(admin, manager, owner):
    made = admin.ok(admin.post("/companies", {"name": "Record Updates Test Ltd", "cin": "U99999MH2015PLC777123", "date_of_incorporation": "2015-06-01", "registered_address": "Old House, Pune"}), 201)
    cid = made["row"]["id"]
    uid = manager.user["id"]
    if not owner.execute("SELECT 1 FROM core.user_company_access WHERE user_id = %s AND company_id = %s", (uid, cid)).fetchone():
        admin.ok(admin.post("/entities/user_company_access", {"user_id": uid, "company_id": cid, "access_level": "write"}), 201)
    yield cid
    for r in owner.execute("SELECT id FROM core.meeting WHERE company_id = %s AND NOT is_archived", (cid,)).fetchall():
        admin.ok(admin.post(f"/entities/meeting/{r['id']}/archive"))
    link = owner.execute("SELECT id FROM core.user_company_access WHERE user_id = %s AND company_id = %s", (uid, cid)).fetchone()["id"]
    admin.ok(admin.post(f"/entities/company/{cid}/archive"))
    admin.ok(admin.post(f"/entities/user_company_access/{link}/archive"))                                            # other tests count the manager's companies


def meet(sess, cid, on="2025-05-17", reg="board", agenda=(), **more):
    items = [a if isinstance(a, dict) else {"text": a} for a in agenda]
    return sess.ok(sess.post(f"/minutes/{reg}?company_id={cid}", {"meeting_date": on, "agenda": items, **more}), 201)["meeting"]["meeting_id"]


def screen(sess, mid):
    return sess.ok(sess.get(f"{M}/{mid}"))


def hints(s):
    """Every change the popup points to, in the order of the agenda."""
    return sorted(s["proposed"] + s["incomplete"], key=lambda x: x["agenda_item_id"])


def add(sess, mid, kind, item=None, **values):
    return sess.post(f"{M}/{mid}/lines", {"kind": kind, "values": values, "agenda_item_id": item})


def propose(sess, mid, kind, item=None, **values):
    out = sess.ok(add(sess, mid, kind, item, **values), 201)
    assert out["ready"], out["not_ready"]
    return out


def post(admin, manager, mid):
    admin.ok(admin.post(f"{M}/{mid}/ask"))
    return manager.ok(manager.post(f"{M}/{mid}/confirm"))


def one(owner, sql, *args):
    return owner.execute(sql, args).fetchone()


def refused(resp, *words):
    assert resp.status_code in (403, 409, 422), resp.text
    assert all(w in resp.text for w in words), resp.text


# ---- one person asks, another confirms ---------------------------------------------------------------------------
def test_a_director_is_recorded_only_when_a_second_person_confirms(admin, manager, co, owner):
    mid = meet(admin, co, agenda=["To appoint Ms Asha Rao as an Additional Director"])
    s = screen(admin, mid)
    hint = hints(s)[0]
    assert (hint["kind"], hint["values"]["designation"]) == ("director_appointed", "ADD_DIR") and s["ready"] == [] and s["can_write"]
    refused(add(admin, mid, "director_appointed", full_name="", din="12", designation="X"), "Required", "8 digits", "Choose from the list")
    s = propose(admin, mid, "director_appointed", hint["agenda_item_id"], full_name="Asha Rao", din="09990001", designation="ADD_DIR", start_date="2025-05-17", email="asha@example.com")
    assert hints(s) == [] and s["ready"][0]["changes"][0]["after"] == "Asha Rao, DIN 09990001"
    refused(manager.post(f"{M}/{mid}/confirm"), "Nothing from this activity is waiting")
    s = manager.ok(manager.post(f"{M}/{mid}/ask"))
    assert s["asked"] and not s["can_confirm"] and not s["alone"] and s["mine"] and len(s["waiting"]) == 1
    refused(manager.post(f"{M}/{mid}/confirm"), "Someone other than")
    refused(admin.post(f"{M}/{mid}/ask"), "already waiting")
    refused(admin.patch(f"{M}/{mid}/lines/{s['waiting'][0]['id']}", {"values": {}}), "Withdraw")
    assert one(owner, "SELECT count(*) AS n FROM core.directorship WHERE company_id = %s", co)["n"] == 0
    row = next(r for r in admin.ok(admin.get("/drafting/reviews"))["updates"] if r["meeting_id"] == mid)
    assert not row["mine"] and row["changes"] == 1 and "Board Meetings" in row["title"]
    s = admin.ok(admin.post(f"{M}/{mid}/confirm"))
    assert s["posted"][0]["posted_by"] == admin.user["name"] and not s["waiting"] and not s["asked"]
    d = one(owner, """SELECT ds.start_date, ds.is_additional, ds.is_board_member, d.din, d.email, lv.code FROM core.directorship ds JOIN core.director d ON d.id = ds.director_id
        JOIN core.directorship_role r ON r.directorship_id = ds.id JOIN core.lookup_value lv ON lv.id = r.designation_id WHERE ds.company_id = %s""", co)
    assert (d["din"], d["email"], d["code"], d["is_additional"], d["is_board_member"], d["start_date"]) == ("09990001", "asha@example.com", "ADD_DIR", True, True, date(2025, 5, 17))
    refused(manager.post(f"{M}/{mid}/confirm"), "Nothing from this activity is waiting")                         # not twice
    states = admin.ok(admin.get(f"/companies/{co}/record-updates"))["meetings"]
    assert states[str(mid)] == "posted"


def test_a_person_is_reused_and_not_appointed_twice(admin, manager, co, owner):
    mid = meet(admin, co, "2025-06-10")
    s = admin.ok(add(admin, mid, "director_appointed", full_name="A Rao", din="09990001", designation="MD", start_date="2025-06-10"), 201)
    assert "already in office" in s["not_ready"][0]["problems"][0] and not s["ready"]
    refused(admin.post(f"{M}/{mid}/ask"), "Nothing is ready")
    admin.ok(admin.post(f"{M}/{mid}/lines/{s['not_ready'][0]['id']}/archive"))
    before = one(owner, "SELECT count(*) AS n FROM core.director")["n"]
    known = one(owner, "SELECT full_name, din FROM core.director WHERE din IS NOT NULL AND din <> '09990001' AND NOT is_archived ORDER BY id LIMIT 1")
    s = propose(admin, mid, "director_appointed", full_name="Another Spelling", din=known["din"], designation="IND_DIR", start_date="2025-06-10")
    assert known["full_name"] in " ".join(s["ready"][0]["warnings"])
    post(admin, manager, mid)
    assert one(owner, "SELECT count(*) AS n FROM core.director")["n"] == before
    assert one(owner, "SELECT is_independent FROM core.directorship ds JOIN core.director d ON d.id = ds.director_id WHERE ds.company_id = %s AND d.din = %s", co, known["din"])["is_independent"]


def test_a_changed_meeting_or_record_has_to_be_asked_for_again(admin, manager, co, owner):
    mid = meet(admin, co, "2025-06-20", agenda=["To shift the registered office"])
    item = hints(screen(admin, mid))[0]
    assert item["kind"] == "registered_office"
    s = propose(admin, mid, "registered_office", item["agenda_item_id"], address="New House, Pune", effective="2025-06-20")
    assert s["ready"][0]["changes"][0] == {"label": "Registered office", "before": "Old House, Pune", "after": "New House, Pune"}
    admin.ok(admin.post(f"{M}/{mid}/ask"))
    c = manager.ok(manager.get(f"/entities/company/{co}"))
    admin.ok(admin.patch(f"/entities/company/{co}", {"registered_address": "Third House, Pune"}))
    s = screen(manager, mid)
    assert s["changed"] and not s["can_confirm"], c
    refused(manager.post(f"{M}/{mid}/confirm"), "have changed since")
    refused(manager.post(f"{M}/{mid}/return"), "Say what needs to change")
    s = manager.ok(manager.post(f"{M}/{mid}/return", {"note": "The address was corrected meanwhile"}))
    assert s["ready"][0]["returned"] == {"by": manager.user["name"], "note": "The address was corrected meanwhile"}
    assert admin.ok(admin.get(f"/companies/{co}/record-updates"))["meetings"][str(mid)] == "returned"
    s = post(admin, manager, mid)
    assert s["posted"][0]["changes"][0]["before"] == "Third House, Pune"
    assert one(owner, "SELECT registered_address AS a FROM core.company WHERE id = %s", co)["a"] == "New House, Pune"
    # editing the meeting afterwards says what is different
    m = next(m for m in admin.ok(admin.get(f"/minutes/board?company_id={co}&fy=2025-26"))["meetings"] if m["meeting_id"] == mid)
    m["agenda"][0]["text"] = "To shift the registered office to Mumbai"
    admin.ok(admin.put(f"/minutes/board/{mid}?company_id={co}", {"meeting_date": "2025-06-21", "agenda": m["agenda"], "updated_at": m["updated_at"]}))
    assert len(screen(admin, mid)["posted"][0]["since"]) == 2
    assert admin.ok(admin.get(f"/companies/{co}/record-updates"))["meetings"][str(mid)] == "changed"


def test_the_person_who_asked_can_withdraw(admin, manager, co):
    mid = meet(admin, co, "2025-06-25")
    propose(admin, mid, "filing", form_name="Form MGT-14", due_date="2025-07-25")
    admin.ok(admin.post(f"{M}/{mid}/ask"))
    s = admin.ok(admin.post(f"{M}/{mid}/return"))
    assert not s["asked"] and s["ready"][0]["returned"] is None
    refused(manager.post(f"{M}/{mid}/confirm"), "Nothing from this activity is waiting")


def test_a_meeting_not_yet_held_posts_nothing(admin, co):
    on = (date.today() + timedelta(days=20)).isoformat()
    mid = meet(admin, co, on, agenda=["To declare interim dividend"])
    s = admin.ok(add(admin, mid, "dividend", financial_year="2026-27", dividend_type="INTERIM", rate_per_share="2"), 201)
    assert "has not been held yet" in s["wait"] and "has not been held yet" in s["not_ready"][0]["problems"][0]
    refused(admin.post(f"{M}/{mid}/ask"), "Nothing is ready")
    assert str(mid) not in admin.ok(admin.get(f"/companies/{co}/record-updates"))["meetings"]


# ---- each kind -------------------------------------------------------------------------------------------------------
def stint(sess, mid, name):
    kinds = {k["key"]: {f["name"]: f for f in k["fields"]} for k in screen(sess, mid)["kinds"]}
    return next(v for v, label in kinds["director_ceased"]["directorship_id"]["options"] if label.startswith(name))


def test_committee_designation_and_cessation(admin, manager, co, owner):
    mid = meet(admin, co, "2025-08-01", agenda=["Constitution of Audit Committee"])
    assert hints(screen(admin, mid))[0]["values"]["name"] == "Audit Committee"
    asha = stint(admin, mid, "Asha Rao")
    propose(admin, mid, "committee_formed", name="Audit Committee", constituted_on="2025-08-01", chairperson_id=asha, members=[asha])
    s = admin.ok(add(admin, mid, "committee_formed", name="Audit committee", constituted_on="2025-08-01"), 201)
    assert len(s["ready"]) == 1 and "changes the same record" in s["not_ready"][0]["problems"][0]
    post(admin, manager, mid)
    cm = one(owner, "SELECT m.is_chairperson, m.end_date FROM core.committee_member m JOIN core.committee c ON c.id = m.committee_id WHERE c.company_id = %s", co)
    assert cm["is_chairperson"] and cm["end_date"] is None
    assert screen(admin, mid)["not_ready"][0]["problems"][0].startswith("The company already has")               # the second one, after the first was posted
    audit = meet(admin, co, "2025-08-02", "audit")                                                                   # the register opens with it
    assert screen(admin, audit)["title"].startswith("Audit Committee")

    agm = meet(admin, co, "2025-09-20", "agm", ["To regularise the appointment of Asha Rao as Director"])
    assert hints(screen(admin, agm))[0]["kind"] == "designation_changed"
    propose(admin, agm, "designation_changed", directorship_id=asha, designation="DIRECTOR", start_date="2025-09-20")
    post(admin, manager, agm)
    roles = owner.execute("SELECT lv.code, r.start_date, r.end_date FROM core.directorship_role r JOIN core.lookup_value lv ON lv.id = r.designation_id WHERE r.directorship_id = %s ORDER BY r.id", (asha,)).fetchall()
    assert [(r["code"], r["end_date"]) for r in roles] == [("ADD_DIR", date(2025, 9, 19)), ("DIRECTOR", None)]
    assert not one(owner, "SELECT is_additional FROM core.directorship WHERE id = %s", int(asha))["is_additional"]

    bm = meet(admin, co, "2025-10-05", agenda=["To note the resignation of Asha Rao, Director"])
    h = hints(screen(admin, bm))[0]
    assert (h["kind"], h["label"], h["agenda"]) == ("director_ceased", "Director or KMP left", "To note the resignation of Asha Rao, Director")
    assert h["values"]["reason"] == "Resigned" and h["values"]["directorship_id"] == asha
    s = propose(admin, bm, "director_ceased", directorship_id=asha, end_date="2025-10-04", reason="Resigned")
    assert [c["label"] for c in s["ready"][0]["changes"]] == ["In office", "Designation", "Committee"]
    post(admin, manager, bm)
    d = one(owner, "SELECT end_date, cessation_reason FROM core.directorship WHERE id = %s", int(asha))
    assert (d["end_date"], d["cessation_reason"]) == (date(2025, 10, 4), "Resigned")
    assert one(owner, "SELECT count(*) AS n FROM core.directorship_role WHERE directorship_id = %s AND end_date IS NULL", int(asha))["n"] == 0
    assert one(owner, "SELECT count(*) AS n FROM core.committee_member WHERE directorship_id = %s AND end_date IS NULL", int(asha))["n"] == 0


def test_committee_member_joins_and_leaves(admin, manager, co, owner):
    mid = meet(admin, co, "2025-11-01")
    who = next(v for v, _ in next(f for k in screen(admin, mid)["kinds"] if k["key"] == "committee_joined" for f in k["fields"] if f["name"] == "directorship_id")["options"] if v)
    cid = one(owner, "SELECT id FROM core.committee WHERE company_id = %s", co)["id"]
    propose(admin, mid, "committee_joined", committee_id=str(cid), directorship_id=who, start_date="2025-11-01", is_chairperson=True)
    post(admin, manager, mid)
    m = one(owner, "SELECT id FROM core.committee_member WHERE committee_id = %s AND end_date IS NULL", cid)["id"]
    later = meet(admin, co, "2025-11-20")
    propose(admin, later, "committee_left", member_id=str(m), end_date="2025-11-20")
    post(admin, manager, later)
    assert one(owner, "SELECT end_date FROM core.committee_member WHERE id = %s", m)["end_date"] == date(2025, 11, 20)


def test_the_auditor_the_board_recommends_is_the_one_the_members_appoint(admin, manager, co, owner):
    bm = meet(admin, co, "2025-08-10", agenda=["To recommend appointment of statutory auditors"])
    assert hints(screen(admin, bm))[0]["values"]["auditor_type"] == "STATUTORY"
    propose(admin, bm, "auditor_appointed", auditor_type="STATUTORY", name="Rao & Co", frn="123456W")
    post(admin, manager, bm)
    agm = meet(admin, co, "2025-09-22", "agm")
    s = propose(admin, agm, "auditor_appointed", auditor_type="STATUTORY", name="Rao and Company", frn="123456W", account_period_from="2025-04-01", account_period_to="2030-03-31", term_years="5")
    assert "recommended by the Board on 10 Aug 2025" in s["ready"][0]["changes"][0]["before"]
    post(admin, manager, agm)
    rows = owner.execute("SELECT * FROM core.auditor WHERE company_id = %s", (co,)).fetchall()
    assert len(rows) == 1 and (rows[0]["board_recommendation_date"], rows[0]["gm_appointment_date"], rows[0]["term_years"]) == (date(2025, 8, 10), date(2025, 9, 22), 5)


def test_authorised_capital(admin, manager, co, owner):
    kind = one(owner, "SELECT lv.id FROM core.lookup_value lv JOIN core.lookup_list l ON l.id = lv.list_id WHERE l.code = 'CLASS_OF_SHARES' AND lv.code = 'EQUITY'")["id"]
    cls = admin.ok(admin.post("/entities/share_class", {"company_id": co, "class_id": kind, "nominal_value": "10"}), 201)["row"]["id"]
    admin.ok(admin.post("/entities/capital_snapshot", {"company_id": co, "share_class_id": cls, "financial_year": "2024-25", "snapshot_type": "closing", "as_of_date": "2025-03-31",
                                                       "authorised_shares": 100000, "authorised_amount": "1000000", "paid_up_shares": 40000, "paid_up_amount": "400000"}), 201)
    board = meet(admin, co, "2025-07-01")
    s = admin.ok(add(admin, board, "authorised_capital", share_class_id=str(cls), authorised_shares="5,00,000", effective="2025-07-01"), 201)
    assert "Only the members" in s["not_ready"][0]["problems"][0]
    egm = meet(admin, co, "2025-07-15", "egm", ["To increase the authorised share capital"])
    assert hints(screen(admin, egm))[0]["kind"] == "authorised_capital"
    propose(admin, egm, "authorised_capital", share_class_id=str(cls), authorised_shares="5,00,000", effective="2025-07-15")
    post(admin, manager, egm)
    rows = owner.execute("SELECT financial_year, authorised_shares, authorised_amount, paid_up_shares FROM core.capital_snapshot WHERE company_id = %s ORDER BY id", (co,)).fetchall()
    assert [(r["financial_year"], r["authorised_shares"], int(r["authorised_amount"]), r["paid_up_shares"]) for r in rows] == [("2024-25", 100000, 1000000, 40000), ("2025-26", 500000, 5000000, 40000)]
    assert one(owner, "SELECT event_type FROM core.capital_event WHERE company_id = %s", co)["event_type"] == "increase"


def test_dividend_and_borrowing(admin, manager, co, owner):
    bm = meet(admin, co, "2025-12-01", agenda=["To declare interim dividend", "To avail term loan from HDFC Bank", "To recommend final dividend", "Increase in borrowing limits under section 180"])
    assert [s["kind"] for s in hints(screen(admin, bm))] == ["dividend", "borrowing"]
    s = admin.ok(add(admin, bm, "dividend", financial_year="2024-25", dividend_type="FINAL", rate_per_share="3"), 201)
    assert "at the AGM" in s["not_ready"][0]["problems"][0]
    propose(admin, bm, "dividend", financial_year="2025-26", dividend_type="INTERIM", rate_per_share="2.50", amount="100000", record_date="2025-12-10")
    propose(admin, bm, "borrowing", financial_year="2025-26", borrowing_type="Unsecured loans", amount="2500000.50")
    post(admin, manager, bm)
    d = one(owner, "SELECT details, key_date, financial_year FROM core.yearly_disclosure WHERE company_id = %s", co)
    assert d["details"] == {"rate_per_share": "2.50", "amount": "100000", "record_date": "2025-12-10"} and d["key_date"] == date(2025, 12, 1)
    again = meet(admin, co, "2025-12-15")
    s = propose(admin, again, "borrowing", financial_year="2025-26", borrowing_type="Unsecured loans", amount="1000000")
    assert (s["ready"][0]["changes"][0]["before"], s["ready"][0]["changes"][0]["after"]) == ("2,500,000.50", "3,500,000.50")
    post(admin, manager, again)
    loan = owner.execute("SELECT added_during_year FROM core.loan_deposit WHERE company_id = %s", (co,)).fetchall()
    assert [str(x["added_during_year"]) for x in loan] == ["3500000.50"]


def test_forms_on_the_agenda_and_items_that_change_nothing(admin, manager, co, owner):
    mid = meet(admin, co, "2025-12-20", agenda=[{"text": "To approve borrowing powers", "forms": "MGT-14, Form DIR-12, NA"}, "To note the minutes"])
    s = screen(admin, mid)
    assert [(x["kind"], x["values"]["form_name"], x["values"]["due_date"]) for x in hints(s)] == [("filing", "MGT-14", "2026-01-19"), ("filing", "DIR-12", "2026-01-19")]
    item = hints(s)[0]["agenda_item_id"]
    s = admin.ok(admin.post(f"{M}/{mid}/lines", {"kind": "filing", "agenda_item_id": item, "set_aside": True, "form_name": "DIR-12"}), 201)
    assert [x["values"]["form_name"] for x in hints(s)] == ["MGT-14"] and len(s["set_aside"]) == 1
    propose(admin, mid, "filing", item, form_name="mgt-14", due_date="2026-01-19", description="Borrowing powers")
    post(admin, manager, mid)
    f = one(owner, "SELECT g.*, lv.code FROM core.government_filing g JOIN core.lookup_value lv ON lv.id = g.status_id WHERE company_id = %s", co)
    assert (f["form_name"], f["code"], f["due_date"], f["financial_year"]) == ("MGT-14", "NOT_FILED", date(2026, 1, 19), "2025-26")
    s = admin.ok(add(admin, mid, "filing", form_name="MGT-14", due_date="2026-01-19", description="borrowing powers"), 201)
    assert "already recorded" in s["not_ready"][0]["problems"][0]


def test_wording_that_points_to_nothing():
    m = {"type_code": "BOARD", "date": date(2025, 5, 1)}
    for text in ("To re-appoint director retiring by rotation", "To grant leave of absence to directors", "To approve the dividend distribution policy", "To note the minutes of the Audit Committee",
                 "To appoint scrutinizer", "To approve related party transactions", "To fix the remuneration of auditors"):
        assert suggest({"text": text, "forms": ""}, m, False) == [], text
    kinds = lambda text: [x["kind"] for x in suggest({"text": text, "forms": ""}, m, False)]                                     # noqa: E731
    assert kinds("To avail a term loan from Example Bank Limited") == ["borrowing"] and kinds("To fix the limits for borrowing") == []      # "Limited" is not a limit


# ---- who may do what ---------------------------------------------------------------------------------------------------
def test_access(admin, manager, client, co, owner):
    mid = meet(admin, co, "2026-01-10")
    propose(admin, mid, "filing", form_name="PAS-3", due_date="2026-02-10")
    assert client.get(f"{M}/{mid}").status_code == 404 and client.post(f"{M}/{mid}/ask").status_code == 404 and client.get(f"/companies/{co}/record-updates").status_code == 404
    nexa = one(owner, "SELECT id FROM core.meeting WHERE company_id = 1 AND NOT is_archived LIMIT 1")
    if nexa:
        s = screen(client, nexa["id"])
        assert not s["can_write"] and s["kinds"] == [] and add(client, nexa["id"], "filing", form_name="X", due_date="2026-01-01").status_code == 403
    line = screen(admin, mid)["ready"][0]["id"]
    assert admin.post("/entities/record_update", {"company_id": co, "source_type": "meeting", "source_id": mid, "kind": "filing"}).status_code == 405
    refused(admin.patch(f"/entities/record_update/{line}", {"status": "posted"}), "workflow")
    admin.ok(admin.post(f"{M}/{mid}/ask"))
    assert admin.post(f"/entities/record_update/{line}/archive").status_code == 422                                  # not from behind the checker's back
    conf = one(owner, "SELECT confirmation_id AS c FROM core.record_update WHERE id = %s", line)["c"]
    assert admin.post(f"/confirmations/{conf}/confirm").status_code == 404
    manager.ok(manager.post(f"{M}/{mid}/confirm"))
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute("UPDATE core.record_update SET kind = 'x' WHERE id = %s", (line,))
    owner.rollback() if not owner.autocommit else None


def test_nothing_is_written_when_one_change_fails(admin, manager, co, owner, monkeypatch, app):
    mid = meet(admin, co, "2026-02-01")
    propose(admin, mid, "filing", form_name="ONE", due_date="2026-03-01")
    propose(admin, mid, "filing", form_name="TWO", due_date="2026-03-01")
    admin.ok(admin.post(f"{M}/{mid}/ask"))
    real, seen = app.state.engine.create, []

    def fail(conn, key, *a, **k):
        seen.append(key)
        if len(seen) == 2:
            raise psycopg.errors.CheckViolation("no")
        return real(conn, key, *a, **k)
    monkeypatch.setattr(app.state.engine, "create", fail)
    assert manager.post(f"{M}/{mid}/confirm").status_code == 422
    monkeypatch.undo()
    assert one(owner, "SELECT count(*) AS n FROM core.government_filing WHERE company_id = %s AND form_name IN ('ONE','TWO')", co)["n"] == 0
    assert screen(manager, mid)["can_confirm"]


def test_the_other_activities(admin, co, owner):
    ipo = admin.ok(admin.post(f"/companies/{co}/ipo", {}), 201)["engagement"]["id"]
    fla = admin.ok(admin.post(f"/companies/{co}/fla", {"year_end": 2025}), 201)["return"]["id"]
    assert "share history workbook" in admin.ok(admin.get(f"/record-updates/ipo/{ipo}"))["nothing"] and admin.ok(admin.get(f"/record-updates/fla/{fla}"))["title"] == "FLA return 2024-2025"
    pp = admin.ok(admin.post(f"/companies/{co}/placements", {"security_type": "Equity Shares", "start_date": "2026-01-05"}), 201)["placement"]["id"]
    assert admin.ok(admin.get(f"/companies/{co}/record-updates"))["placements"] == {str(pp): "open"}
    assert admin.get(f"/record-updates/other/{ipo}").status_code == 422


def test_every_saving_call_of_an_activity_opens_the_popup():
    """A call that saves an activity goes through saved(...) or announces it. Reading a file, archiving, posting itself, and uploading minutes inside the popup do not."""
    quiet = {"archive", "askApproval", "decideApproval", "readMca", "officialAct", "uploadMinutes", "importAllottees", "storeFile", "readWorkbook", "capitalCertificate", "workOut", "readFile", "parse", "suggestUpload"}
    scripts = Path(__file__).resolve().parents[2] / "app" / "static" / "scripts"
    for name in ("act-api.js", "act-placement-api.js", "act-ipo-api.js", "act-fla-api.js"):
        for part in re.split(r"\nexport ", (scripts / name).read_text(encoding="utf-8"))[1:]:
            called = re.match(r"(?:async )?(?:const|function|async function) (\w+)", part)[1]
            if re.search(r"api\.(post|patch|put|upload)\(", part) and called not in quiet:
                assert "= saved(" in part, (name, called)


# ---- read from the text, ticked, one button --------------------------------------------------------------------------
DIRECTOR = ("The Chairman informed the Board of the vacancy.", "RESOLVED THAT Ms. Kavya Nair (DIN: 09990077) be and is hereby appointed as an Additional Director of the Company with effect from 3rd March, 2026.")


def recorded(heading, body):
    return {"text": heading, "minutes_preamble": body[0], "resolution_text": body[1]}


def picks(s):
    return {"picks": [{"key": x["key"], "mark": x["mark"]} for x in s["proposed"]]}


def test_an_administrator_confirms_what_was_read_with_one_button(admin, co, owner):
    mid = meet(admin, co, "2026-03-03", agenda=[recorded("Appointment of Additional Director", DIRECTOR), "To appoint an Additional Director"])
    s = screen(admin, mid)
    got = s["proposed"][0]
    assert s["alone"] and (got["values"]["full_name"], got["values"]["din"], got["values"]["designation"], got["values"]["start_date"]) == ("Kavya Nair", "09990077", "ADD_DIR", "2026-03-03")
    assert any("09990077" in q for q in got["quotes"]) and got["missing"] == []
    left = s["incomplete"][0]
    assert left["missing"] and not left["read"] and "full_name" not in {k for k, v in left["values"].items() if v}               # not in the text: named, never guessed
    assert one(owner, "SELECT count(*) AS n FROM core.record_update WHERE source_id = %s AND source_type = 'meeting'", mid)["n"] == 0     # looking stores nothing
    refused(admin.post(f"{M}/{mid}/commit", {}), "Tick at least one")
    refused(admin.post(f"{M}/{mid}/commit", {"picks": [{"key": left["key"], "mark": left["mark"]}]}), "have changed since")
    s = admin.ok(admin.post(f"{M}/{mid}/commit", picks(s)))
    assert len(s["posted"]) == 1 and s["proposed"] == [] and not s["asked"]
    r = one(owner, "SELECT asked_by, posted_by, confirmed_alone FROM core.record_update WHERE source_id = %s AND source_type = 'meeting' AND status = 'posted'", mid)
    assert r["asked_by"] == r["posted_by"] == admin.user["id"] and r["confirmed_alone"]
    assert one(owner, "SELECT count(*) AS n FROM core.directorship ds JOIN core.director d ON d.id = ds.director_id WHERE ds.company_id = %s AND d.din = '09990077'", co)["n"] == 1


def test_what_changed_since_it_was_shown_is_not_written(admin, co, owner):
    move = ("", "RESOLVED THAT the registered office of the Company be and is hereby shifted to Plot 5, Sector 9, Navi Mumbai 400703 with effect from 5th March, 2026.")
    mid = meet(admin, co, "2026-03-04", agenda=[recorded("Shifting of registered office", move)])
    s = screen(admin, mid)
    assert "Plot 5" in s["proposed"][0]["values"]["address"], s
    admin.ok(admin.patch(f"/entities/company/{co}", {"registered_address": "Fourth House, Pune"}))
    refused(admin.post(f"{M}/{mid}/commit", picks(s)), "have changed since")
    assert one(owner, "SELECT registered_address AS a FROM core.company WHERE id = %s", co)["a"] == "Fourth House, Pune"
    admin.ok(admin.post(f"{M}/{mid}/commit", picks(screen(admin, mid))))
    assert "Plot 5" in one(owner, "SELECT registered_address AS a FROM core.company WHERE id = %s", co)["a"]


def test_anyone_else_still_needs_a_second_person(admin, manager, co, owner):
    people = ("", "RESOLVED THAT Mr. Rohan Das (DIN: 09990078) be and is hereby appointed as an Independent Director with effect from 6th March, 2026.")
    mid = meet(manager, co, "2026-03-06", agenda=[recorded("Appointment of Independent Director", people)])
    s = manager.ok(manager.post(f"{M}/{mid}/commit", picks(screen(manager, mid))))
    assert s["asked"] and s["mine"] and not s["alone"] and not s["can_confirm"] and s["posted"] == []
    refused(manager.post(f"{M}/{mid}/confirm"), "Someone other than")
    assert one(owner, "SELECT count(*) AS n FROM core.director WHERE din = '09990078'")["n"] == 0
    s = admin.ok(admin.post(f"{M}/{mid}/confirm"))
    assert len(s["posted"]) == 1
    assert not one(owner, "SELECT confirmed_alone FROM core.record_update WHERE source_id = %s AND source_type = 'meeting' AND status = 'posted'", mid)["confirmed_alone"]


def test_without_migration_029_a_second_person_is_asked_for(admin, co, monkeypatch):
    from app.updates import service
    monkeypatch.setattr(service, "alone", lambda conn, ctx: False)
    form = {"text": "To approve borrowing powers", "forms": "MGT-14"}
    mid = meet(admin, co, "2026-03-07", agenda=[form])
    s = admin.ok(admin.post(f"{M}/{mid}/commit", picks(screen(admin, mid))))
    assert s["asked"] and not s["can_confirm"] and s["posted"] == []
    refused(admin.post(f"{M}/{mid}/confirm"), "Someone other than")


def test_ai_fills_only_what_the_text_says(app, admin, co, tmp_path):
    from app.ai import llm
    from app.ai.schemas import DetailFound, DetailsFound
    from tests.ai.helpers import make_ai
    body = ("", "RESOLVED THAT the consent of the Board be and is hereby accorded to induct into the Board Rohan Pillai, as recommended, as an Additional Director.")
    mid = meet(admin, co, "2026-03-08", agenda=[recorded("Appointment of Additional Director", body)])
    s = screen(admin, mid)
    assert s["incomplete"] and s["incomplete"][0]["read"]
    app.state.ai_settings = make_ai(tmp_path, enabled=False)
    assert admin.post(f"/ai/record-updates/{mid}").status_code == 503
    app.state.ai_settings = make_ai(tmp_path)
    llm.reset_limiter()
    seen = []

    def answer(purpose, system, user, schema):
        seen.append(user)
        return DetailsFound(details=[DetailFound(change=1, field="full_name", value="Rohan Pillai", source_quote="induct into the Board Rohan Pillai, as recommended"),
                                     DetailFound(change=1, field="din", value="01234567", source_quote="his DIN is 01234567")])
    llm.set_runner(answer)
    try:
        out = admin.ok(admin.post(f"/ai/record-updates/{mid}"))
    finally:
        llm.set_runner(None)
        app.state.ai_settings = None
    assert len(seen) == 1 and "Rohan Pillai" in seen[0]
    x = hints(out["screen"])[0]
    assert x["values"]["full_name"] == "Rohan Pillai" and not x["values"].get("din") and any("induct" in q for q in x["quotes"])       # a made-up quote is dropped
    assert hints(screen(admin, mid))[0]["values"].get("full_name") in (None, "")                                              # nothing was saved


# ---- FLA return and IPO ----------------------------------------------------------------------------------------------
def test_an_fla_return_updates_the_financials_and_the_filing(admin, owner):
    from tests.api import test_fla_api as F
    d = F.complete(admin, F.new(admin, F.FOREIGN_OWNED, F.Y - 3))
    rid, u = d["return"]["id"], f"/record-updates/fla/{d['return']['id']}"
    fy = f"{F.Y - 4}-{(F.Y - 3) % 100:02d}"
    try:
        s = admin.ok(admin.get(u))
        kinds = {x["kind"]: x for x in s["proposed"]}
        assert {"fla_figures", "form_filed"} <= set(kinds), s
        s = admin.ok(admin.post(u + "/commit", picks(s)))
        row = one(owner, "SELECT turnover, net_worth, net_profit FROM core.company_financials WHERE company_id = %s AND financial_year = %s", F.FOREIGN_OWNED, fy)
        assert [int(row[k]) for k in ("turnover", "net_worth", "net_profit")] == [15000000, 10000000, 4000000]                 # lakh to rupees
        f = lambda: one(owner, "SELECT count(*) AS n, max(filing_date) AS d FROM core.government_filing WHERE company_id = %s AND form_name = 'FLA' AND financial_year = %s", F.FOREIGN_OWNED, fy)   # noqa: E731
        assert (f()["n"], f()["d"]) == (1, None) and s["proposed"] == []
        assert admin.ok(admin.get(f"/companies/{F.FOREIGN_OWNED}/record-updates"))["fla"][str(rid)] == "posted"
        d = admin.ok(F.edit(admin, d, figures={"3.2.amtCur": "41"}))                                                           # a later edit proposes the difference
        s = admin.ok(admin.get(u))
        assert [x["kind"] for x in s["proposed"]] == ["fla_figures"] and len(s["proposed"][0]["changes"]) == 1
        d = admin.ok(F.move(admin, d, "Ready"))
        F.move(admin, d, "Filed", filed_on=F.TODAY.isoformat())
        d = admin.ok(admin.get(F.url(d)))
        if d["return"]["status"] == "Filed":
            admin.ok(admin.post(u + "/commit", picks(admin.ok(admin.get(u)))))
            assert (f()["n"], f()["d"]) == (1, F.TODAY)                                                                      # the same row, now filed
    finally:
        F.drop(admin, d)


def test_an_ipo_history_is_added_once(admin, co, owner):
    from tests.api import test_ipo_capital_api as C
    kind = one(owner, "SELECT lv.id FROM core.lookup_value lv JOIN core.lookup_list l ON l.id = lv.list_id WHERE l.code = 'CLASS_OF_SHARES' AND lv.code = 'EQUITY'")["id"]
    if not one(owner, "SELECT id FROM core.share_class WHERE company_id = %s AND class_id = %s", co, kind):
        admin.ok(admin.post("/entities/share_class", {"company_id": co, "class_id": kind, "nominal_value": "10"}), 201)
    i, _ = C.started(admin, co)
    u = f"/record-updates/ipo/{i}"
    n = lambda t: one(owner, f"SELECT count(*) AS n FROM core.{t} WHERE company_id = %s", co)["n"]                                # noqa: E731
    before, s = {t: n(t) for t in ("allotment", "share_transfer", "shareholding")}, admin.ok(admin.get(u))
    assert s["proposed"], s["incomplete"]
    assert any("does not name the holders" in p for x in s["incomplete"] for p in x["problems"])                                 # the bonus issue has no names
    s = admin.ok(admin.post(u + "/commit", picks(s)))
    assert s["proposed"] == [] and n("allotment") > before["allotment"] and n("share_transfer") == before["share_transfer"] + 2
    assert n("shareholding") == before["shareholding"]                                                                         # present holdings are left alone
    names = owner.execute("SELECT s.name, count(DISTINCT s.id) AS n FROM core.shareholder s JOIN core.allotment a ON a.shareholder_id = s.id WHERE a.company_id = %s GROUP BY s.name", (co,)).fetchall()
    assert all(r["n"] == 1 for r in names)                                                                                       # one person, however many events name them
    again, _ = C.started(admin, co)
    assert admin.ok(admin.get(f"/record-updates/ipo/{again}"))["proposed"] == []                                                # the same workbook in another engagement adds nothing


def test_a_failed_change_leaves_nothing_behind_from_commit(admin, co, owner, monkeypatch, app):
    mid = meet(admin, co, "2026-03-20", agenda=[{"text": "To approve borrowing powers", "forms": "MGT-14, DIR-12"}])
    real, seen = app.state.engine.create, []

    def fail(conn, key, *a, **k):
        seen.append(key)
        if len(seen) == 2:
            raise psycopg.errors.CheckViolation("no")
        return real(conn, key, *a, **k)
    s = screen(admin, mid)
    monkeypatch.setattr(app.state.engine, "create", fail)
    assert admin.post(f"{M}/{mid}/commit", picks(s)).status_code == 422
    monkeypatch.undo()
    assert one(owner, "SELECT count(*) AS n FROM core.record_update WHERE source_id = %s AND source_type = 'meeting'", mid)["n"] == 0
    assert len(screen(admin, mid)["proposed"]) == 2


def test_uploading_the_minutes_again_does_not_propose_a_posted_change_twice(admin, co):
    loan = recorded("To avail a term loan", ("", "RESOLVED THAT the Company do avail a secured term loan of Rs. 10,00,000 from Example Bank Limited."))
    mid = meet(admin, co, "2026-03-25", agenda=[loan])
    s = screen(admin, mid)
    assert s["proposed"][0]["kind"] == "borrowing"
    admin.ok(admin.post(f"{M}/{mid}/commit", picks(s)))
    m = next(m for m in admin.ok(admin.get(f"/minutes/board?company_id={co}&fy=2025-26"))["meetings"] if m["meeting_id"] == mid)
    admin.ok(admin.put(f"/minutes/board/{mid}?company_id={co}", {"meeting_date": "2026-03-25", "agenda": [{"id": None, **loan}], "updated_at": m["updated_at"]}))
    assert hints(screen(admin, mid)) == []


def test_a_committee_without_members_is_not_ready(admin, co):
    s = screen(admin, meet(admin, co, "2026-03-26", agenda=["To constitute the CSR Committee"]))
    assert s["proposed"] == [] and s["incomplete"][0]["missing"] == ["Members"]
