from concurrent.futures import Future
from datetime import datetime, timedelta
from app.exchange.api_requests import AI
from app.exchange.collection import DocumentExtraction, FetchResult, fetch_result_from_exception
from app.exchange.egress import EgressScheduler
from app.exchange.models.models import EventDefinition, STATUS
from app.exchange.models.listing import Listing as CompanyListing
from app.exchange.models.domain import (
    ORIGIN_FEED,
    ORIGIN_TIME,
    Filing,
    Event,
    Obligation,
    RawFiling,
    RumourVerification,
)
from app.exchange.sources import SourceManifest, collect
from app.exchange.sources.enrich import apply_xbrl_probes
from app.exchange.util import TRUE, get_indian_now, ensure_indian


def normalise_ai_datetime(value):
    """Give an AI-returned datetime the same spelling a period rule would.

    Evidence is matched to an obligation by exact string equality on
    `file_metadata` (see `Database.select_filings_for_obligation`), so two
    spellings of one instant are two different quarters. Period rules in
    `sources.mapping` render through `ensure_indian(...).isoformat()` and carry
    `+05:30`; an AI answer is stored as the model typed it, and the prompts ask
    for `'YYYY-03-31T23:59:59'` with no offset - so a filing holding a limited
    review report matched nothing and was reported ABSENT.

    Only values carrying a time are touched. `meeting_date` and `agm_egm_date`
    are plain dates on purpose, compared against rules that render `%Y-%m-%d`,
    and promoting them would break the pairing this fixes. `isoformat()` always
    emits the `T` and `strftime` never does, so requiring one separates them.

    Anything that is not a datetime - `TRUE`, a turnover figure - is returned
    untouched.
    """
    if not isinstance(value, str) or "T" not in value:
        return value
    try:
        parsed = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return value
    return ensure_indian(parsed).isoformat()


class EvidenceExtractor:
    
    @staticmethod
    def extract_events(filings: list[Filing], event_definitions: dict[str, EventDefinition]):
        """
        Returns events based on filings and obligations.
        
        :param filings: List of Filing objects.
        :param obligations: List of obligation definitions.
        """
        events = []
        for filing in filings:
            for event_def in event_definitions.values():
                if filing.filing_type == event_def.evidence[filing.exchange].source_id:
                    event_metadata = {}
                    if any(rk not in filing.file_metadata or filing.file_metadata[rk] is None for rk in event_def.evidence[filing.exchange].result_key):
                        continue
                    for rk in event_def.evidence[filing.exchange].result_key:
                        event_metadata[rk] = filing.file_metadata[rk]
                    for rk in event_def.evidence[filing.exchange].true_keys:
                        event_metadata[rk] = TRUE
                    key = event_def.evidence[filing.exchange].key
                    if isinstance(filing.file_metadata[key], str):
                        try:
                            # Try to parse datetime from string
                            event_datetime = datetime.fromisoformat(filing.file_metadata[key])
                        except ValueError:
                            continue
                    else:
                        event_datetime = filing.file_metadata[key]
                    event = Event(
                        company_id=filing.company_id,
                        exchange=filing.exchange,
                        event_datetime=event_datetime,
                        event_type=event_def.type,
                        source_filing_id=filing.filing_id,
                        event_metadata=event_metadata,
                        origin=ORIGIN_FEED,
                    )
                    events.append(event)
        return events
    
    @staticmethod
    def _calculate_due_date(event_datetime: datetime, deadline: int, time_period: str) -> datetime:
        """
        Calculates the due date based on event datetime and deadlines.
        
        :param event_datetime: The datetime of the event.
        :param deadlines: The number of days or hours until the obligation is due.
        :param time_period: 'D' for days, 'H' for hours.
        :return: Calculated due date as datetime.
        """
        if deadline == 0:
            return event_datetime
        elif time_period == 'D':
            return event_datetime.replace(hour=23, minute=59, second=59) + timedelta(days=deadline)
        elif time_period == 'H':
            return event_datetime + timedelta(hours=deadline)
        elif time_period == 'M':
            # Minutes - for intraday deadlines like Reg 30(6)'s 30-minute
            # outcome disclosure, measured exactly from the event datetime (the
            # meeting's conclusion) rather than end-of-day.
            return event_datetime + timedelta(minutes=deadline)
        else:
            raise ValueError("Invalid time period. Use 'D' days, 'H' hours or 'M' minutes.")
    
    @staticmethod
    def assign_obligations(events: list[Event], event_defs: dict[str, EventDefinition]) -> list[Event]:
        """
        Assigns obligations to events based on obligation definitions.
        
        :param events: List of Event objects.
        :param obligations: List of obligation definitions.
        """
        modified_events = []
        for event in events:
            existing_obligation_types = {obligation.obligation_type for obligation in event.obligations}
            event_def = event_defs.get(event.event_type)
            if event_def:
                for obligation_def in event_def.obligations.values():
                    if obligation_def.type in existing_obligation_types:
                        continue
                    status = STATUS.NOT_FILED
                    if obligation_def.evidence.get(event.exchange) is None or obligation_def.evidence.get(event.exchange).source_id is None or obligation_def.evidence.get(event.exchange).source_id == "":
                        status = STATUS.NOT_IMPLEMENTED
                    elif obligation_def.evidence.get(event.exchange).key != "filing_submission_datetime" and obligation_def.evidence.get(event.exchange).key != "filing_dissemination_datetime":
                        status = STATUS.ABSENT
                    obligation = Obligation(
                        company_id=event.company_id,
                        obligation_type=obligation_def.type,
                        event_id=event.event_id,
                        regulation_id=obligation_def.regulation,
                        due_at=EvidenceExtractor._calculate_due_date(event.event_datetime, obligation_def.deadline, obligation_def.time_period),
                        status=status
                    )
                    event.obligations.append(obligation)
                modified_events.append(event)
        return modified_events
    
    @staticmethod
    def generate_time_based_events(from_date: datetime, to_date: datetime, company_id: str, exchange: str, event_definitions: dict[str, EventDefinition]) -> list[Event]:
        """
        Generates time-based events for the given date range.
        
        :param from_date: Start date for event generation.
        :param to_date: End date for event generation.
        :param company_id: Company identifier.
        :param exchange: Exchange identifier.
        :param event_definitions: Definitions of time-based events.
        :return: List of generated Event objects.
        """
        events = []
        year_start = from_date.year
        year_end = to_date.year
        to_date = ensure_indian(to_date)
        from_date = ensure_indian(from_date)
        event_info = []
        for year in range(year_start, year_end + 1):
            q1_datetime = ensure_indian(datetime(year, 6, 30, 23, 59, 59))
            if from_date <= q1_datetime <= to_date:
                event_info.append(("quarter_1", q1_datetime))
            q2_datetime = ensure_indian(datetime(year, 9, 30, 23, 59, 59))
            if from_date <= q2_datetime <= to_date:
                event_info.append(("quarter_2", q2_datetime))
                event_info.append(("half_year_1", q2_datetime))
            q3_datetime = ensure_indian(datetime(year, 12, 31, 23, 59, 59))
            if from_date <= q3_datetime <= to_date:
                event_info.append(("quarter_3", q3_datetime))
            q4_datetime = ensure_indian(datetime(year, 3, 31, 23, 59, 59))
            if from_date <= q4_datetime <= to_date:
                event_info.append(("quarter_4", q4_datetime))
                event_info.append(("half_year_2", q4_datetime))
                event_info.append(("year", q4_datetime))
        for info in event_info:
            event_type, event_datetime = info
            event_def = event_definitions.get(event_type)
            if event_def:
                metadata = {}
                for rk in event_def.evidence[exchange].result_key:
                    metadata[rk] = TRUE
                event_datetime = ensure_indian(event_datetime)
                metadata[event_def.evidence[exchange].key] = event_datetime.isoformat()
                event = Event(
                    company_id=company_id,
                    exchange=exchange,
                    event_datetime=event_datetime,
                    event_type=event_type,
                    source_filing_id=None,
                    event_metadata=metadata,
                    origin=ORIGIN_TIME,
                )
                events.append(event)
        return events
    
    def __init__(self, listing: CompanyListing, api, ai: AI, sources: list[SourceManifest],
                 queue: EgressScheduler, ai_pool=None, lookup_documents=None,
                 record_documents=None):
        self.listing = listing
        self.api = api
        self.ai = ai
        self.sources = sources
        #: The egress scheduler. Every exchange request goes through it, so
        #: the per-host budgets hold no matter which part of the pipeline asked.
        self.queue = queue
        #: Separate pool for the AI, which is a paid API that paces itself and
        #: has no business behind an exchange's one-request-per-second gate.
        #: None means run AI calls inline, which is what the offline tests want.
        self.ai_pool = ai_pool
        #: `(src, urls) -> {url: DocumentExtraction}` for documents already
        #: read, and a sink for the ones read this run. Callables rather than a
        #: database handle, so this class stays testable against plain fakes; a
        #: lookup rather than a dict because the URLs are only known once the
        #: feed has answered.
        self.lookup_documents = lookup_documents
        self.record_documents = record_documents

    def extract_evidence(self, start_date) -> list[FetchResult]:
        """One FetchResult per source, whose `records` are domain Filings.

        Returning results rather than a flat list of filings is what lets the
        caller tell "this source found nothing" apart from "this source could
        not be read" - the second must not advance the fetch cursor and must
        not be reported as a compliance violation.
        """
        futures = []
        for src in self.sources:
            if src.exchange != self.listing.exchange:
                continue
            # collect() is fetch + parse only. Enrichment and AI extraction
            # happen in finish(), on this thread - submitting more work to the
            # same queue from inside one of its own workers can deadlock it.
            fut = self.queue.submit(collect, self.api, src, self.listing, start_date)
            futures.append((fut, src))
        results = []
        for fut, src in futures:
            try:
                results.append(self.finish(fut.result(), src))
            except Exception as exc:
                results.append(fetch_result_from_exception(src.id, exc))
        return results

    def finish(self, result: FetchResult, src: SourceManifest) -> FetchResult:
        """Turn parsed RawFilings into Filings: resolve the document probes the
        parser asked for, then run AI extraction if the source uses it.

        Documents we have read before are filled in from what was recorded
        then, and never fetched or re-extracted. Only 10 of the 27 sources
        accept a from-date, so without this the other 17 re-downloaded every
        document and re-paid for the same AI answer on every single run.
        """
        if not result.verified:
            return result
        try:
            fresh = self._recall_documents(result.records, src)
            # Only documents we have never read reach the network.
            apply_xbrl_probes(fresh, self.api, self.queue)
            failed = self._extract_with_ai(fresh, src) if src.ai else set()
            self._remember_documents(fresh, src, failed)
            filings = self._emit(result.records, src)
        except Exception as exc:
            return fetch_result_from_exception(src.id, exc)

        # The run keeps the outcome and the newest-record time the fetch
        # reported: an AI pass that extracted nothing usable is still a source
        # we successfully read, up to the date the feed showed us.
        return FetchResult(
            source_id=src.id,
            outcome=result.outcome,
            records=filings,
            newest_record_at=result.newest_record_at,
        )

    # -- reading each document once ---------------------------------------

    @staticmethod
    def _document_key(ann: RawFiling) -> str | None:
        """The URL whose contents an extraction is about. Probe sources map the
        same `xbrlurl` to both fields; the fallback covers a parser that only
        sets the probe."""
        return ann.document_url or ann.xbrl_probe_url

    def _recall_documents(self, records: list[RawFiling], src: SourceManifest) -> list[RawFiling]:
        """Fill in what we already extracted, and return only what is left.

        A recalled record keeps its own mapped metadata and gains the stored
        keys, so it produces the same Filing it did the first time - which is
        what makes this safe to do before the fetch rather than after it.
        """
        if not src.extraction_keys or not self.lookup_documents:
            # Nothing about this source depends on reading a document, so
            # there is nothing to remember and nothing to save.
            return list(records)

        keys = [self._document_key(ann) for ann in records]
        known = self.lookup_documents(src, [k for k in keys if k]) or {}

        fresh = []
        for ann, key in zip(records, keys):
            prior = known.get(key) if key else None
            if prior is None:
                fresh.append(ann)
                continue
            ann.metadata.update(prior.metadata or {})
        return fresh

    def _remember_documents(self, records: list[RawFiling], src: SourceManifest,
                            failed: set) -> None:
        """Record every document we just finished with.

        Including the ones that gave nothing: `_emit` drops those, so without a
        row here there would be no trace they were ever read and they would be
        re-fetched and re-sent to the AI every run, forever.

        A document whose fetch or AI call *failed* is deliberately absent - a
        transport error is not an answer, and it should come round again.
        """
        if not self.record_documents or not src.extraction_keys:
            return

        extractions = []
        for ann in records:
            key = self._document_key(ann)
            if not key or key in failed:
                continue
            if ann.xbrl_probe_url and ann.xbrl_probes and not (
                    ann.xbrl_probes.keys() & ann.metadata.keys()):
                # probe_xbrl returns {} only when the document could not be
                # fetched; a document that was read answers every probe.
                continue
            found = {k: ann.metadata[k] for k in src.extraction_keys if k in ann.metadata}
            extractions.append(
                DocumentExtraction.of(src.id, key, src.prompt_fingerprint, found)
            )
        if extractions:
            self.record_documents(extractions)

    def _emit(self, records: list[RawFiling], src: SourceManifest) -> list[Filing]:
        if not src.ai:
            return self._emit_filings(records, src.id, self.listing)
        # Sources whose whole point is an AI answer produce nothing useful
        # without one, so a record with no extracted key is left out and
        # retried - unless _recall_documents already knows the document holds
        # nothing.
        expected = {cfg.get("result_key") for cfg in src.ai if cfg.get("result_key")}
        return self._emit_filings(
            [ann for ann in records if not expected or (expected & ann.metadata.keys())],
            src.id,
            self.listing,
        )

    def _emit_filings(self, announcements: list[RawFiling], source_id: str, listing: CompanyListing = None):
        return [
            Filing(
                company_id=listing.company_id,
                exchange=listing.exchange,
                filing_type=source_id,
                filing_dissemination_datetime=ann.filing_dissemination_datetime,
                filing_submission_datetime=ann.filing_submission_datetime,
                headline=ann.headline,
                document_url=ann.document_url,
                file_metadata=ann.metadata,
                raw_payload=ann.raw_payload,
            )
            for ann in announcements
        ]


    def _run_ai(self, fn, *args, **kwargs):
        """The AI is a paid API that rate-limits itself, so it gets a bounded
        pool of its own rather than a slot behind an exchange's
        one-request-per-second gate. Inline when there is no pool, which is
        what the offline tests want."""
        if self.ai_pool is None:
            future: Future = Future()
            try:
                future.set_result(fn(*args, **kwargs))
            except Exception as exc:
                future.set_exception(exc)
            return future
        return self.ai_pool.submit(fn, *args, **kwargs)

    def _extract_with_ai(self, announcements: list[RawFiling], src: SourceManifest) -> set:
        """Read each announcement's document and merge the AI's answers into
        its metadata, in place.

        Returns the document URLs whose fetch or AI call *failed*, so the
        caller knows not to record them as read. Documents go through the
        egress scheduler because they are exchange traffic; the AI calls do
        not, because they are not.
        """
        failed = set()
        if not announcements:
            return failed

        if not getattr(self.ai, "enabled", True):
            # BMP port: the AI for public filings is switched off. Do not download documents we cannot read; mark
            # them unread so they are tried again once it is switched on (nothing is recorded as "read, empty").
            return {self._document_key(ann) for ann in announcements if ann.document_url}

        prompts = src.ai

        document_futures = []
        for idx, ann in enumerate(announcements):
            url = ann.document_url
            if not url:
                continue
            if url.endswith(".pdf"):
                document_futures.append((idx, self.queue.submit(self.api.pdfFile, url), "pdf"))
            elif url.endswith(".xml"):
                document_futures.append((idx, self.queue.submit(self.api.xbrlFile, url), "xml"))
            else:
                # A type we have no branch for. Not attempted, so not an answer
                # - recording it would permanently write off every document of
                # a kind the exchange has only just started using.
                failed.add(self._document_key(ann))

        documents_by_index: dict[int, tuple[object, str]] = {}
        for ann_idx, fut, file_type in document_futures:
            try:
                document = fut.result()
            except Exception:
                document = None
            documents_by_index[ann_idx] = (document, file_type)
            if not document:
                failed.add(self._document_key(announcements[ann_idx]))

        ai_futures_info = []  # (future, ann_index, result_keys)
        for ann_idx, (document, file_type) in documents_by_index.items():
            if not document:
                continue
            prompt_array = [cfg.get("prompt") for cfg in prompts]
            rks = [cfg.get("result_key") for cfg in prompts]
            if file_type == "pdf":
                pageStart = 0
                pageEnd = 0
                for prompt_cfg in prompts:
                    page_end = prompt_cfg.get("page_end")
                    if page_end is not None and page_end == -1:
                        pageEnd = -1
                    elif page_end is not None and page_end > pageEnd:
                        pageEnd = page_end
                fut = self._run_ai(
                    self.ai.process_pdf, document, prompt_array,
                    pageStart=pageStart, pageEnd=pageEnd,
                )
            else:
                fut = self._run_ai(self.ai.process_text, document, prompt_array)
            ai_futures_info.append((fut, ann_idx, rks))

        for fut, ann_idx, rks in ai_futures_info:
            try:
                res = fut.result()
            except Exception:
                res = None
            if res is None:
                # The call itself did not come back. That is not "the document
                # said nothing", so it must stay retryable.
                failed.add(self._document_key(announcements[ann_idx]))
                continue
            metadata = announcements[ann_idx].metadata
            # Accept both single-string and list responses. If lengths differ,
            # map available responses to their corresponding result keys.
            if isinstance(res, str):
                if len(rks) == 1 and rks[0] and res != "None":
                    metadata[rks[0]] = normalise_ai_datetime(res)
            elif isinstance(res, (list, tuple)):
                for rk, value in zip(rks, res):
                    if value and value != "None" and rk:
                        metadata[rk] = normalise_ai_datetime(value)
                # If res is shorter than rks, we quietly accept the mapped subset

        for document, file_type in documents_by_index.values():
            if document and file_type == "pdf":
                try:
                    document.close()
                except Exception:
                    pass
        return failed

class RumourVerificationExtractor():
    def __init__(self, api, queue: EgressScheduler):
        self.api = api
        self.queue = queue

    def extract_evidence(self) -> FetchResult:
        fut = self.queue.submit(
            self.extract_evidence_worker,
            self.api
        )
        try:
            return fut.result()
        except Exception as exc:
            return fetch_result_from_exception("nse_rumour_verification", exc)

    def extract_evidence_worker(self, api) -> FetchResult:
        try:
            announcements = api.rumourVerification()
        except Exception as exc:
            return fetch_result_from_exception("nse_rumour_verification", exc)
        filings = []
        for ann in announcements or ():
            filing = RumourVerification(
                company_symbol=ann.get("symbol"),
                name=ann.get("name"),
                subject=ann.get("subject"),
                rumour_datetime=get_indian_now(),
                description=ann.get("description"),
                attachment=ann.get("attachement")
            )
            filings.append(filing)
        return FetchResult.collected("nse_rumour_verification", filings)