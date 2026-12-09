"""
One parser test per source, against a recorded payload.

`src/tests/fixtures/<source_id>.json` holds what the exchange actually returns.
Every source's parser is run against its own fixture here, so a parser that
cannot turn its feed into filings fails offline in CI instead of quietly
producing nothing and being read as "this company filed nothing".

The `--live` test at the bottom re-fetches from the real exchanges and diffs
today's record key sets against the recorded ones, which is what catches a
silent field rename. Run it by hand before a release (`uv run pytest --live`).

Fixtures marked `"provenance": "synthetic"` were seeded from payload shapes
modelled on real responses and have not been recorded from the live API yet.
Re-record with `uv run python src/tools/record_fixtures.py`.
"""
import json
import os
from dataclasses import asdict

import pytest

from app.exchange.config_validation import source_emits
from app.exchange.paths import resource_path
from app.exchange.models.domain import RawFiling
from app.exchange.sources import SourceManifest, load_source_list, map_records
from app.exchange.sources.enrich import apply_xbrl_probes
from app.exchange.tools.record_fixtures import as_records, fetch_raw, load_fixture, resolve_listing
from app.exchange.util import ensure_indian

from datetime import datetime

OLD_START_DATE = ensure_indian(datetime(2000, 1, 1))

SOURCES = load_source_list(resource_path("sources.json"))
SOURCE_IDS = [source.id for source in SOURCES]


class AnsweringXbrlApi:
    """Answers every probe, so the test sees the full key set a source can
    produce rather than only the ones the record itself carries."""

    base_url = "https://example.test"

    def xbrlFile(self, url):
        return (
            "<xbrl>in-bse-shp:WhetherTheListedEntityHasAnySignificantBeneficialOwner"
            " in-capmkt:NoOfInvestorComplaints"
            " in-capmkt:TypeOfCashFlowStatement</xbrl>"
        )


def parse_fixture(source: SourceManifest, records: list[dict]) -> list[RawFiling]:
    return map_records(
        records, source,
        base_url=AnsweringXbrlApi.base_url,
        start_date=OLD_START_DATE,
    )


@pytest.fixture(params=SOURCES, ids=SOURCE_IDS)
def source(request) -> SourceManifest:
    return request.param


# --- every source has a fixture, and its parser can read it --------------


def test_every_source_has_a_fixture(source):
    assert load_fixture(source.id) is not None, (
        f"{source.id}: no src/tests/fixtures/{source.id}.json - record one with "
        f"`uv run python src/tools/record_fixtures.py --source {source.id}`"
    )


def test_fixture_matches_the_source_it_is_named_for(source):
    fixture = load_fixture(source.id)

    assert fixture["source_id"] == source.id
    assert fixture["exchange"] == source.exchange
    if "endpoint_path" in fixture:
        assert fixture["endpoint_path"] == source.endpoint.path, (
            f"{source.id}: fixture was recorded from "
            f"'{fixture['endpoint_path']}' but the manifest now calls "
            f"'{source.endpoint.path}'"
        )


def test_parser_produces_filings_from_the_recorded_payload(source):
    fixture = load_fixture(source.id)

    filings = parse_fixture(source, fixture["records"])

    assert filings, (
        f"{source.id}: mapping produced nothing from a payload the exchange "
        f"really returned"
    )
    assert all(isinstance(f, RawFiling) for f in filings)


def test_parsed_filings_serialise(source):
    """metadata and raw_payload land in JSON columns."""
    for filing in parse_fixture(source, load_fixture(source.id)["records"]):
        json.dumps(filing.metadata)
        json.dumps(filing.raw_payload)


def test_parser_emits_only_keys_the_source_declares(source):
    """The inverse of the boot-time check: validation proves everything
    events.json asks for is reachable, this proves nothing arrives that the
    declared emits never mentioned."""
    filings = parse_fixture(source, load_fixture(source.id)["records"])
    apply_xbrl_probes(filings, AnsweringXbrlApi())

    declared = source_emits(source)
    produced = {key for filing in filings for key in filing.metadata}

    assert produced <= declared, (
        f"{source.id}: parser produced {sorted(produced - declared)}, which is "
        f"not in its emits {sorted(declared)} - nothing downstream can depend "
        f"on a key that boot-time validation does not know about"
    )


def test_declared_xbrl_probes_land_in_metadata(source):
    filings = parse_fixture(source, load_fixture(source.id)["records"])
    expected = {key for filing in filings for key in filing.xbrl_probes}
    if not expected:
        pytest.skip(f"{source.id} declares no XBRL probes")

    apply_xbrl_probes(filings, AnsweringXbrlApi())

    produced = {key for filing in filings for key in filing.metadata}
    assert expected <= produced


# --- golden output --------------------------------------------------------


GOLDEN_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "expected")


def golden_path(source_id: str) -> str:
    return os.path.join(GOLDEN_DIR, f"{source_id}.json")


def current_output(source: SourceManifest) -> list[dict]:
    filings = parse_fixture(source, load_fixture(source.id)["records"])
    apply_xbrl_probes(filings, AnsweringXbrlApi())
    return [
        {**asdict(filing),
         "filing_submission_datetime": filing.filing_submission_datetime.isoformat(),
         "filing_dissemination_datetime": filing.filing_dissemination_datetime.isoformat()}
        for filing in filings
    ]


def test_parser_output_matches_golden(source, request):
    """Byte-for-byte, what this source turns its fixture into.

    These files were written from the hand-written parsers before the manifest
    replaced them, so they are what carries the "the migration changed
    nothing" guarantee now that the legacy path is gone. Regenerate with
    `uv run pytest --update-golden` only when you intend to change what a
    source produces.
    """
    output = current_output(source)

    if request.config.getoption("--update-golden"):
        os.makedirs(GOLDEN_DIR, exist_ok=True)
        with open(golden_path(source.id), "w") as file:
            json.dump(output, file, indent=2, sort_keys=True)
            file.write("\n")
        pytest.skip(f"{source.id}: golden output rewritten")

    assert os.path.exists(golden_path(source.id)), (
        f"{source.id}: no golden output - create it with `uv run pytest --update-golden`"
    )
    with open(golden_path(source.id)) as file:
        expected = json.load(file)

    assert output == expected, (
        f"{source.id}: parser output changed. If that was intentional, review "
        f"the diff and re-record with `uv run pytest --update-golden`"
    )


# --- opt-in: does the live feed still look like the fixture? -------------


@pytest.fixture(scope="session")
def live_clients():
    from app.exchange.api_requests import BSEClient, NSEClient

    return {"BSE": BSEClient(), "NSE": NSEClient()}


@pytest.fixture(scope="session")
def live_listings(live_clients):
    return {
        exchange: resolve_listing(client, exchange, "TITAN")
        for exchange, client in live_clients.items()
    }


@pytest.mark.live
def test_live_payload_still_has_the_recorded_keys(source, live_clients, live_listings):
    """A key that has disappeared from the live feed is exactly the drift that
    used to be invisible: every record gets skipped and the company looks like
    it filed nothing."""
    fixture = load_fixture(source.id)
    if fixture["provenance"] != "recorded":
        pytest.skip(f"{source.id}: fixture is synthetic, nothing to diff against")
    if not fixture["records"]:
        pytest.skip(f"{source.id}: fixture has no records")

    live = as_records(fetch_raw(
        live_clients[source.exchange], source, live_listings[source.exchange], OLD_START_DATE
    ))
    if not live:
        pytest.skip(f"{source.id}: live feed returned nothing for this company")

    recorded_keys = set(fixture["records"][0])
    live_keys = set(live[0])

    assert not (recorded_keys - live_keys), (
        f"{source.id}: keys {sorted(recorded_keys - live_keys)} are gone from the "
        f"live feed. New keys (informational): {sorted(live_keys - recorded_keys)}"
    )


@pytest.mark.live
def test_live_payload_still_parses(source, live_clients, live_listings):
    live = as_records(fetch_raw(
        live_clients[source.exchange], source, live_listings[source.exchange], OLD_START_DATE
    ))
    if not live:
        pytest.skip(f"{source.id}: live feed returned nothing for this company")

    assert parse_fixture(source, live), (
        f"{source.id}: the live feed no longer parses into filings"
    )
