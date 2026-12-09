"""
Plain data carriers for API-response-derived entities, decoupled from
SQLAlchemy. extract.py produces these from parsed API responses; database.py
is the only module allowed to know how to turn one into (or out of) a
persisted ORM row (models.db_models).

Relationships are nested lists of domain objects (e.g.
Obligation.evidence_filings: list[Filing]) rather than bare ID references,
matching how checker.py/extract.py already use the ORM collections.

No STATUS import here on purpose: models.models (which owns STATUS) imports
Event/Obligation/Filing from this module for re-export, so importing back
would be circular. Obligation.status's default ("pending") mirrors
models.models.STATUS.PENDING.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from app.exchange.exchanges import in_registry_order
from datetime import datetime


@dataclass
class RawFiling:
    """One record as a parser understood it, before enrichment and before it
    becomes a persisted Filing.

    `xbrl_probe_url` / `xbrl_probes` are how a parser *asks for* a document
    probe instead of performing one: parsing stays pure, and the fetch happens
    afterwards through the rate limiter.
    """

    filing_submission_datetime: datetime
    filing_dissemination_datetime: datetime
    headline: str | None = None
    document_url: str | None = None
    metadata: dict = field(default_factory=dict)
    raw_payload: dict | None = None
    xbrl_probe_url: str | None = None
    xbrl_probes: dict[str, str] = field(default_factory=dict)


@dataclass
class Filing:
    company_id: str
    exchange: str
    filing_type: str
    filing_dissemination_datetime: datetime
    filing_submission_datetime: datetime | None = None
    headline: str | None = None
    document_url: str | None = None
    file_metadata: dict | None = None
    raw_payload: dict | None = None
    filing_id: int | None = None


@dataclass
class Obligation:
    company_id: str
    obligation_type: str
    regulation_id: str
    due_at: datetime
    event_id: int | None = None
    status: str = "pending"
    evidence_filings: list[Filing] = field(default_factory=list)
    event: Event | None = None
    obligation_id: int | None = None


#: Where an event came from. `feed` is a filing an exchange published, `time`
#: is the calendar, `auditor` is a company secretary saying it happened when no
#: feed did. Decides whether the pipeline may rewrite the row (only the first
#: two), how its evidence is looked up (see
#: `Database.select_filings_for_obligation`), and what the dashboard shows.
ORIGIN_FEED = "feed"
ORIGIN_TIME = "time"
ORIGIN_AUDITOR = "auditor"

ORIGINS = (ORIGIN_FEED, ORIGIN_TIME, ORIGIN_AUDITOR)


@dataclass
class Event:
    company_id: str
    exchange: str
    event_type: str
    event_datetime: datetime
    source_filing_id: int | None = None
    event_metadata: dict | None = None
    obligations: list[Obligation] = field(default_factory=list)
    event_id: int | None = None
    origin: str = ORIGIN_FEED
    created_by: str | None = None
    created_at: datetime | None = None
    note: str | None = None


#: The `exchange` of a response on a checklist row that no exchange feed backs.
#: Whether the company held a valid AGM has one answer, not a BSE one and an
#: NSE one, so those 177 rows are stored once under this sentinel. Only the 20
#: rows with a `coverage` entry are answered per exchange.
SHARED_EXCHANGE = "ALL"

#: The `period` of a response on a checklist row that falls due once a year.
#:
#: The sibling of SHARED_EXCHANGE. A row whose subject recurs - the
#: shareholding pattern is filed four times a year - is answered once per
#: occurrence, since each has its own deadline, filing and evidence document.
ANNUAL_PERIOD = "FY"


def company_exchanges(company) -> list[str]:
    """The exchanges a company's page and its report are scoped to.

    A company with no listing at all still has a checklist - 177 of its rows
    are about the company itself, not about an exchange - so it gets the shared
    bucket rather than nothing. One function, so the dashboard's tab order and
    the report's section order cannot drift apart.
    """
    return in_registry_order(
        {listing.exchange for listing in company.listings}
    ) or [SHARED_EXCHANGE]


@dataclass
class ChecklistResponse:
    """One auditor-entered row, keyed by (company, financial year, exchange,
    item, period).

    Everything but the key is optional: a row exists as soon as the auditor
    touches any one field.
    """

    company_id: str
    financial_year: str
    item_id: str
    #: "BSE", "NSE", or SHARED_EXCHANGE for a row no exchange feed backs.
    exchange: str = SHARED_EXCHANGE
    #: "Q1".."Q4", "H1"/"H2", or ANNUAL_PERIOD for a row that falls due once.
    period: str = ANNUAL_PERIOD
    applicability: str | None = None
    auditor_status: str | None = None
    remarks: str | None = None
    evidence_filename: str | None = None
    evidence_path: str | None = None
    updated_at: datetime | None = None


#: The vocabulary of every Part A answer. "Not applicable" is a real answer,
#: not a blank: a company keeping its books on paper has no edit-log feature to
#: enable, and that must not read as unanswered forever.
TRAIL_ANSWERS = ("Yes", "No", "Not applicable")


@dataclass
class AuditTrailVerification:
    """Part A: the Rule 3(1) edit-log verification, per company and FY.

    Not exchange-scoped - see the row's docstring in db_models. Every answer is
    optional: a half-answered paper is a normal intermediate state.
    """

    company_id: str
    financial_year: str
    software: str | None = None
    electronic_books: str | None = None
    trail_enabled: str | None = None
    operated_throughout: str | None = None
    tampering: str | None = None
    logs_retained: str | None = None
    remarks: str | None = None
    verified_on: str | None = None
    verified_by: str | None = None
    updated_at: datetime | None = None


@dataclass
class ActivityEntry:
    """Part B: one line of the append-only activity log."""

    company_id: str
    actor: str
    action: str
    financial_year: str | None = None
    target: str | None = None
    at: datetime | None = None
    log_id: int | None = None


@dataclass
class Mr3Report:
    """The particulars the printed MR-3 names, per company and FY."""

    company_id: str
    financial_year: str
    cin: str | None = None
    registered_office: str | None = None
    place: str | None = None
    udin: str | None = None
    fy_end_date: str | None = None
    returned_by: str | None = None
    return_reason: str | None = None
    updated_at: datetime | None = None


@dataclass
class Mr3Signoff:
    """One tier's sign-off. Its existence is the sign-off."""

    company_id: str
    financial_year: str
    role: str
    signed_by: str
    signed_at: datetime | None = None


@dataclass
class Mr3Verification:
    """One tick on the 28-point grid. Its existence is the tick."""

    company_id: str
    financial_year: str
    point_id: str
    role: str
    checked_by: str | None = None
    checked_at: datetime | None = None


@dataclass
class FirmProfile:
    """The audit firm - one per installation, not one per company."""

    firm_name: str | None = None
    pcs_name: str | None = None
    membership_no: str | None = None
    cop_no: str | None = None
    address: str | None = None
    updated_at: datetime | None = None


@dataclass
class CompanyListing:
    """A company's presence on one exchange."""

    company_id: str
    exchange: str
    symbol: str
    identifier: str | None = None
    name: str | None = None
    index: str | None = None
    listing_id: int | None = None


@dataclass
class Company:
    """The tracked company, detached from the session.

    A JSON API cannot serialise live ORM rows (a lazy load on a closed session
    raises), so the API path goes through this instead.
    """

    company_id: str  # ISIN
    name: str
    symbol: str
    start_date: datetime
    end_date: datetime | None = None
    current_year: bool | None = None
    events_last_updated: datetime | None = None
    obligations_last_updated: datetime | None = None
    listings: list[CompanyListing] = field(default_factory=list)


@dataclass
class RumourVerification:
    company_symbol: str
    rumour_datetime: datetime
    name: str | None = None
    subject: str | None = None
    description: dict | None = None
    attachment: str | None = None
    rumour_id: int | None = None
