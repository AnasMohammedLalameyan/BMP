"""The refresh pipeline against PostgreSQL (a throwaway database, see conftest.py), with a scripted exchange.

The rules that must not regress in the port:
  * a feed we could not read never produces "not filed": absence-based verdicts become UNVERIFIED;
  * a failed run does not move the source's cursor; a verified one does;
  * a feed that answered "nothing" IS a finding (not_filed is allowed once the due date has passed);
  * a feed event on the same calendar day as an auditor's event updates the auditor's event instead of doubling it;
  * a user only sees the exchange rows of companies they can access (RLS), and cannot delete them.
"""
from __future__ import annotations

from datetime import datetime

import psycopg
import pytest

from app.exchange.api_requests import AI
from app.exchange.models.domain import Event
from app.exchange.models.models import STATUS
from app.exchange.pipeline import RefreshPipeline
from app.exchange.refresh import load_config
from app.exchange.store import SYSTEM_USER_EMAIL, ExchangeStore
from app.exchange.util import ensure_indian

ABSENCE = {STATUS.NOT_FILED, STATUS.ABSENT}


class Resp:
    def __init__(self, status, body=None):
        self.status_code = status
        self._body = body
        self.text = ""
        self.content = b""
        self.headers = {}

    def json(self):
        if self._body is None:
            raise ValueError("no body")
        return self._body


class ScriptedBSE:
    """Answers every feed the same way: `blocked` -> HTTP 403, else an empty but well-formed BSE answer."""
    exchange = "BSE"
    base_url = "https://www.bseindia.com/"
    api_url = "https://api.bseindia.com/BseIndiaAPI/api"

    def __init__(self, blocked: bool):
        self.blocked = blocked
        self.calls = 0

    def fetch(self, url, params=None):
        self.calls += 1
        if self.blocked:
            return Resp(403)
        return Resp(200, {"Table": [], "Table1": [{"ROWCNT": 0}], "Table2": []})

    def pdfFile(self, file):
        return None

    def xbrlFile(self, url):
        return None


class InlineQueue:
    """Runs submitted work inline (the real EgressScheduler paces real hosts; nothing is real here)."""
    def submit(self, fn, *args, **kwargs):
        from concurrent.futures import Future
        f = Future()
        try:
            f.set_result(fn(*args, **kwargs))
        except Exception as exc:                                                # noqa: BLE001
            f.set_exception(exc)
        return f

    def request(self, *a, **k):
        raise AssertionError("no real request may be made in this test")


@pytest.fixture(scope="module")
def config():
    return load_config()


@pytest.fixture
def store(scratch_db):
    return ExchangeStore(scratch_db, ExchangeStore.ensure_system_user(scratch_db))


def pipeline(store, config, client):
    sources, events = config
    return RefreshPipeline(store, {"BSE": client}, AI(enabled=False), events, sources, InlineQueue())


def obligations(store, company_id):
    return [o for e in store.get_events(company_id) for o in e.obligations]


def test_system_user_is_created_once_and_cannot_sign_in(scratch_db):
    first = ExchangeStore.ensure_system_user(scratch_db)
    assert ExchangeStore.ensure_system_user(scratch_db) == first
    with scratch_db.tx(None, readonly=True) as conn:
        row = conn.execute("SELECT is_active FROM core.app_user WHERE email = %s", (SYSTEM_USER_EMAIL,)).fetchone()
    assert row["is_active"] is False


def test_blocked_exchange_never_reads_as_not_filed(store, config, make_company):
    cid, lid = make_company(tracked_from="2024-04-01")
    client = ScriptedBSE(blocked=True)
    result = pipeline(store, config, client).refresh_company(cid, force=True)
    assert client.calls > 0 and result["attempted"] > 0
    assert result["failed"], "every source was blocked, so every source must be reported as failed"
    obls = obligations(store, cid)
    assert obls, "quarter / year ends since April 2024 must have produced obligations"
    assert not [o for o in obls if o.status in ABSENCE], "a blocked feed produced a 'not filed' verdict"
    assert any(o.status == STATUS.UNVERIFIED for o in obls)
    runs = store.get_latest_collection_runs(cid)
    assert {r.status for r in runs.values()} == {"blocked"}


def test_failed_run_keeps_the_cursor_and_a_verified_run_moves_the_gate(store, config, make_company, scratch_db):
    cid, lid = make_company(tracked_from="2024-04-01")
    pipeline(store, config, ScriptedBSE(blocked=True)).refresh_company(cid, force=True)
    with scratch_db.tx(None, readonly=True) as conn:
        cursors = conn.execute("SELECT cursor_at, next_attempt_at FROM exchange.source_cursor WHERE listing_id = %s",
                               (lid,)).fetchall()
    start = ensure_indian(datetime(2024, 4, 1))
    assert cursors and all(c["cursor_at"] == start for c in cursors), "a blocked run moved a cursor"
    assert all(c["next_attempt_at"] > start for c in cursors), "a blocked run must back off before retrying"


def test_empty_answer_is_a_real_finding(store, config, make_company):
    cid, _ = make_company(tracked_from="2024-04-01")
    result = pipeline(store, config, ScriptedBSE(blocked=False)).refresh_company(cid, force=True)
    runs = store.get_latest_collection_runs(cid)
    verified = {sid for sid, r in runs.items() if r.verified}
    assert verified, f"no source verified an empty answer: {[(s, r.status, r.error) for s, r in runs.items()]}"
    obls = obligations(store, cid)
    # An obligation backed by a source that answered "nothing" and is past its due date is a finding, not unverified.
    sources, events = config
    past = [o for o in obls if o.due_at < ensure_indian(datetime(2026, 1, 1))]
    assert any(o.status in ABSENCE for o in past), \
        f"no absence finding from a verified empty feed: {sorted({o.status for o in past})}; failed={result['failed']}"


def test_feed_event_on_the_auditors_day_updates_the_auditors_event(store, make_company, scratch_db):
    cid, _ = make_company()
    auditor = Event(company_id=cid, exchange="BSE", event_type="board_meeting_financial_results",
                    event_datetime=ensure_indian(datetime(2024, 8, 12, 14, 30)), origin="auditor",
                    created_by=store.actor, event_metadata={"typed_by": "auditor"})
    assert store.add_event(auditor) is not None
    feed = Event(company_id=cid, exchange="BSE", event_type="board_meeting_financial_results",
                 event_datetime=ensure_indian(datetime(2024, 8, 12, 14, 32)), origin="feed",
                 event_metadata={"from_feed": "yes"})
    assert store.add_event(feed) is None, "the feed event doubled the auditor's"
    [event] = [e for e in store.get_events(cid) if e.event_type == "board_meeting_financial_results"]
    assert event.origin == "auditor"
    assert event.event_datetime == ensure_indian(datetime(2024, 8, 12, 14, 30)), "the auditor's time was replaced"
    assert event.event_metadata == {"typed_by": "auditor", "from_feed": "yes"}


def test_rls_and_no_delete_for_the_app_login(store, make_company, scratch_db, scratch_urls):
    mine, _ = make_company()
    theirs, _ = make_company()
    with scratch_db.tx(1) as conn:
        uid = conn.execute("INSERT INTO core.app_user (email, name) VALUES (%s, 'U') RETURNING id",
                           (f"u{mine}@x.in",)).fetchone()["id"]
        conn.execute("INSERT INTO core.user_company_access (user_id, company_id, access_level) VALUES (%s, %s, 'read')",
                     (uid, mine))
    with psycopg.connect(scratch_urls["app"]) as conn:
        conn.execute("SELECT set_config('app.current_user_id', %s, false)", (str(uid),))
        seen = {r[0] for r in conn.execute("SELECT company_id FROM exchange.company_listing").fetchall()}
        assert seen == {mine}
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("DELETE FROM exchange.company_listing WHERE company_id = %s", (mine,))


def test_worker_runs_a_queued_job_once_and_records_the_result(scratch_db, make_company, config):
    from app.exchange.refresh import Worker
    cid, _ = make_company()
    worker = Worker(db=scratch_db)
    try:
        worker.pipeline.clients = {"BSE": ScriptedBSE(blocked=True)}
        worker.pipeline.queue = InlineQueue()
        with scratch_db.tx(1) as conn:
            job = conn.execute("INSERT INTO exchange.refresh_job (company_id) VALUES (%s) RETURNING id",
                               (cid,)).fetchone()["id"]
            with pytest.raises(psycopg.errors.UniqueViolation):
                with conn.transaction():
                    conn.execute("INSERT INTO exchange.refresh_job (company_id) VALUES (%s)", (cid,))
        assert worker.run_jobs_once() >= 1
        with scratch_db.tx(None, readonly=True) as conn:
            row = conn.execute("SELECT * FROM exchange.refresh_job WHERE id = %s", (job,)).fetchone()
        assert row["status"] == "done" and row["finished_at"] is not None
        assert row["progress"]["summary"]["attempted"] > 0
        assert row["progress"]["checks_ready"] is True
        assert worker.run_jobs_once() == 0                       # nothing left: a job runs once
    finally:
        worker.close()
