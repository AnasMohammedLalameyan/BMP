"""
The manifest itself: loading, validation, and the request engine.

The old test_adapter_specs.py checked that four independently-editable things
- an api_method name, an args_builder, a parser id and an options dict - still
agreed with each other, because nothing else could. There is one thing now, so
what is worth testing changed: that a malformed manifest is rejected at load
time rather than silently collecting nothing, and that the request engine
turns a manifest into the same HTTP call the hand-written client method used
to make.
"""
import json

import pytest

from app.exchange.api_requests import BSEClient, NSEClient, SourceUnavailable
from app.exchange.paths import resource_path
from app.exchange.models.listing import Listing as CompanyListing
from app.exchange.sources import ManifestError, build_manifest, load_source_list
from app.exchange.sources.endpoints import RequestContext, build_url, fetch_records, resolve_params, walk
from app.exchange.util import ensure_indian

from datetime import datetime

SOURCES = load_source_list(resource_path("sources.json"))
SOURCE_IDS = [source.id for source in SOURCES]

START_DATE = ensure_indian(datetime(2020, 4, 1))
END_DATE = ensure_indian(datetime(2020, 6, 30))


def make_listing(exchange: str) -> CompanyListing:
    return CompanyListing(
        company_id="TESTISIN0001",
        exchange=exchange,
        symbol="TESTSYM",
        identifier="500001" if exchange == "BSE" else "TESTSYM",
        name="Test Company",
        index="equities",
    )


@pytest.fixture(params=SOURCES, ids=SOURCE_IDS)
def source(request):
    return request.param


MINIMAL = {
    "id": "test_source",
    "exchange": "BSE",
    "document_name": "Test",
    "endpoint": {"path": "Something", "params": {}, "envelope": ["Table"]},
    "record": {"submitted_at": {"field": "when"}},
    "emits": [],
}


def entry(**overrides):
    merged = json.loads(json.dumps(MINIMAL))
    for key, value in overrides.items():
        if isinstance(value, dict) and isinstance(merged.get(key), dict):
            merged[key].update(value)
        else:
            merged[key] = value
    return merged


# --- the shipped manifest ------------------------------------------------


def test_every_shipped_entry_loads():
    assert len(SOURCES) == len(SOURCE_IDS)


def test_every_source_belongs_to_a_real_exchange(source):
    assert source.exchange in ("BSE", "NSE")


def test_every_request_placeholder_resolves(source):
    """A typo in a params template would otherwise surface as a request that
    silently omits the parameter and returns the wrong company's filings."""
    resolve_params(
        source.endpoint.params,
        RequestContext(listing=make_listing(source.exchange), start_date=START_DATE),
    )


def test_every_source_declares_where_the_records_live(source):
    """Envelope [] means the body is the record list; anything else has to be
    a key path."""
    assert all(isinstance(key, str) for key in source.endpoint.envelope)


def test_url_shape_matches_the_exchange(source):
    client = BSEClient if source.exchange == "BSE" else NSEClient
    url = build_url(_ClientStub(client), source.exchange, source.endpoint.path)

    assert url.endswith("/w") == (source.exchange == "BSE"), (
        "BSE's API suffixes every path with /w; NSE's does not"
    )


class _ClientStub:
    def __init__(self, client_cls):
        self.api_url = (
            "https://api.bseindia.com/BseIndiaAPI/api"
            if client_cls is BSEClient else "https://www.nseindia.com/api"
        )


# --- load-time validation -------------------------------------------------


@pytest.mark.parametrize("broken,expected", [
    (entry(exchange="LSE"), "exchange must be one of"),
    (entry(endpoint={"path": ""}), "endpoint needs a path"),
    (entry(record={"submitted_at": None}), "record needs submitted_at"),
    (entry(record={"period": [{"rule": "no_such_rule", "key": "x"}]}), "unknown period rule"),
    (entry(record={"period": [{"rule": "date_field", "field": "x"}]}), "has no key"),
    (entry(record={"filters": [{"type": "no_such_filter"}]}), "unknown filter type"),
    (entry(record={"flags": [{"type": "no_such_flag", "key": "x"}]}), "unknown flag type"),
    (entry(record={"hook": "no_such_hook"}), "unknown hook"),
    (entry(endpoint={"pagination": {"strategy": "guess", "param": "p", "page_size": 10}}),
     "unknown pagination strategy"),
    (entry(endpoint={"pagination": {"strategy": "bse_rowcount", "param": "p"}}),
     "pagination needs both"),
    (entry(enrichments=[{"type": "telepathy", "key": "x", "tag": "y", "url_field": "z"}]),
     "unknown enrichment type"),
    (entry(enrichments=[{"type": "xbrl_probe", "key": "x", "tag": "y"}]),
     "needs a url_field"),
])
def test_a_malformed_manifest_is_rejected_at_load_time(broken, expected):
    """Every one of these would otherwise be a source that collects nothing,
    which the report reads as "this company filed nothing"."""
    with pytest.raises(ManifestError) as excinfo:
        build_manifest(broken)

    assert expected in str(excinfo.value)


def test_a_key_produced_but_not_declared_is_rejected():
    """Boot-time validation checks events.json against `emits`, so a key that
    exists but is not declared is a key nothing is allowed to depend on."""
    with pytest.raises(ManifestError) as excinfo:
        build_manifest(entry(
            record={"period": [{"rule": "fy_from_year", "key": "year", "field": "yr"}]},
            emits=[],
        ))

    assert "does not declare" in str(excinfo.value)


def test_a_key_declared_but_never_produced_is_rejected():
    """The other direction: events.json would depend on evidence that can
    never arrive."""
    with pytest.raises(ManifestError) as excinfo:
        build_manifest(entry(emits=["a_key_nothing_writes"]))

    assert "nothing produces them" in str(excinfo.value)


def test_a_hooked_source_may_declare_more_than_the_spec_shows():
    """A hook writes keys the declarative spec cannot see - that is what it is
    for - so it is exempt from the second direction only."""
    manifest = build_manifest(entry(
        record={"hook": "bse_financial_statements"},
        emits=["quarter", "half_year", "year", "consolidated"],
    ))

    assert "quarter" in manifest.emits


def test_an_entry_without_an_endpoint_is_rejected(tmp_path):
    path = tmp_path / "sources.json"
    path.write_text(json.dumps([{"id": "legacy_leftover", "document_name": "x"}]))

    with pytest.raises(ManifestError) as excinfo:
        load_source_list(str(path))

    assert "no endpoint" in str(excinfo.value)


# --- the request engine ---------------------------------------------------


def test_placeholders_resolve_from_the_listing():
    params = resolve_params(
        {"symbol": "{identifier}", "issuer": "{name}", "index": "{index}"},
        RequestContext(listing=make_listing("NSE"), start_date=START_DATE),
    )

    assert params == {"symbol": "TESTSYM", "issuer": "Test Company", "index": "equities"}


def test_date_placeholders_take_a_format():
    params = resolve_params(
        {"from": "{start_date:%Y%m%d}", "to": "{end_date:%d-%m-%Y}"},
        RequestContext(listing=make_listing("BSE"), start_date=START_DATE, end_date=END_DATE),
    )

    assert params == {"from": "20200401", "to": "30-06-2020"}


def test_literals_pass_through_untouched():
    params = resolve_params(
        {"strSearch": "A", "pageno": 1, "reqXbrl": "false"},
        RequestContext(listing=make_listing("BSE"), start_date=START_DATE),
    )

    assert params == {"strSearch": "A", "pageno": 1, "reqXbrl": "false"}


def test_a_placeholder_resolving_to_none_drops_the_param():
    """Which is what the old args_builders effectively did for sources with no
    category, and what requests does with a None value anyway."""
    params = resolve_params(
        {"strCat": "{category}", "strScrip": "{identifier}"},
        RequestContext(listing=make_listing("BSE"), category=None, start_date=START_DATE),
    )

    assert params == {"strScrip": "500001"}


def test_an_unknown_placeholder_is_an_error():
    with pytest.raises(KeyError):
        resolve_params(
            {"x": "{no_such_thing}"},
            RequestContext(listing=make_listing("BSE"), start_date=START_DATE),
        )


def test_a_date_format_on_a_non_date_is_an_error():
    with pytest.raises(SourceUnavailable):
        resolve_params(
            {"x": "{identifier:%Y%m%d}"},
            RequestContext(listing=make_listing("BSE"), start_date=START_DATE),
        )


@pytest.mark.parametrize("body,envelope,expected", [
    ({"Table": [{"a": 1}]}, ("Table",), [{"a": 1}]),
    ({"Table2": [{"a": 1}]}, ("Table2",), [{"a": 1}]),
    ({"data": [{"a": 1}]}, ("data",), [{"a": 1}]),
    ([{"a": 1}], (), [{"a": 1}]),
    ({}, ("Table",), []),
    ({"Table": None}, ("Table",), []),
    ({"Table": "not a list"}, ("Table",), []),
])
def test_envelope_walking(body, envelope, expected):
    assert walk(body, envelope) == expected


# --- pagination -----------------------------------------------------------


class PagingClient:
    """Serves a fixed number of records `page_size` at a time, in whichever
    shape the exchange uses."""

    api_url = "https://example.test/api"
    base_url = "https://example.test"

    def __init__(self, total, page_size, strategy):
        self.total = total
        self.page_size = page_size
        self.strategy = strategy
        self.pages_requested = []

    def fetch(self, url, params=None):
        page = int(params.get("pageno" if self.strategy == "bse_rowcount" else "page", 1))
        self.pages_requested.append(page)
        start = (page - 1) * self.page_size
        records = [{"n": n} for n in range(start, min(start + self.page_size, self.total))]
        if self.strategy == "bse_rowcount":
            body = {"Table": records, "Table1": [{"ROWCNT": str(self.total)}]}
        else:
            body = {"data": records, "totalCount": self.total}
        return _JsonResponse(body)


class _JsonResponse:
    status_code = 200

    def __init__(self, body):
        self._body = body

    def json(self):
        return self._body


@pytest.mark.parametrize("strategy,source_id", [
    ("bse_rowcount", "bse_agm"),
    ("nse_total_count", "nse_corporate_governance"),
])
def test_pagination_walks_every_page(strategy, source_id):
    source = next(s for s in SOURCES if s.id == source_id)
    assert source.endpoint.pagination.strategy == strategy

    page_size = source.endpoint.pagination.page_size
    client = PagingClient(total=page_size * 2 + 1, page_size=page_size, strategy=strategy)

    records = fetch_records(
        client, source,
        RequestContext(listing=make_listing(source.exchange), start_date=START_DATE),
    )

    assert len(records) == page_size * 2 + 1
    assert client.pages_requested == [1, 2, 3]


@pytest.mark.parametrize("strategy,source_id", [
    ("bse_rowcount", "bse_agm"),
    ("nse_total_count", "nse_corporate_governance"),
])
def test_a_single_page_makes_a_single_request(strategy, source_id):
    source = next(s for s in SOURCES if s.id == source_id)
    page_size = source.endpoint.pagination.page_size
    client = PagingClient(total=1, page_size=page_size, strategy=strategy)

    fetch_records(
        client, source,
        RequestContext(listing=make_listing(source.exchange), start_date=START_DATE),
    )

    assert client.pages_requested == [1]
