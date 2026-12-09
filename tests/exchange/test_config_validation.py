"""
Phase 1: the boot-time cross-check between sources.json and events.json.

The point of these tests is that the checks run offline in CI, not only when
someone happens to start the app. The most important one is
test_reintroducing_the_nse_financial_results_gap_is_rejected: that is the exact
mistake that had every NSE company reported as violating the financial-results
obligations, and it must never be able to land silently again.
"""
import json

import pytest

from app.exchange.config_validation import (
    ConfigError,
    collect_mr3_problems,
    collect_problems,
    load_mr3,
    required_keys,
    source_emits,
    validate_config,
)
from app.exchange.paths import resource_path
from app.exchange.models.models import Evidence, EventDefinition
from app.exchange.sources import load_source_list

EVENTS_PATH = resource_path("events.json")
SOURCES_PATH = resource_path("sources.json")


@pytest.fixture(scope="module")
def sources():
    return load_source_list(SOURCES_PATH)


@pytest.fixture(scope="module")
def event_definitions():
    return EventDefinition.load_events_from_file(EVENTS_PATH)


@pytest.fixture(scope="module")
def raw_events():
    with open(EVENTS_PATH) as file:
        return json.load(file)


def load_events(tmp_path, data) -> dict[str, EventDefinition]:
    path = tmp_path / "events.json"
    path.write_text(json.dumps(data))
    return EventDefinition.load_events_from_file(str(path))


def find_event(data, event_id):
    """A deep-copied event by id, to mutate. Several events deliberately carry
    a blank source_id (the NOT_IMPLEMENTED marker) and validation skips those,
    so tests that want a rejection must break an event that is really wired."""
    for event in data:
        if event["id"] == event_id:
            return event
    raise AssertionError(f"events.json no longer has an event '{event_id}'")


# --- the shipped config must be coherent ---------------------------------


def test_shipped_config_validates(sources, event_definitions):
    validate_config(sources, event_definitions)


def test_every_source_declares_what_it_emits(sources):
    """A source that emits nothing at all can still be legitimate - the plain
    announcement feeds carry their evidence in the filing timestamps - but the
    declaration itself must exist."""
    for source in sources:
        assert source_emits(source) is not None


# --- a broken source_id must be rejected ---------------------------------


def test_unknown_source_id_is_rejected(tmp_path, sources, raw_events):
    data = json.loads(json.dumps(raw_events))
    find_event(data, "agm")["evidence"]["BSE"]["source_id"] = "bse_does_not_exist"

    with pytest.raises(ConfigError) as excinfo:
        validate_config(sources, load_events(tmp_path, data))

    assert "bse_does_not_exist" in str(excinfo.value)
    assert "not in sources.json" in str(excinfo.value)


def test_reintroducing_the_nse_financial_results_gap_is_rejected(
    tmp_path, sources, raw_events
):
    """The original bug, verbatim: events.json names an NSE source that exists
    nowhere. Blank means NOT_IMPLEMENTED and is fine; a made-up non-blank id
    means every NSE company gets reported as a violator."""
    data = json.loads(json.dumps(raw_events))
    patched = 0
    for event in data:
        for obligation in event.get("obligations", []):
            if obligation["id"] in (
                "submit_financial_results_board_meeting",
                "financial_results_posted_board_meeting",
            ):
                obligation["evidence"]["NSE"]["source_id"] = "nse_financial_results"
                patched += 1
    assert patched == 2, "the two obligations this test is about must still exist"

    with pytest.raises(ConfigError) as excinfo:
        validate_config(sources, load_events(tmp_path, data))

    assert "nse_financial_results" in str(excinfo.value)


def test_blank_source_id_is_accepted(tmp_path, sources, raw_events):
    """Blank is the deliberate 'nothing implements this yet' marker, which
    assign_obligations surfaces as NOT_IMPLEMENTED. It must not be an error."""
    data = json.loads(json.dumps(raw_events))
    evidence = find_event(data, "agm")["evidence"]["BSE"]
    evidence["source_id"] = ""

    validate_config(sources, load_events(tmp_path, data))


def test_source_on_wrong_exchange_is_rejected(tmp_path, sources, raw_events):
    """extract_events matches filings by the *listing's* exchange, so a BSE
    source referenced under NSE can never match anything."""
    data = json.loads(json.dumps(raw_events))
    evidence = find_event(data, "agm")["evidence"]
    evidence["NSE"]["source_id"] = evidence["BSE"]["source_id"]

    with pytest.raises(ConfigError) as excinfo:
        validate_config(sources, load_events(tmp_path, data))

    assert "no NSE filing can ever match it" in str(excinfo.value)


# --- an unreachable result_key must be rejected --------------------------


def test_unreachable_result_key_is_rejected(tmp_path, sources, raw_events):
    data = json.loads(json.dumps(raw_events))
    find_event(data, "agm")["evidence"]["BSE"]["result_key"].append("key_no_source_produces")

    with pytest.raises(ConfigError) as excinfo:
        validate_config(sources, load_events(tmp_path, data))

    assert "key_no_source_produces" in str(excinfo.value)


def test_unreachable_evidence_key_is_rejected(tmp_path, sources, raw_events):
    """Evidence.key is read off file_metadata too unless it names a filing
    timestamp column, so it has to be reachable as well."""
    data = json.loads(json.dumps(raw_events))
    find_event(data, "agm")["evidence"]["BSE"]["key"] = "key_no_source_produces"

    with pytest.raises(ConfigError) as excinfo:
        validate_config(sources, load_events(tmp_path, data))

    assert "key_no_source_produces" in str(excinfo.value)


def test_filing_timestamp_keys_are_not_required_to_be_emitted():
    for key in ("filing_submission_datetime", "filing_dissemination_datetime"):
        assert required_keys(Evidence(source_id="x", result_key=[], key=key)) == set()


def test_true_keys_are_not_required_to_be_emitted():
    """extract_events writes true_keys onto the event; it never reads them off
    the filing, so a source is not obliged to produce them."""
    evidence = Evidence(
        source_id="x",
        result_key=[],
        key="filing_submission_datetime",
        true_keys=["synthesised_by_the_extractor"],
    )
    assert required_keys(evidence) == set()


# --- a mis-wired source must be rejected ---------------------------------


def test_duplicate_source_ids_are_rejected(sources, event_definitions):
    problems = collect_problems(list(sources) + [sources[0]], event_definitions)

    assert any("duplicate source id" in problem for problem in problems)


def test_unknown_exchange_is_rejected(sources, event_definitions):
    from dataclasses import replace

    broken = replace(sources[0], exchange="LSE")

    problems = collect_problems([broken] + list(sources[1:]), event_definitions)

    assert any("unknown exchange" in problem for problem in problems)


def test_a_source_that_promises_ai_results_but_emits_nothing_is_rejected(
    sources, event_definitions
):
    from dataclasses import replace

    with_ai = next(s for s in sources if s.ai)
    broken = replace(with_ai, emits=frozenset())

    problems = collect_problems(
        [broken] + [s for s in sources if s.id != with_ai.id], event_definitions
    )

    assert any("emits nothing" in problem for problem in problems)


# --- mr3.json ---------------------------------------------------------------
#
# The three mistakes below have to be a refusal to start rather than a quietly
# broken working paper. A duplicate point id makes two rows of the 28-point
# grid share one row of ticks; a role list in the wrong order has the
# sequential gate enforcing the wrong sequence, letting a Partner sign first.


@pytest.fixture(scope="module")
def mr3():
    return load_mr3(resource_path("mr3.json"))


def test_the_shipped_mr3_config_is_usable(mr3):
    assert collect_mr3_problems(mr3) == []
    assert len(mr3["verification_points"]) == 28


def test_a_duplicate_verification_point_id_is_rejected(mr3):
    broken = dict(mr3)
    broken["verification_points"] = mr3["verification_points"] + [
        {"id": "m14", "text": "A second row keyed the same way."}
    ]

    problems = collect_mr3_problems(broken)

    assert any("duplicate verification point id" in problem for problem in problems)


def test_a_verification_point_with_no_id_is_rejected(mr3):
    broken = dict(mr3)
    broken["verification_points"] = [{"text": "Nothing to key its ticks under."}]

    assert collect_mr3_problems(broken)


def test_roles_out_of_sequence_are_rejected(mr3):
    broken = dict(mr3)
    broken["roles"] = list(reversed(mr3["roles"]))

    problems = collect_mr3_problems(broken)

    assert any("sign-off sequence" in problem for problem in problems)


def test_validate_config_raises_on_a_broken_mr3(sources, event_definitions, mr3):
    broken = dict(mr3)
    broken["roles"] = []

    with pytest.raises(ConfigError) as refused:
        validate_config(sources, event_definitions, None, broken)

    assert "mr3.json" in str(refused.value)
