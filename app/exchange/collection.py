"""
The outcome of one attempt to collect one source for one company.

Everything below exists to keep two very different situations apart:

  - the exchange told us this company filed nothing  (EMPTY - a real finding)
  - we could not get an answer out of the exchange   (BLOCKED/DRIFT/ERROR)

Before this, both arrived as an empty list, and the compliance report treated
both as "they did not file". In a tool whose output is whether a company broke
the law, that is the difference between a finding and a fabrication.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from enum import Enum


class FetchOutcome(str, Enum):
    #: Records came back and parsed.
    OK = "ok"
    #: The feed answered, and this company has nothing on it.
    EMPTY = "empty"
    #: The exchange refused us (401/403/429) - typically NSE's anti-bot wall.
    BLOCKED = "blocked"
    #: The feed answered in a shape we no longer understand: a mapped field is
    #: gone. Almost always an exchange renaming something.
    SCHEMA_DRIFT = "schema_drift"
    #: Anything else that stopped us getting an answer.
    ERROR = "error"

    @property
    def verified(self) -> bool:
        """Whether this run actually tells us what the company filed.

        Only OK and EMPTY do. The rest mean "unknown", which must not be
        reported as a violation and must not advance the fetch cursor past
        filings we never saw.
        """
        return self in (FetchOutcome.OK, FetchOutcome.EMPTY)


class SchemaDriftError(Exception):
    """A field a parser maps is absent from a record.

    Absent, not empty: a record that carries the key with a blank value is a
    blank record and gets skipped as before. A key that has vanished entirely
    means the feed changed under us, and every record will be skipped - which
    reads exactly like "this company filed nothing" unless we say so out loud.
    """

    def __init__(self, *, parser: str, field: str, record_keys=()):
        self.parser = parser
        self.field = field
        self.record_keys = sorted(record_keys)
        super().__init__(
            f"{parser}: mapped field '{field}' is absent from the record - "
            f"the feed has keys {self.record_keys}"
        )


@dataclass
class FetchResult:
    """What one source produced for one company on one run."""

    source_id: str
    outcome: FetchOutcome
    records: list = field(default_factory=list)
    error: str | None = None
    #: Submission time of the newest record the *feed* returned, not of the
    #: newest one that survived to become a Filing: a document that held
    #: nothing still proves we could see up to its date.
    newest_record_at: datetime | None = None

    @property
    def verified(self) -> bool:
        return self.outcome.verified

    @classmethod
    def collected(cls, source_id: str, records: list) -> "FetchResult":
        """A successful run: OK when it produced records, EMPTY when it did
        not. Both are verified."""
        records = list(records or [])
        outcome = FetchOutcome.OK if records else FetchOutcome.EMPTY
        return cls(
            source_id=source_id,
            outcome=outcome,
            records=records,
            newest_record_at=newest_submission(records),
        )

    @classmethod
    def failed(cls, source_id: str, outcome: FetchOutcome, error: str) -> "FetchResult":
        return cls(source_id=source_id, outcome=outcome, records=[], error=error)


def newest_submission(records) -> datetime | None:
    """The latest submission time among these records, ignoring any without
    one. Records arrive in whatever order the exchange chose."""
    submitted = [
        record.filing_submission_datetime
        for record in (records or ())
        if getattr(record, "filing_submission_datetime", None) is not None
    ]
    return max(submitted) if submitted else None


def classify_exception(exc: BaseException) -> FetchOutcome:
    """Map an exception raised anywhere in the fetch/parse pipeline onto an
    outcome. Imported lazily to keep this module free of api_requests."""
    from app.exchange.api_requests import SourceUnavailable

    if isinstance(exc, SchemaDriftError):
        return FetchOutcome.SCHEMA_DRIFT
    if isinstance(exc, SourceUnavailable) and exc.blocked:
        return FetchOutcome.BLOCKED
    return FetchOutcome.ERROR


def describe_exception(exc: BaseException) -> str:
    return f"{type(exc).__name__}: {exc}"


def fetch_result_from_exception(source_id: str, exc: BaseException) -> FetchResult:
    return FetchResult.failed(source_id, classify_exception(exc), describe_exception(exc))


# --- reading a document once ---------------------------------------------


class ExtractionStatus(str, Enum):
    #: The document answered and we got keys out of it.
    EXTRACTED = "extracted"
    #: We read the document and it had nothing to give. Recorded all the same:
    #: without "we already asked", the document is re-fetched and re-sent to
    #: the AI on every run forever.
    NO_DATA = "no_data"


@dataclass
class DocumentExtraction:
    """One document we have already read, and what came out of it."""

    source_id: str
    document_url: str
    prompt_fingerprint: str
    status: ExtractionStatus
    metadata: dict = field(default_factory=dict)
    extracted_at: datetime | None = None

    @classmethod
    def of(cls, source_id: str, document_url: str, fingerprint: str,
           metadata: dict) -> "DocumentExtraction":
        return cls(
            source_id=source_id,
            document_url=document_url,
            prompt_fingerprint=fingerprint,
            status=ExtractionStatus.EXTRACTED if metadata else ExtractionStatus.NO_DATA,
            metadata=dict(metadata or {}),
        )


# --- when to come back, and from when -----------------------------------

#: Gap before re-asking a source we successfully read.
VERIFIED_RETRY_INTERVAL = timedelta(days=1)

#: Gap before re-asking a source we failed to read, by reason. SCHEMA_DRIFT
#: gets the longest because retrying cannot fix it - a parser has to change -
#: while a plain ERROR is usually transient and worth another go soon.
FAILURE_BACKOFF = {
    FetchOutcome.BLOCKED: timedelta(hours=6),
    FetchOutcome.SCHEMA_DRIFT: timedelta(days=1),
    FetchOutcome.ERROR: timedelta(minutes=30),
}
DEFAULT_FAILURE_BACKOFF = timedelta(minutes=30)


def advance_cursor(current: datetime, newest_record_at: datetime | None,
                   outcome: FetchOutcome, now: datetime | None = None) -> datetime:
    """Where the fetch cursor should sit after a run.

    The cursor is the last point from which nothing came back: it lands on the
    newest filing this run actually returned, and everything after that is
    re-asked next time. Deliberately not "now", and not a fixed window behind
    now either - a lookback is a guess at how far the exchanges backdate.

    Re-asking the open end costs one feed request, since every document inside
    it is already in `document_extractions` and is not re-fetched.

    Two rules:

    - only a run that produced records moves it. A blocked run, or a 200 with
      an empty body that was really a soft failure, must not certify a window
      we never saw.
    - it never moves backwards, and never past now.

    Known limit: a filing backdated to *before* the newest one we already hold
    will not come back into range for the ten sources that take a from-date.
    """
    from app.exchange.util import ensure_indian, get_indian_now

    now = ensure_indian(now or get_indian_now())
    current = ensure_indian(current) if current is not None else None
    if outcome is not FetchOutcome.OK or newest_record_at is None:
        return current
    candidate = min(ensure_indian(newest_record_at), now)
    if current is None:
        return candidate
    return max(current, candidate)


def next_attempt_after(outcome: FetchOutcome, now: datetime | None = None) -> datetime:
    """When this source becomes due again."""
    from app.exchange.util import ensure_indian, get_indian_now

    now = ensure_indian(now or get_indian_now())
    if outcome.verified:
        return now + VERIFIED_RETRY_INTERVAL
    return now + FAILURE_BACKOFF.get(outcome, DEFAULT_FAILURE_BACKOFF)


@dataclass
class CollectionRun:
    """One recorded attempt, so a later report can say *why* it has no
    evidence rather than silently asserting there is none."""

    company_id: str
    source_id: str
    started_at: datetime
    status: str
    record_count: int = 0
    error: str | None = None
    run_id: int | None = None

    @property
    def verified(self) -> bool:
        try:
            return FetchOutcome(self.status).verified
        except ValueError:
            return False
