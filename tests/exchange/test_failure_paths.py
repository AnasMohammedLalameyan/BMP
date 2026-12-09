"""
Phase 0 regression tests: the failure paths that used to turn a fetch problem
into a wrong audit rather than a visible gap.

Three distinct bugs are covered:

1. `nse_financial_results` was named in events.json but existed nowhere else.
   The id being non-empty made assign_obligations skip its NOT_IMPLEMENTED
   branch, so every NSE company was reported as violating the 24h/48h
   financial-results obligations.
2. `xbrlFile()` returns None on a non-200 and the parsers called `.find()` on
   it unguarded - one bad document lost every other record in the batch.
3. `bsefetch`/`nsefetch` return None when the request raises, and ~20 error
   paths did `print(..., response.status_code)` - an AttributeError from
   inside the error handler.
"""
from datetime import datetime

import pytest

from app.exchange.sources import collect, load_source_list, map_records
from app.exchange.sources.enrich import apply_xbrl_probes, probe_xbrl
from app.exchange.extract import EvidenceExtractor
from app.exchange.paths import resource_path
from app.exchange.models.listing import Listing as CompanyListing
from app.exchange.models.domain import Event
from app.exchange.models.models import STATUS, EventDefinition
from app.exchange.util import ensure_indian

OLD_START_DATE = ensure_indian(datetime(2000, 1, 1))

FINANCIAL_RESULT_OBLIGATIONS = (
    "submit_financial_results_board_meeting",
    "financial_results_posted_board_meeting",
)


@pytest.fixture(scope="module")
def event_definitions():
    return EventDefinition.load_events_from_file(resource_path("events.json"))


# --- 1. the false-violation gap ------------------------------------------


@pytest.mark.parametrize("obligation_type", FINANCIAL_RESULT_OBLIGATIONS)
def test_nse_financial_results_obligations_report_not_implemented(
    event_definitions, obligation_type
):
    event = Event(
        company_id="TESTISIN0001",
        exchange="NSE",
        event_type="board_meeting_financial_results",
        event_datetime=ensure_indian(datetime(2020, 1, 15, 10, 0, 0)),
        event_metadata={},
    )

    [modified] = EvidenceExtractor.assign_obligations([event], event_definitions)
    obligation = next(
        o for o in modified.obligations if o.obligation_type == obligation_type
    )

    assert obligation.status == STATUS.NOT_IMPLEMENTED, (
        f"{obligation_type} on NSE must report NOT_IMPLEMENTED, not assert a "
        f"violation, while no NSE financial-results source exists"
    )


def test_bse_financial_results_obligations_still_check(event_definitions):
    """The BSE side is genuinely wired, so blanking the NSE id must not have
    silenced it too."""
    event = Event(
        company_id="TESTISIN0001",
        exchange="BSE",
        event_type="board_meeting_financial_results",
        event_datetime=ensure_indian(datetime(2020, 1, 15, 10, 0, 0)),
        event_metadata={},
    )

    [modified] = EvidenceExtractor.assign_obligations([event], event_definitions)

    for obligation_type in FINANCIAL_RESULT_OBLIGATIONS:
        obligation = next(
            o for o in modified.obligations if o.obligation_type == obligation_type
        )
        assert obligation.status != STATUS.NOT_IMPLEMENTED


# --- 2. XBRL probes on a failed document fetch ---------------------------


class FailingXbrlApi:
    """A client whose document fetches all fail, exactly as the real ones
    behave on a non-200: xbrlFile returns None rather than raising."""

    base_url = "https://example.test"

    def xbrlFile(self, url):
        return None


def test_probe_xbrl_returns_no_keys_when_document_missing():
    assert probe_xbrl(None, {"significant_beneficial_owner": "some:tag"}) == {}


def test_probe_xbrl_marks_present_and_absent_tags():
    result = probe_xbrl("<xbrl>some:present</xbrl>", {
        "yes": "some:present",
        "no": "some:absent",
    })
    assert result == {"yes": "TRUE", "no": "FALSE"}


def make_listing(exchange: str) -> CompanyListing:
    return CompanyListing(
        company_id="TESTISIN0001",
        exchange=exchange,
        symbol="TESTSYM",
        identifier="500001" if exchange == "BSE" else "TESTSYM",
        name="Test Company",
        index="equities",
    )


SOURCES = {source.id: source for source in load_source_list(resource_path("sources.json"))}

#: Every source that declares an XBRL probe, with the metadata key it derives
#: from the record itself (which must survive a failed document fetch).
SOURCES_THAT_PROBE_XBRL = [
    pytest.param(source_id, key, id=source_id)
    for source_id, key in [
        ("bse_shareholding_pattern", "quarter"),
        ("bse_corporate_governance", "quarter"),
        ("bse_financial_statements", "quarter"),
        ("nse_shareholding_pattern", "quarter"),
        ("nse_financial_statements", "quarter"),
    ]
]


def map_fixture(source_id):
    from app.exchange.tools.record_fixtures import load_fixture

    source = SOURCES[source_id]
    filings = map_records(
        load_fixture(source_id)["records"], source,
        base_url="https://example.test", start_date=OLD_START_DATE,
    )
    probe_keys = {key for filing in filings for key in filing.xbrl_probes}
    return source, filings, probe_keys


def test_every_declared_probe_is_covered_here():
    """So a source that starts probing documents does not quietly skip these
    failure tests."""
    probing = {s.id for s in SOURCES.values() if s.enrichments}
    covered = {param.values[0] for param in SOURCES_THAT_PROBE_XBRL}
    assert probing == covered


@pytest.mark.parametrize("source_id,record_key", SOURCES_THAT_PROBE_XBRL)
def test_enrichment_survives_failed_xbrl_fetch(source_id, record_key):
    """A failed document fetch must cost only the probed keys, not the record
    and not the rest of the batch."""
    _, filings, probe_keys = map_fixture(source_id)
    assert filings and probe_keys, f"{source_id} is supposed to declare a probe"

    apply_xbrl_probes(filings, FailingXbrlApi())

    assert record_key in filings[0].metadata, (
        "metadata derived from the record itself must still be present"
    )
    for key in probe_keys:
        assert key not in filings[0].metadata, (
            "an unanswerable probe must leave the key absent, not answer it FALSE"
        )


@pytest.mark.parametrize("source_id,record_key", SOURCES_THAT_PROBE_XBRL)
def test_enrichment_survives_a_raising_document_client(source_id, record_key):
    class RaisingXbrlApi:
        base_url = "https://example.test"

        def xbrlFile(self, url):
            raise ConnectionError("network down")

    _, filings, probe_keys = map_fixture(source_id)
    apply_xbrl_probes(filings, RaisingXbrlApi())

    assert record_key in filings[0].metadata
    for key in probe_keys:
        assert key not in filings[0].metadata


@pytest.mark.parametrize("source_id,record_key", SOURCES_THAT_PROBE_XBRL)
def test_enrichment_answers_probes_when_the_document_arrives(source_id, record_key):
    source, filings, probe_keys = map_fixture(source_id)

    class AnsweringXbrlApi:
        base_url = "https://example.test"

        def xbrlFile(self, url):
            return "<xbrl>" + " ".join(e["tag"] for e in source.enrichments) + "</xbrl>"

    apply_xbrl_probes(filings, AnsweringXbrlApi())

    for key in probe_keys:
        assert filings[0].metadata[key] == "TRUE"


# --- 3. error paths against a None response ------------------------------


class NoResponseSession:
    """Stands in for a session whose every request raises - which is what
    makes bsefetch/nsefetch hand back None."""

    def get(self, *args, **kwargs):
        raise ConnectionError("network down")


class DeadTransport:
    """A client whose every request fails, which is what makes bsefetch and
    nsefetch hand back None."""

    api_url = "https://example.test/api"
    base_url = "https://example.test"

    def fetch(self, url, params=None):
        return None

    def xbrlFile(self, url):
        return None


@pytest.mark.parametrize("source_id", sorted(SOURCES), ids=sorted(SOURCES))
def test_a_feed_we_could_not_read_reports_a_failure_not_an_empty_result(source_id):
    """No source may answer "this company filed nothing" when the request
    never came back. The error path itself must also survive a None response
    rather than raising AttributeError from inside the handler."""
    result = collect(DeadTransport(), SOURCES[source_id], make_listing("BSE"), OLD_START_DATE)

    assert not result.verified, (
        f"{source_id}: a dead transport produced a verified outcome, so its "
        f"obligations would be reported as violations"
    )
    assert result.records == []
    assert "request failed" in result.error


@pytest.mark.parametrize("method", ["xbrlFile", "xbrlFilePDF", "pdfFile"])
def test_bse_document_error_paths_return_none_on_failed_request(method):
    """Document fetches stay best-effort and keep returning None: a missing
    document costs the keys it would have probed, not the whole run."""
    from app.exchange.api_requests import BSEDocumentAPI

    client = BSEDocumentAPI(NoResponseSession(), "https://example.test/", "https://example.test/api")
    assert getattr(client, method)("/some/doc") is None


@pytest.mark.parametrize("method", ["xbrlFile", "xbrlFilePDF", "pdfFile"])
def test_nse_document_error_paths_return_none_on_failed_request(method):
    from app.exchange.api_requests import NSEDocumentAPI

    client = NSEDocumentAPI(NoResponseSession(), {}, "https://example.test/api")
    assert getattr(client, method)("https://example.test/some/doc") is None
