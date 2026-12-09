"""
The generic record mapper: one raw record -> one RawFiling, or nothing.

Every field the mapping names is read through `require_field`, so a field the
exchange renames raises SchemaDriftError instead of silently skipping every
record. That uniformity is most of the point of the manifest: with the
hand-written parsers, whether a given field was guarded at all depended on who
wrote it.

Mapping is pure. Document probes are declared here and performed later, by
sources.enrich, through the rate limiter.
"""
from __future__ import annotations

import calendar
from datetime import datetime

from app.exchange.collection import SchemaDriftError
from app.exchange.models.domain import RawFiling
from app.exchange.util import FALSE, TRUE, ensure_indian

#: Sentinel for "this record is blank, skip it" - distinct from a field that
#: has vanished, which raises.
SKIP = object()


def require_field(record: dict, field: str, *, source_id: str):
    if field not in record:
        raise SchemaDriftError(parser=source_id, field=field, record_keys=record.keys())
    return record[field]


# --- datetimes ------------------------------------------------------------


def parse_datetime(value, spec: dict):
    """`{"field": ..., "format": ...}` where format is a strptime pattern - or
    a list of them, tried in order - or absent for ISO-8601.

    A list is for the drift `require_field` cannot see: the field is still
    there, but the exchange renders it differently. That failure is silent -
    the record is skipped, and enough skipped records read as "filed nothing".
    """
    if not value:
        return None
    formats = spec.get("format")
    if not formats:
        try:
            return ensure_indian(datetime.fromisoformat(value))
        except (ValueError, TypeError):
            return None
    if isinstance(formats, str):
        formats = (formats,)
    for fmt in formats:
        try:
            return ensure_indian(datetime.strptime(value, fmt))
        except (ValueError, TypeError):
            continue
    return None


# --- period rules ---------------------------------------------------------


def _end_of_month(dt: datetime) -> datetime:
    last_day = calendar.monthrange(dt.year, dt.month)[1]
    return ensure_indian(dt.replace(day=last_day, hour=23, minute=59, second=59))


def _financial_year_end(year: int) -> datetime:
    return ensure_indian(datetime(year, 3, 31, 23, 59, 59))


def _rule_month_year_last_day(record, rule, ctx):
    """"December 2019" -> 2019-12-31T23:59:59."""
    raw = require_field(record, rule["field"], source_id=ctx.source_id)
    parsed = parse_datetime(raw, rule)
    return _end_of_month(parsed).isoformat() if parsed else None


def _rule_date_field(record, rule, ctx):
    """A date field, as a datetime. `end_of_day` (default true) is what turns
    a period-ending date into the instant the period closes; meeting dates
    want it off. `output` renders a plain date string instead."""
    raw = require_field(record, rule["field"], source_id=ctx.source_id)
    parsed = parse_datetime(raw, rule)
    if parsed is None:
        return None
    if rule.get("output"):
        return parsed.strftime(rule["output"])
    if rule.get("end_of_day", True):
        parsed = parsed.replace(hour=23, minute=59, second=59)
    return parsed.isoformat()


def _rule_fy_from_year(record, rule, ctx):
    """"2019" -> the 31 March that closes financial year 2019."""
    raw = require_field(record, rule["field"], source_id=ctx.source_id)
    if not raw:
        return None
    try:
        return _financial_year_end(int(raw)).isoformat()
    except (TypeError, ValueError):
        return None


def _rule_fy_from_year_range(record, rule, ctx):
    """"2019-2020" -> 2020-03-31T23:59:59."""
    raw = require_field(record, rule["field"], source_id=ctx.source_id)
    if not raw:
        return None
    parts = str(raw).split("-")
    index = rule.get("part", -1)
    try:
        return _financial_year_end(int(parts[index].strip())).isoformat()
    except (IndexError, TypeError, ValueError):
        return None


def _rule_fy_from_datetime(record, rule, ctx):
    """The close of the financial year a datetime falls in - April to March."""
    moment = ctx.resolved.get(rule.get("source", "submitted_at"))
    if moment is None:
        return None
    year = moment.year if moment.month <= 3 else moment.year + 1
    return _financial_year_end(year).isoformat()


def _rule_datetime(record, rule, ctx):
    """An already-parsed datetime, verbatim - e.g. a dividend's ex-date."""
    moment = ctx.resolved.get(rule.get("source", "submitted_at"))
    return moment.isoformat() if moment else None


def _rule_copy_field(record, rule, ctx):
    """Copy a raw string field into the filing metadata, verbatim.

    The date rules all coerce their field into a period-ending instant; this
    one preserves the value as text. It exists for the catch-all announcement
    feed, which has no deadline to compute but does need to carry the
    exchange's own classification of each filing (its category / subcategory /
    headline) and a stable id through to file_metadata - so the "other
    filings" view can group and de-duplicate without re-reading raw_payload,
    and two announcements sharing a submission instant stay distinct rows.
    """
    raw = require_field(record, rule["field"], source_id=ctx.source_id)
    if raw is None:
        return None
    text = str(raw).strip()
    return text or None


PERIOD_RULES = {
    "month_year_last_day": _rule_month_year_last_day,
    "date_field": _rule_date_field,
    "fy_from_year": _rule_fy_from_year,
    "fy_from_year_range": _rule_fy_from_year_range,
    "fy_from_datetime": _rule_fy_from_datetime,
    "datetime": _rule_datetime,
    "copy_field": _rule_copy_field,
}


# --- filters --------------------------------------------------------------


def _matches(value, expected, ignore_case: bool) -> tuple[str, str]:
    value = "" if value is None else str(value)
    expected = "" if expected is None else str(expected)
    if ignore_case:
        return value.lower(), expected.lower()
    return value, expected


def _filter_field_equals(record, spec, ctx) -> bool:
    value, expected = _matches(
        require_field(record, spec["field"], source_id=ctx.source_id),
        ctx.resolve_literal(spec["value"]),
        spec.get("ignore_case", False),
    )
    return value == expected


def _filter_field_contains(record, spec, ctx) -> bool:
    value, expected = _matches(
        require_field(record, spec["field"], source_id=ctx.source_id),
        ctx.resolve_literal(spec["value"]),
        spec.get("ignore_case", True),
    )
    return bool(value) and expected in value


def _filter_field_in(record, spec, ctx) -> bool:
    value = require_field(record, spec["field"], source_id=ctx.source_id)
    return value in spec["values"]


FILTER_TYPES = {
    "field_equals": _filter_field_equals,
    "field_contains": _filter_field_contains,
    "field_in": _filter_field_in,
}


# --- flags ----------------------------------------------------------------


def _flag_contains(record, spec, ctx) -> bool | None:
    raw = require_field(record, spec["field"], source_id=ctx.source_id)
    if not raw:
        return None
    value, expected = _matches(raw, spec["value"], spec.get("ignore_case", True))
    return expected in value


def _flag_equals(record, spec, ctx) -> bool | None:
    raw = require_field(record, spec["field"], source_id=ctx.source_id)
    value, expected = _matches(raw, spec["value"], spec.get("ignore_case", False))
    if spec.get("strip", False):
        value = value.strip()
    return value == expected


FLAG_TYPES = {
    "contains": _flag_contains,
    "equals": _flag_equals,
}


# --- the mapper -----------------------------------------------------------


class MappingContext:
    """Per-record scratch space: what has been resolved so far, plus the
    request-level values a manifest can refer to."""

    def __init__(self, source_id: str, document_name: str, base_url: str,
                 category=None, subcategory=None):
        self.source_id = source_id
        self.document_name = document_name
        self.base_url = base_url or ""
        self.category = category
        self.subcategory = subcategory
        self.resolved: dict[str, datetime] = {}

    def resolve_literal(self, value):
        """`"{category}"` in a manifest means the source's own category, which
        is how the NSE announcement feeds filter themselves."""
        if value == "{category}":
            return self.category
        if value == "{subcategory}":
            return self.subcategory
        return value

    def absolute(self, url: str | None) -> str | None:
        if not url:
            return None
        if url.startswith("http://") or url.startswith("https://"):
            return url
        return f"{self.base_url}{url}"


def map_record(record: dict, spec, ctx: MappingContext, enrichments=()) -> RawFiling | None:
    """One record -> one RawFiling, or None when the record should be skipped.

    Skipped means "this record is blank or does not belong to this source".
    A record whose shape we no longer understand raises instead.
    """
    ctx.resolved = {}

    for filter_spec in spec.filters:
        if not FILTER_TYPES[filter_spec["type"]](record, filter_spec, ctx):
            return None

    submitted = parse_datetime(
        require_field(record, spec.submitted_at["field"], source_id=ctx.source_id),
        spec.submitted_at,
    )
    if submitted is None:
        return None
    ctx.resolved["submitted_at"] = submitted

    disseminated = submitted
    if spec.disseminated_at != "same_as_submitted":
        disseminated = parse_datetime(
            require_field(record, spec.disseminated_at["field"], source_id=ctx.source_id),
            spec.disseminated_at,
        )
        if disseminated is None:
            return None
    ctx.resolved["disseminated_at"] = disseminated

    metadata = {}
    for rule in spec.period:
        value = PERIOD_RULES[rule["rule"]](record, rule, ctx)
        if value is None:
            if rule.get("optional", False):
                continue
            return None
        metadata[rule["key"]] = value

    for flag in spec.flags:
        matched = FLAG_TYPES[flag["type"]](record, flag, ctx)
        if matched is None:
            continue
        if matched:
            metadata[flag["key"]] = TRUE
        elif flag.get("else_key"):
            metadata[flag["else_key"]] = TRUE
        elif flag.get("emit_false", False):
            metadata[flag["key"]] = FALSE

    document_url = _document_url(record, spec, ctx)
    probe_url, probes = _probes(record, enrichments, ctx)

    filing = RawFiling(
        filing_submission_datetime=submitted,
        filing_dissemination_datetime=disseminated,
        headline=ctx.document_name,
        document_url=document_url,
        metadata=metadata,
        raw_payload=record,
        xbrl_probe_url=probe_url,
        xbrl_probes=probes,
    )
    return filing


def _usable_doc_value(value) -> bool:
    """Reject the placeholders a feed hands back for "no attachment".

    NSE returns `.../corporate/null` for the PDF slot of an XBRL-only filing;
    treating that as a document produces a dead link. Empty and whitespace are
    the same "nothing here".
    """
    if not value:
        return False
    text = str(value).strip()
    return bool(text) and not text.rstrip("/").lower().endswith("/null")


def _document_url(record: dict, spec, ctx: MappingContext) -> str | None:
    config = spec.document_url
    if not config:
        return None

    # `fields` is a preference list: the readable form first, a fallback after.
    # NSE publishes the same filing as a machine-only XBRL and, for some kinds,
    # a human-readable inline-XBRL (.html) or a PDF - map to the readable one
    # when it is there, fall back to the XBRL when it is not. `.get`, not
    # `require_field`: a missing preferred field is not drift, it is this
    # particular filing not carrying that form.
    fields = config.get("fields")
    if fields:
        value = None
        for field in fields:
            candidate = record.get(field)
            if _usable_doc_value(candidate):
                value = candidate
                break
        if value is None:
            return None
    else:
        value = require_field(record, config["field"], source_id=ctx.source_id)
    if not value:
        return None
    if config.get("strip_prefix"):
        # BSE hands back an absolute URL for annual reports while every other
        # document field is site-relative, and the app's link building assumes
        # site-relative.
        value = str(value).split(config["strip_prefix"])[-1]
    if config.get("prefix"):
        value = f"{config['prefix']}{value}"
    return value


def _probes(record: dict, enrichments, ctx: MappingContext) -> tuple[str | None, dict]:
    """Collect the XBRL probes this record can answer. All of a source's
    probes read the same document, so there is one URL and a tag per key."""
    probe_url = None
    probes = {}
    for enrichment in enrichments:
        if enrichment.get("type") != "xbrl_probe":
            continue
        url = require_field(record, enrichment["url_field"], source_id=ctx.source_id)
        if not url:
            continue
        probe_url = url if enrichment.get("absolute", False) else ctx.absolute(url)
        probes[enrichment["key"]] = enrichment["tag"]
    return probe_url, probes
