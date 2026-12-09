"""One instant, one spelling - the feed-side counterpart to test_event_evidence.

`select_filings_for_obligation` matches a feed event to its filing by **exact
string equality** on `file_metadata`. So a datetime has to be spelled the same
way whichever end of the pipeline wrote it, or the two are simply different
quarters and the obligation reports a breach off a string mismatch.

Two writers disagreed. Period rules in `sources.mapping` render through
`ensure_indian(...).isoformat()` and carry `+05:30`; an AI answer was stored as
the model typed it, and the prompts ask for `'YYYY-03-31T23:59:59'` with no
offset. `bse_financial_results` takes its `quarter` from a prompt, so its Reg
33(2)(c) obligations matched nothing and read ABSENT while the limited review
report sat in the filing's metadata with `limited_review_report: TRUE`.

`_downgrade_if_unverified` cannot catch this: it rescues an obligation whose
*source* failed to collect, and this source collected perfectly. The join
failed, so the app asserted a positive finding of breach.

The second half is the part easy to get wrong in the fix. `meeting_date` and
`agm_egm_date` are plain dates *on purpose* - `nse_postal_ballot` renders with
`output: "%Y-%m-%d"` and the prompts ask for `'YYYY-MM-DD'` to match - so
promoting them would break the pairing this exists to fix. `isoformat()` always
emits the `T` and `strftime("%Y-%m-%d")` never does, which separates them.
"""
from datetime import datetime

import pytest

from app.exchange.extract import normalise_ai_datetime
from app.exchange.sources.mapping import PERIOD_RULES
from app.exchange.util import ensure_indian


class _Ctx:
    source_id = "test"
    resolved: dict = {}


# --- the bug ---------------------------------------------------------------


def test_ai_quarter_matches_the_spelling_a_period_rule_produces():
    """The exact join that reported Titan's limited review report as ABSENT.

    `bse_financial_results` gets `quarter` from a prompt; `bse_shareholding_pattern`
    gets the same quarter from `month_year_last_day`. They are joined against one
    quarter event, so they have to agree.
    """
    from_ai = normalise_ai_datetime("2025-12-31T23:59:59")
    from_rule = PERIOD_RULES["month_year_last_day"](
        {"qtr": "December 2025"},
        {"rule": "month_year_last_day", "key": "quarter", "field": "qtr", "format": "%B %Y"},
        _Ctx(),
    )
    assert from_ai == from_rule == "2025-12-31T23:59:59+05:30"


def test_ai_financial_year_end_matches_fy_period_rules():
    """`year` is asked for as 'YYYY-03-31T23:59:59' by bse_agm and
    bse_secretarial_audit_report, and derived by rule for bse_ascr."""
    from_ai = normalise_ai_datetime("2026-03-31T23:59:59")
    from_rule = PERIOD_RULES["fy_from_year_range"](
        {"yr": "2025-2026"},
        {"rule": "fy_from_year_range", "key": "year", "field": "yr", "part": 1},
        _Ctx(),
    )
    assert from_ai == from_rule == "2026-03-31T23:59:59+05:30"


def test_the_quarter_event_and_the_filing_now_agree():
    """A time-based event writes `ensure_indian(...).isoformat()` (extract.py).
    That string is compared to the filing's, so this is the whole join."""
    event_quarter = ensure_indian(datetime(2025, 12, 31, 23, 59, 59)).isoformat()
    assert normalise_ai_datetime("2025-12-31T23:59:59") == event_quarter


# --- what must not be touched ----------------------------------------------


@pytest.mark.parametrize(
    "value, why",
    [
        ("2026-02-10", "meeting_date - bse_board_meeting_outcome asks for YYYY-MM-DD"),
        ("2025-08-12", "agm_egm_date - paired with nse_postal_ballot's %Y-%m-%d rule"),
        ("20251231", "basic-format date: fromisoformat takes it, but there is no T"),
        ("TRUE", "limited_review_report, audit_report, is_notice, ..."),
        ("10000", "10_annual_consolidated_turnover"),
        ("1200.5", "a turnover that did not hit the cap"),
        ("None", "the prompts' own sentinel for 'not in this document'"),
    ],
)
def test_non_datetime_values_pass_through_untouched(value, why):
    assert normalise_ai_datetime(value) == value, why


def test_a_plain_date_is_not_promoted_to_a_datetime():
    """The trap in the fix: this parses, and rewriting it would break the
    plain-date joins that are deliberately spelled `%Y-%m-%d` at both ends."""
    assert datetime.fromisoformat("2026-02-10")  # it really does parse
    assert normalise_ai_datetime("2026-02-10") == "2026-02-10"


# --- shape -----------------------------------------------------------------


def test_an_offset_that_is_already_there_survives_unchanged():
    assert normalise_ai_datetime("2025-08-12T14:30:00+05:30") == "2025-08-12T14:30:00+05:30"


def test_a_non_ist_offset_is_converted_rather_than_relabelled():
    """09:00 UTC is 14:30 IST. The instant is kept; only the spelling changes."""
    assert normalise_ai_datetime("2025-08-12T09:00:00+00:00") == "2025-08-12T14:30:00+05:30"


def test_normalisation_is_idempotent():
    once = normalise_ai_datetime("2025-12-31T23:59:59")
    assert normalise_ai_datetime(once) == once


def test_a_model_answer_that_is_not_a_datetime_at_all_is_left_alone():
    """The AI is asked for a shape, not guaranteed to return one. An
    unparseable answer is stored verbatim, exactly as before - it must not
    raise and take the whole extraction run down with it."""
    assert normalise_ai_datetime("T") == "T"
    assert normalise_ai_datetime("NotADate") == "NotADate"
    assert normalise_ai_datetime("2025-13-45T99:99:99") == "2025-13-45T99:99:99"


@pytest.mark.parametrize("value", [None, 5, True, 12.5, {"a": 1}, ["x"]])
def test_non_strings_pass_through(value):
    assert normalise_ai_datetime(value) is value
