"""The refresh pipeline for one company, ported from the previous implementation's `EvidenceService`.

Order and rules are unchanged:
  1 calendar events (quarter / half-year / year ends) for each listing;
  2 collect every PRIMARY source that is due (or every one, when a person asked: `force`);
  3 events from the filings; 4 obligations from the events (due dates from events.json);
  5 check every open obligation against its filings, downgrading any verdict asserted from ABSENCE of a filing to
    UNVERIFIED when its source failed (or never ran);
  6 then the heavy announcement streams, which score nothing and so never delay the verdicts.

Not ported (yet): the NSE market-wide rumour-verification feed (no table for it; it scores nothing) and the automatic
directors import at the end of a run (that is Phase 2: suggestions into core.director, confirmed by a person).
"""
from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta

from app.exchange.checker import Checker
from app.exchange.collection import (CollectionRun, FetchResult, advance_cursor, fetch_result_from_exception,
                                     next_attempt_after)
from app.exchange.extract import EvidenceExtractor
from app.exchange.models.listing import Listing
from app.exchange.models.models import STATUS
from app.exchange.store import ExchangeStore
from app.exchange.util import ensure_indian, get_indian_now

log = logging.getLogger("bmp.exchange")

PHASE_EVENTS = "events"
PHASE_COLLECTING = "collecting"
PHASE_ANALYSING = "analysing"
PHASE_ANNOUNCEMENTS = "announcements"

#: The heavy announcement streams: they fill "Other filings" and score no obligation, so they are collected last.
DEFERRED_SOURCE_IDS = frozenset({"bse_all_announcements", "nse_all_announcements", "bse_reg30"})


def _no_progress(**_fields) -> None:
    """The default reporter: nobody is watching a scheduled run."""


def _start_of(listing: Listing) -> datetime:
    d = listing.tracked_from
    return ensure_indian(datetime(d.year, d.month, d.day)) if d else get_indian_now()


class RefreshPipeline:
    def __init__(self, store: ExchangeStore, clients: dict, ai, event_definitions, sources, queue, ai_pool=None):
        self.store = store
        self.clients = clients
        self.ai = ai
        self.event_definitions = event_definitions
        self.sources = sources
        self.queue = queue
        self.ai_pool = ai_pool

    # ---- 1 calendar events
    def generate_time_based_events(self, listings: list[Listing]) -> None:
        for listing in listings:
            since = self.store.get_time_generation(listing) or _start_of(listing)
            events = EvidenceExtractor.generate_time_based_events(
                from_date=since, to_date=get_indian_now(), company_id=listing.company_id, exchange=listing.exchange,
                event_definitions=self.event_definitions)
            self.store.add_events(events)
            self.store.set_time_generation(listing, get_indian_now() + timedelta(days=1))

    # ---- 2 collection
    def _collect(self, listing: Listing, api, source, cursor) -> list[FetchResult]:
        extractor = EvidenceExtractor(
            listing=listing, api=api, ai=self.ai, sources=[source], queue=self.queue, ai_pool=self.ai_pool,
            lookup_documents=lambda src, urls: self.store.get_document_extractions(src.id, urls, src.prompt_fingerprint),
            record_documents=self.store.add_document_extractions)
        return extractor.extract_evidence(start_date=ensure_indian(cursor["cursor_at"]))

    def generate_filings(self, listings: list[Listing], force: bool = False, on_progress=None,
                         sources=None) -> dict[str, list[str]]:
        """Collect every source that is due. `force` (a person pressed Refresh) bypasses the once-a-day gate; the
        egress scheduler's per-host budgets still pace every request."""
        report = on_progress or _no_progress
        run_started_at = get_indian_now()
        skipped: list[str] = []
        attempted: list[str] = []
        by_exchange = {l.exchange: l for l in listings}
        with ThreadPoolExecutor(max_workers=8) as executor:
            pending = {}
            for source in (self.sources if sources is None else sources):
                listing = by_exchange.get(source.exchange)
                api = self.clients.get(source.exchange)
                if listing is None or api is None:
                    continue                                   # not listed there, or that exchange is switched off
                cursor = self.store.get_cursor(listing, source.id) or \
                    self.store.add_cursor(listing, source.id, _start_of(listing))
                if not force and ensure_indian(cursor["next_attempt_at"]) > get_indian_now():
                    skipped.append(source.id)
                    continue
                attempted.append(source.id)
                pending[executor.submit(self._collect, listing, api, source, cursor)] = (listing, cursor, source)
            report(phase=PHASE_COLLECTING, total=len(pending), done=0, filings=0, failed=0)
            done = failed = filings = 0
            for future in as_completed(pending):
                listing, cursor, source = pending[future]
                try:
                    results = future.result()
                except Exception as exc:                                        # noqa: BLE001
                    results = [fetch_result_from_exception(source.id, exc)]
                for result in results:
                    self.record_collection_run(listing, result, run_started_at)
                    self.apply_fetch_result(listing, result, cursor)
                    filings += len(result.records)
                    failed += 0 if result.verified else 1
                done += 1
                report(done=done, filings=filings, failed=failed)
        return {"attempted": attempted, "skipped": skipped}

    def record_collection_run(self, listing: Listing, result: FetchResult, started_at) -> None:
        self.store.add_collection_run(listing, CollectionRun(
            company_id=listing.company_id, source_id=result.source_id, started_at=started_at,
            status=result.outcome.value, record_count=len(result.records), error=result.error))
        if not result.verified:
            log.warning("collection failed company=%s source=%s outcome=%s", listing.company_id, result.source_id,
                        result.outcome.value)

    def apply_fetch_result(self, listing: Listing, result: FetchResult, cursor) -> None:
        """Persist what the run found, then move the two clocks. A run we could not read does not move the cursor."""
        if result.records:
            self.store.add_filings(listing, result.records)
        self.store.update_cursor(
            cursor["id"],
            advance_cursor(ensure_indian(cursor["cursor_at"]), result.newest_record_at, result.outcome),
            next_attempt_after(result.outcome))

    # ---- 3-5 events, obligations, checks
    def generate_events_from_filings(self, company_id: int, start: datetime) -> None:
        filings = self.store.get_filings_since(company_id, start)
        events = EvidenceExtractor.extract_events(filings, self.event_definitions)
        if events:
            self.store.add_events(events)

    def generate_obligations(self, company_id: int, start: datetime) -> None:
        events = self.store.get_events(company_id, start)
        events = EvidenceExtractor.assign_obligations(events, self.event_definitions)
        if events:
            self.store.update_events(events)

    def check_obligations(self, company_id: int) -> int:
        checker = Checker(self.sources, self.event_definitions,
                          unverified_sources=self.store.get_unverified_source_ids(
                              company_id, [s.id for s in self.sources]))
        checked = 0
        for event in self.store.get_events(company_id):
            definition = self.event_definitions.get(event.event_type)
            if definition is None:
                continue
            for obligation in event.obligations:
                if obligation.status in (STATUS.FILED, STATUS.PRESENT):
                    continue
                obligation_def = definition.obligations.get(obligation.obligation_type)
                if obligation_def is None:
                    continue
                filings = self.store.select_filings_for_obligation(obligation, obligation_def)
                self.store.update_obligation(checker.check_obligations(event, obligation, filings))
                checked += 1
        return checked

    # ---- the whole run
    def refresh_company(self, company_id: int, force: bool = False, on_progress=None) -> dict:
        report = on_progress or _no_progress
        listings = self.store.listings_for_company(company_id)
        if not listings:
            return {"forced": force, "attempted": 0, "skipped": [], "failed": [], "listings": 0}
        start = min(_start_of(l) for l in listings)
        report(phase=PHASE_EVENTS)
        self.generate_time_based_events(listings)
        primary = [s for s in self.sources if s.id not in DEFERRED_SOURCE_IDS]
        deferred = [s for s in self.sources if s.id in DEFERRED_SOURCE_IDS]
        collected = self.generate_filings(listings, force=force, on_progress=report, sources=primary)
        report(phase=PHASE_ANALYSING)
        self.generate_events_from_filings(company_id, start)
        self.generate_obligations(company_id, start)
        checked = self.check_obligations(company_id)
        report(checks_ready=True)
        if deferred:
            report(phase=PHASE_ANNOUNCEMENTS)
            more = self.generate_filings(listings, force=force, on_progress=report, sources=deferred)
            collected["attempted"].extend(more["attempted"])
            collected["skipped"].extend(more["skipped"])
        runs = self.store.get_latest_collection_runs(company_id)
        return {
            "forced": force, "listings": len(listings), "attempted": len(collected["attempted"]),
            "skipped": collected["skipped"], "checked": checked,
            "failed": sorted(sid for sid in collected["attempted"] if sid in runs and not runs[sid].verified),
        }
