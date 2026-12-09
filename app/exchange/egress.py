"""
One budgeted queue for every outbound request.

A single scheduler, per-host budgets, backoff on 5xx, and a re-warm hook for
NSE's cookie wall. Unpaced traffic is what NSE blocks on, and being blocked
reads as "this company filed nothing". Every exchange request goes through
`request()`, and every `request()` runs on one of this scheduler's threads -
`on_egress_thread()` exists so a test can prove it.
"""
from __future__ import annotations

import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from urllib.parse import urlparse

from app.exchange.exchanges import REGISTRY as EXCHANGE_REGISTRY

#: Worker threads are named so a test can assert no request escapes the pool.
EGRESS_THREAD_PREFIX = "egress"

#: Statuses that mean the exchange refused us rather than that something broke.
BLOCKED_STATUS_CODES = frozenset({401, 403, 429})


@dataclass(frozen=True)
class HostBudget:
    """How hard we are willing to lean on one host."""

    #: Minimum seconds between two requests to this host.
    min_interval: float = 1.0
    #: How many requests to it may be in flight at once.
    max_concurrency: int = 2
    #: Retries on a 5xx or a transport error.
    max_retries: int = 2
    #: Seconds, doubling per retry.
    backoff: float = 1.0
    #: (connect, read) seconds for a single request. MUST be set: `requests`
    #: with no timeout blocks forever on a stalled server, and because the whole
    #: collection pipeline runs on a single worker thread, one such hang freezes
    #: every future refresh - a company added afterwards would never collect.
    #: A generous read timeout so a slow-but-alive exchange still answers; a
    #: hang trips it, is caught as a transport error, retried, then reported as a
    #: failed source (a "could not verify" row) rather than wedging the app.
    timeout: tuple = (15.0, 90.0)


#: Four requests a second to each exchange. Lower it if NSE starts refusing.
#: The AI endpoint is deliberately absent: it rate-limits itself and gets a
#: bounded pool of its own (see EvidenceExtractor's ai_pool).
EXCHANGE_BUDGET = HostBudget(min_interval=0.25, max_concurrency=4)

#: One entry per host any registered source contacts. Built from the registry
#: so a new source's hosts are budgeted by declaring them next to the source.
DEFAULT_BUDGETS = {
    host: EXCHANGE_BUDGET
    for exchange in EXCHANGE_REGISTRY.values()
    for host in exchange.hosts
}


def on_egress_thread() -> bool:
    return threading.current_thread().name.startswith(EGRESS_THREAD_PREFIX)


class _HostGate:
    """Spacing and concurrency for one host."""

    def __init__(self, budget: HostBudget):
        self.budget = budget
        self._lock = threading.Lock()
        self._next_at = 0.0
        self._slots = threading.BoundedSemaphore(max(1, budget.max_concurrency))

    def __enter__(self):
        self._slots.acquire()
        with self._lock:
            now = time.monotonic()
            wait = max(0.0, self._next_at - now)
            self._next_at = max(now, self._next_at) + self.budget.min_interval
        if wait:
            time.sleep(wait)
        return self

    def __exit__(self, *exc_info):
        self._slots.release()
        return False


class EgressScheduler:
    """The only thing in the app that is allowed to make an HTTP request.

    Also the work queue the collection pipeline submits to. Build one and
    share it: two schedulers against the same host mean twice the budget.
    """

    def __init__(self, budgets: dict[str, HostBudget] | None = None,
                 default_budget: HostBudget | None = None, max_workers: int = 8):
        self.budgets = dict(DEFAULT_BUDGETS if budgets is None else budgets)
        self.default_budget = default_budget or HostBudget()
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers, thread_name_prefix=EGRESS_THREAD_PREFIX
        )
        self._gates: dict[str, _HostGate] = {}
        self._gates_lock = threading.Lock()

    # -- work queue --------------------------------------------------------

    def submit(self, fn, *args, **kwargs) -> Future:
        return self._executor.submit(fn, *args, **kwargs)

    def close(self, wait: bool = True) -> None:
        self._executor.shutdown(wait=wait)

    # -- the one request path ---------------------------------------------

    def request(self, session, url: str, *, headers=None, params=None,
                stream: bool = False, on_blocked=None):
        """Perform one GET, or None if it could not be performed at all.

        Hops onto an egress worker when not already on one, so the budgets
        apply no matter who asked. Running inline when already on a worker
        keeps a request made from inside a queued task from deadlocking.
        """
        if on_egress_thread():
            return self._perform(session, url, headers, params, stream, on_blocked)
        return self._executor.submit(
            self._perform, session, url, headers, params, stream, on_blocked
        ).result()

    def _perform(self, session, url, headers, params, stream, on_blocked):
        gate = self._gate_for(url)
        budget = gate.budget
        rewarmed = False
        attempt = 0

        while True:
            with gate:
                try:
                    response = session.get(url, headers=headers, params=params,
                                           stream=stream, timeout=budget.timeout)
                except Exception as exc:
                    # A timeout lands here too (requests raises Timeout), so a
                    # stalled host is treated as a transport error and retried,
                    # never an indefinite block.
                    print(f"Error fetching {url}: {exc}")
                    response = None

            if response is not None and response.status_code in BLOCKED_STATUS_CODES:
                # NSE 403s when its cookies go stale; re-warm once before
                # giving up - a stale cookie is not a compliance finding.
                if on_blocked and not rewarmed:
                    rewarmed = True
                    try:
                        on_blocked()
                    except Exception as exc:
                        print(f"Re-warm after {response.status_code} failed: {exc}")
                    continue
                return response

            transient = response is None or response.status_code >= 500
            if not transient or attempt >= budget.max_retries:
                return response

            time.sleep(budget.backoff * (2 ** attempt))
            attempt += 1

    def _gate_for(self, url: str) -> _HostGate:
        host = urlparse(url).hostname or ""
        with self._gates_lock:
            gate = self._gates.get(host)
            if gate is None:
                gate = _HostGate(self.budgets.get(host, self.default_budget))
                self._gates[host] = gate
            return gate
