"""
Phase 6: one budgeted scheduler, and nothing goes round it.

Three separate failures live here. Exchange requests escaping the scheduler is
what gets us blocked, and being blocked used to read as "this company filed
nothing". Building a scheduler per client applies each host budget once per
scheduler, so NSE's one-request-per-second was really four. And NSE's cookie
re-warm hook was wired to a `warm_up` that no one ever passed, so a 403 gave
up on the spot.
"""
import threading
import time

import pytest

from app.exchange.api_requests import AI, BSEClient, NSEClient
from app.exchange.egress import EGRESS_THREAD_PREFIX, EgressScheduler, HostBudget, on_egress_thread


class FakeResponse:
    def __init__(self, status_code=200, content=b"{}"):
        self.status_code = status_code
        self.content = content

    def json(self):
        return {}


class RecordingSession:
    """Stands in for requests.Session, and remembers which thread each call
    came in on - the only way to prove nothing bypassed the pool."""

    def __init__(self, responses=None):
        self.calls = []
        self.threads = []
        self._responses = list(responses or [])
        self._lock = threading.Lock()

    def get(self, url, headers=None, params=None, stream=False, timeout=None):
        # `timeout` mirrors requests.Session.get - the scheduler always passes a
        # bounded one so a stalled host cannot hang the single collection worker.
        with self._lock:
            self.calls.append(url)
            self.threads.append(threading.current_thread().name)
            self.timeouts = getattr(self, "timeouts", [])
            self.timeouts.append(timeout)
            if self._responses:
                return self._responses.pop(0)
        return FakeResponse()


@pytest.fixture
def scheduler():
    made = EgressScheduler(max_workers=4)
    yield made
    made.close()


# --- nothing goes round the scheduler ------------------------------------


def test_every_request_runs_on_an_egress_thread(scheduler):
    session = RecordingSession()

    scheduler.request(session, "https://api.bseindia.com/anything")

    assert session.threads
    assert all(name.startswith(EGRESS_THREAD_PREFIX) for name in session.threads), (
        f"a request escaped the scheduler: {session.threads}"
    )


def test_every_request_carries_a_bounded_timeout(scheduler):
    """`requests` with no timeout blocks forever on a stalled host, and the
    whole pipeline runs on ONE worker - so one hang would freeze every later
    company's refresh. Every outbound request must go out with a finite
    (connect, read) timeout."""
    session = RecordingSession()

    scheduler.request(session, "https://api.bseindia.com/anything")

    assert session.timeouts, "no request was made"
    for timeout in session.timeouts:
        assert timeout is not None, "a request went out with no timeout"
        assert isinstance(timeout, tuple) and len(timeout) == 2
        assert all(isinstance(part, (int, float)) and part > 0 for part in timeout)


def test_a_request_made_from_inside_a_queued_task_still_runs_on_the_pool(scheduler):
    """Work submitted to the scheduler regularly turns round and makes a
    request. Hopping to another worker for it would deadlock the pool, so it
    runs inline - which must still count as being on an egress thread."""
    session = RecordingSession()

    def task():
        assert on_egress_thread()
        return scheduler.request(session, "https://api.bseindia.com/nested")

    scheduler.submit(task).result()

    assert all(name.startswith(EGRESS_THREAD_PREFIX) for name in session.threads)


def test_the_ai_does_not_go_through_the_scheduler():
    """The AI is a paid API that paces itself. Behind an exchange's gate it
    would only make refreshes slower, and it is deliberately absent from the
    budgets."""
    from app.exchange.egress import DEFAULT_BUDGETS

    assert not any("openrouter" in host for host in DEFAULT_BUDGETS)
    assert not hasattr(AI(), "egress")


def _hosts_the_clients_actually_reach() -> set[str]:
    """Every hostname a client will contact, read off the clients themselves.

    Deliberately independent of `exchanges.REGISTRY`: the budgets are derived
    from the registry, so a test that also derived from it could not fail. This
    is the other end of the comparison.
    """
    from urllib.parse import urlparse

    from app.exchange.api_requests import CLIENT_CLASSES, NSE_ARCHIVES

    hosts = set()
    for client_class in CLIENT_CLASSES.values():
        client = client_class(egress=EgressScheduler(budgets={}, max_workers=1))
        for url in (client.base_url, client.api_url):
            hosts.add(urlparse(url).hostname)
        client.egress.close()
    # The listing archives are fetched by URL from a module constant rather
    # than off a client attribute, so they need naming separately.
    hosts.update(urlparse(url).hostname for url in NSE_ARCHIVES.values())
    return {host for host in hosts if host}


def test_every_exchange_host_is_still_budgeted():
    """The rate was raised to four a second per exchange, which is the number
    to lower again if NSE starts refusing. What must not happen is a host
    quietly falling out of the table and inheriting the default: this is the
    only thing standing between a refresh and an anti-bot wall, and being
    walled off used to read as "this company filed nothing".

    This used to hardcode the same four hosts the budget table did, which made
    it a second copy of that list rather than a check on it - a source added to
    neither could not fail it. It now compares what the clients reach against
    what the registry declares, so a new source whose host nobody budgeted is
    caught here.
    """
    from app.exchange.egress import DEFAULT_BUDGETS

    hosts = _hosts_the_clients_actually_reach()
    assert hosts, "no client hosts discovered - the check would pass vacuously"

    unbudgeted = hosts - set(DEFAULT_BUDGETS)
    assert not unbudgeted, (
        f"{sorted(unbudgeted)} would inherit the default budget. Add them to "
        f"the `hosts` of their exchange in exchanges.REGISTRY."
    )
    for host in hosts:
        budget = DEFAULT_BUDGETS[host]
        assert budget.min_interval > 0
        assert budget.max_concurrency <= 4


# --- one scheduler, not six ----------------------------------------------


def test_both_clients_and_every_sub_client_share_one_scheduler(scheduler):
    bse = BSEClient(egress=scheduler)
    nse = NSEClient(egress=scheduler)

    holders = [
        bse.transport, bse.directory, bse.documents,
        nse.transport, nse.directory, nse.announcements, nse.documents,
    ]

    assert all(holder.egress is scheduler for holder in holders), (
        "a sub-client built its own scheduler, so its host budget is counted "
        "separately and the real request rate is a multiple of the agreed one"
    )


def test_one_host_budget_is_shared_across_clients():
    """Two clients on one scheduler must queue behind the same gate. Built
    per-client, each got its own gate and the host saw double."""
    budget = {"www.nseindia.com": HostBudget(min_interval=0.15, max_concurrency=1)}
    made = EgressScheduler(budgets=budget, max_workers=4)
    session = RecordingSession()
    try:
        started = time.monotonic()
        futures = [
            made.submit(made.request, session, "https://www.nseindia.com/a"),
            made.submit(made.request, session, "https://www.nseindia.com/b"),
            made.submit(made.request, session, "https://www.nseindia.com/c"),
        ]
        for future in futures:
            future.result()
        elapsed = time.monotonic() - started
    finally:
        made.close()

    assert len(session.calls) == 3
    # BMP port: 20 ms tolerance for the Windows monotonic-clock resolution (about 16 ms); two full 0.15 s gaps
    # are still required.
    assert elapsed >= 0.3 - 0.02, (
        f"three requests to one host finished in {elapsed:.2f}s - the "
        f"0.15s spacing was not applied to all of them"
    )


# --- NSE's cookie wall ----------------------------------------------------


def test_a_403_re_warms_once_and_retries(scheduler):
    session = RecordingSession([FakeResponse(403), FakeResponse(200)])
    rewarms = []

    response = scheduler.request(
        session, "https://www.nseindia.com/api/anything",
        on_blocked=lambda: rewarms.append(1),
    )

    assert len(rewarms) == 1, "a stale cookie is not a compliance finding"
    assert response.status_code == 200


def test_a_second_403_gives_up_rather_than_looping(scheduler):
    session = RecordingSession([FakeResponse(403), FakeResponse(403)])
    rewarms = []

    response = scheduler.request(
        session, "https://www.nseindia.com/api/anything",
        on_blocked=lambda: rewarms.append(1),
    )

    assert len(rewarms) == 1
    assert response.status_code == 403


def test_constructing_an_nse_client_makes_no_requests(monkeypatch, scheduler):
    """The warm-up used to be two bare session.get calls in __init__, so
    create_app() hung or failed outright whenever NSE was down."""
    sessions = []

    class TrackingSession(RecordingSession):
        def __init__(self):
            super().__init__()
            self.headers = {}
            sessions.append(self)

    monkeypatch.setattr("app.exchange.api_requests.requests.Session", TrackingSession)

    client = NSEClient(egress=scheduler)

    assert sessions and sessions[0].calls == [], (
        f"construction reached the network: {sessions[0].calls}"
    )
    assert client._warm is False


def test_the_warm_up_happens_once_and_goes_through_the_scheduler(scheduler):
    client = NSEClient(egress=scheduler)
    session = RecordingSession()
    client.session = session
    client.transport.session = session

    client.transport.nsefetch("https://www.nseindia.com/api/first")
    client.transport.nsefetch("https://www.nseindia.com/api/second")

    warm_ups = [url for url in session.calls if "/api/" not in url]
    assert len(warm_ups) == len(NSEClient.WARM_UP_URLS), (
        f"the warm-up ran more than once: {warm_ups}. Calling it in front of "
        f"every fetch doubles our traffic to the host least willing to take it"
    )
    assert all(name.startswith(EGRESS_THREAD_PREFIX) for name in session.threads)


def test_a_block_forces_the_warm_up_to_run_again(scheduler):
    client = NSEClient(egress=scheduler)
    session = RecordingSession()
    client.session = session
    client.transport.session = session

    client.ensure_warm()
    warmed_once = len(session.calls)

    client.rewarm()

    assert len(session.calls) == warmed_once + len(NSEClient.WARM_UP_URLS)
    assert client._warm is True
