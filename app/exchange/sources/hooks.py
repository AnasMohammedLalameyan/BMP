"""
The escape hatch, for the handful of records the declarative mapping cannot
describe.

A hook runs *after* the generic mapper, on the RawFiling it produced, and
adjusts it. That keeps each hook to a few lines instead of re-implementing a
whole parser, and keeps the exception visibly an exception: two of
twenty-seven sources need one. If a third pattern shows up twice, it belongs
in mapping.py as a rule, not here.

Raising SchemaDriftError from a hook is correct and expected - a hook exists
precisely because it is parsing something structured out of a single field,
and that structure changing is drift.
"""
import calendar
from datetime import datetime

from app.exchange.collection import SchemaDriftError
from app.exchange.util import FALSE, TRUE, ensure_indian

#: "Consolidated-Dec-Qtr-2019" - consolidation, month, period type, year.
BSE_QUARTER_NAME_PARTS = 4
BSE_PERIOD_TYPES = {"Qtr": "quarter", "Hly": "half_year"}


def bse_financial_statements(record, filing, ctx):
    """`Quarter_Name` packs four things into one hyphenated string, and which
    metadata key the period lands under depends on one of them.

    Returns False to reject a record whose period cannot be read at all - a
    financial statement with no period is not evidence of anything.
    """
    quarter_name = record.get("Quarter_Name")
    if not quarter_name:
        return False
    parts = quarter_name.split("-")
    if len(parts) != BSE_QUARTER_NAME_PARTS:
        raise SchemaDriftError(
            parser=ctx.source_id, field="Quarter_Name", record_keys=record.keys()
        )
    consolidated_status, month_str, period_type, year = parts

    try:
        period = ensure_indian(datetime.strptime(f"{month_str} {year}", "%b %Y"))
    except ValueError:
        print(f"Error parsing period for record {record}")
        return False
    last_day = calendar.monthrange(period.year, period.month)[1]
    period = ensure_indian(period.replace(day=last_day, hour=23, minute=59, second=59))

    filing.metadata[BSE_PERIOD_TYPES.get(period_type, "year")] = period.isoformat()
    filing.metadata["consolidated"] = (
        TRUE if consolidated_status.strip().lower() == "consolidated" else FALSE
    )


def nse_financial_statements(record, filing, ctx) -> None:
    """The half-yearly filing is the same document as the Q2/Q4 one, so a
    period ending in March or September carries both keys."""
    quarter = filing.metadata.get("quarter")
    if not quarter:
        return
    if datetime.fromisoformat(quarter).month in (3, 9):
        filing.metadata["half_year"] = quarter


HOOKS = {
    "bse_financial_statements": bse_financial_statements,
    "nse_financial_statements": nse_financial_statements,
}
