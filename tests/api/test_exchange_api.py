"""The BSE/NSE filings API (/api/exchange), on the throwaway API test database, with a scripted exchange.

What must hold, for every role:
  * a listing is linked only from the exchange's own list; it sets the company's ISIN and queues the first collection;
  * a refresh of a blocked exchange shows "could not verify", never "not filed", and the data-source log says why;
  * a meeting put on record by hand gets its obligations at once, cannot be added twice, and can be withdrawn;
    a meeting from the calendar or a filing cannot;
  * read-only users cannot change anything; users without access see nothing.
"""
from __future__ import annotations

import pytest

from app.db import Database
from tests.exchange.test_pipeline_db import InlineQueue, ScriptedBSE

BRIGHT_CIN = "L24100MH2010PLC178002"
ENTRY = {"exchange": "BSE", "identifier": "539999", "isin": "INE999Z01011", "symbol": "BRIGHTMED",
         "name": "BrightMed Healthcare Limited"}


@pytest.fixture(scope="module")
def bright(owner):
    cid = owner.execute("SELECT id FROM core.company WHERE cin = %s", (BRIGHT_CIN,)).fetchone()["id"]
    owner.execute("SELECT set_config('app.current_user_id', '1', false)")
    owner.execute(
        """INSERT INTO exchange.listed_company (exchange, identifier, isin, symbol, name)
           VALUES (%(exchange)s, %(identifier)s, %(isin)s, %(symbol)s, %(name)s)
           ON CONFLICT (exchange, identifier) DO UPDATE SET is_active = true""", ENTRY)
    return cid


@pytest.fixture(scope="module")
def linked(admin, bright):
    r = admin.post(f"/exchange/companies/{bright}/listings",
                   {"exchange": "BSE", "identifier": ENTRY["identifier"], "tracked_from": "2024-04-01"})
    return admin.ok(r, 201)


@pytest.fixture(scope="module")
def refreshed(linked, bright, settings, dsn):
    """Run the queued job with an exchange that blocks every request."""
    from app.exchange.refresh import Worker
    db = Database(dsn["owner"], name="exchange-api-test", min_size=1, max_size=4)
    db.open()
    worker = Worker(settings=settings, db=db)
    try:
        worker.pipeline.clients = {"BSE": ScriptedBSE(blocked=True)}
        worker.pipeline.queue = InlineQueue()
        assert worker.run_jobs_once() >= 1
    finally:
        worker.close()
        db.close()
    return True


def test_meta_and_directory(admin, bright):
    m = admin.ok(admin.get("/exchange/meta"))
    assert {"BSE"} <= set(m["exchanges"])
    assert {e["type"] for e in m["creatable_events"]} == {"agm", "board_meeting_financial_results",
                                                         "board_meeting_no_financial_results"}
    found = admin.ok(admin.get("/exchange/directory", params={"q": "brightmed"}))["results"]
    assert [r["isin"] for r in found] == [ENTRY["isin"]]
    assert admin.ok(admin.get("/exchange/directory", params={"q": ENTRY["isin"]}))["results"][0]["identifier"] == "539999"
    assert admin.ok(admin.get("/exchange/directory", params={"q": "b"}))["results"] == []      # too short to search


def test_linking_sets_the_isin_and_queues_a_refresh(admin, owner, bright, linked):
    assert linked["listing"]["exchange"] == "BSE" and linked["listing"]["identifier"] == "539999"
    assert linked["job"]["status"] in ("queued", "running", "done")
    assert owner.execute("SELECT isin FROM core.company WHERE id = %s", (bright,)).fetchone()["isin"] == ENTRY["isin"]
    again = admin.post(f"/exchange/companies/{bright}/listings",
                       {"exchange": "BSE", "identifier": "539999", "tracked_from": "2024-04-01"})
    assert again.status_code == 409
    unknown = admin.post(f"/exchange/companies/{bright}/listings",
                         {"exchange": "NSE", "identifier": "NOPE", "tracked_from": "2024-04-01"})
    assert unknown.status_code == 422


def test_blocked_exchange_reads_as_could_not_verify(admin, bright, refreshed):
    summary = admin.ok(admin.get(f"/exchange/companies/{bright}"))
    assert summary["job"]["status"] == "done"
    comp = admin.ok(admin.get(f"/exchange/companies/{bright}/compliance", params={"fy": "2024-25"}))
    statuses = [o["status"] for e in comp["events"] for o in e["obligations"]]
    assert statuses, "quarter ends in 2024-25 must have obligations"
    assert "not_filed" not in statuses and "absent" not in statuses
    assert "unverified" in statuses
    src = admin.ok(admin.get(f"/exchange/companies/{bright}/sources"))["sources"]
    assert src and all(s["status"] == "blocked" and s["status_label"] == "Blocked by the exchange" for s in src)
    assert admin.ok(admin.get(f"/exchange/companies/{bright}/filings", params={"fy": "2024-25"}))["total"] == 0


def test_a_meeting_put_on_record_by_hand(manager, bright, refreshed):
    body = {"exchange": "BSE", "event_type": "board_meeting_financial_results", "date": "2024-08-12", "time": "14:30",
            "note": "Seen in the minutes book; no intimation found"}
    created = manager.ok(manager.post(f"/exchange/companies/{bright}/events", body), 201)
    comp = manager.ok(manager.get(f"/exchange/companies/{bright}/compliance", params={"fy": "2024-25"}))
    [ev] = [e for e in comp["events"] if e["id"] == created["event_id"]]
    assert ev["origin"] == "auditor" and ev["note"].startswith("Seen in")
    assert ev["obligations"], "a hand-entered meeting must get its obligations immediately"
    assert all(o["status"] not in ("not_filed", "absent") for o in ev["obligations"]), \
        "the feeds were blocked, so nothing may be alleged"
    dup = manager.post(f"/exchange/companies/{bright}/events", dict(body, time="10:00"))
    assert dup.status_code == 409
    calendar_event = next(e for e in comp["events"] if e["origin"] == "time")
    assert manager.post(f"/exchange/companies/{bright}/events/{calendar_event['id']}/withdraw").status_code == 409
    out = manager.ok(manager.post(f"/exchange/companies/{bright}/events/{created['event_id']}/withdraw"))
    assert out["withdrawn"] and out["obligations"] == len(ev["obligations"])
    comp2 = manager.ok(manager.get(f"/exchange/companies/{bright}/compliance", params={"fy": "2024-25"}))
    assert created["event_id"] not in [e["id"] for e in comp2["events"]]


def test_bad_meeting_inputs(manager, bright, linked):
    base = {"exchange": "BSE", "event_type": "agm", "date": "2024-09-20"}
    assert manager.post(f"/exchange/companies/{bright}/events", dict(base, event_type="quarter_1")).status_code == 422
    assert manager.post(f"/exchange/companies/{bright}/events", dict(base, date="2023-09-20")).status_code == 422
    assert manager.post(f"/exchange/companies/{bright}/events", dict(base, date="2099-01-01")).status_code == 422
    assert manager.post(f"/exchange/companies/{bright}/events", dict(base, exchange="NSE")).status_code == 422
    assert manager.get(f"/exchange/companies/{bright}/compliance", params={"fy": "2024-26"}).status_code == 422


def test_access_rules(client, bright, linked):
    # the client user reads only Nexatech: BrightMed does not exist for them
    for path in ("", "/compliance", "/filings", "/sources", "/refresh"):
        assert client.get(f"/exchange/companies/{bright}{path}").status_code == 404
    assert client.post(f"/exchange/companies/{bright}/refresh").status_code == 404
    # read-only on their own company: no changes
    nexa = client.ok(client.get("/companies"))["companies"][0]["id"]
    assert client.ok(client.get(f"/exchange/companies/{nexa}"))["can_write"] is False
    assert client.post(f"/exchange/companies/{nexa}/refresh").status_code == 403
    assert client.post(f"/exchange/companies/{nexa}/listings",
                       {"exchange": "BSE", "identifier": "539999", "tracked_from": "2024-04-01"}).status_code == 403


def test_refresh_queue_refuses_a_second_open_job(admin, bright, refreshed):
    first = admin.post(f"/exchange/companies/{bright}/refresh")
    assert first.status_code == 202
    assert admin.post(f"/exchange/companies/{bright}/refresh").status_code == 409
    assert admin.ok(admin.get(f"/exchange/companies/{bright}/refresh"))["job"]["status"] == "queued"
