"""
Boot-time cross-validation of sources.json, events.json and checklist.json.

These files are coupled only by matching strings, and a typo between them fails
silently in a way that matters for a compliance tool: an `events.json`
`source_id` that exists nowhere makes `select_filings_for_obligation` return
zero rows, and because the id is non-empty `assign_obligations` skips its
NOT_IMPLEMENTED branch - reporting every company as *violating* the obligation.

validate_config() turns that into a refusal to start. It is called from
create_app() and is pure/offline, so the same check runs in CI.

The manifest validates its own internals at load time (unknown rules, filters,
hooks, emits that nothing produces). What is left for here is what no single
file can check alone: that the three agree. checklist.json joins them from the
other end - its machine-checkable rows name an `obligation_type` or a raw
`source_id`, and a misspelled one would just make a covered row go blank.

A blank `source_id` is not an error - it is the marker for "no source
implements this yet", surfaced as NOT_IMPLEMENTED rather than as a violation.
"""
import json

from app.exchange.exchanges import EXCHANGES
from app.exchange.models.models import EventDefinition, Evidence
from app.exchange.sources.manifest import SourceManifest
from app.exchange.util import PER_EVENT, PERIODICITIES

#: An occurrence key is `ev_<code>_<YYYYMMDDTHHMM>`, and it is both a primary
#: key column and a directory name under which evidence is filed. A code with
#: anything else in it would either be mangled by secure_filename or make the
#: key ambiguous to split.
EVENT_CODE_ALPHABET = frozenset("abcdefghijklmnopqrstuvwxyz0123456789")
MAX_EVENT_CODE_LENGTH = 8

COVERAGE_LEVELS = ("yes", "partial", "no")

# Evidence.key names one of these when the obligation is about *when* a filing
# arrived rather than about a value inside it, so they are columns on Filing
# rather than keys a source has to emit.
FILING_DATETIME_KEYS = frozenset({
    "filing_submission_datetime",
    "filing_dissemination_datetime",
})


class ConfigError(Exception):
    """Raised at boot when sources.json and events.json don't line up."""


def source_emits(source: SourceManifest) -> frozenset[str]:
    """The metadata keys `source` can produce, as it declares them."""
    return source.emits


def required_keys(evidence: Evidence) -> set[str]:
    """The metadata keys a filing must carry to satisfy this evidence.

    `true_keys` are excluded on purpose: extract_events *writes* those onto the
    event itself, it never reads them off the filing.
    """
    keys = set(evidence.result_key or ())
    if evidence.key and evidence.key not in FILING_DATETIME_KEYS:
        keys.add(evidence.key)
    return {key for key in keys if key}


def iter_evidence(event_definitions: dict[str, EventDefinition]):
    """Yield (location, exchange, evidence) for every evidence block in
    events.json, where `location` is a human-readable path for error messages."""
    for event_def in event_definitions.values():
        for exchange, evidence in (event_def.evidence or {}).items():
            yield f"event '{event_def.type}'", exchange, evidence
        for obligation_def in (event_def.obligations or {}).values():
            for exchange, evidence in (obligation_def.evidence or {}).items():
                yield (
                    f"obligation '{event_def.type}/{obligation_def.type}'",
                    exchange,
                    evidence,
                )


def collect_problems(
    sources: list[SourceManifest], event_definitions: dict[str, EventDefinition]
) -> list[str]:
    """Every wiring problem found, as human-readable strings. Empty means the
    config is coherent."""
    problems: list[str] = []
    sources_by_id = {source.id: source for source in sources}

    duplicates = sorted({s.id for s in sources if sum(o.id == s.id for o in sources) > 1})
    for source_id in duplicates:
        problems.append(f"sources.json: duplicate source id '{source_id}'")

    for source in sources:
        if source.exchange not in EXCHANGES:
            problems.append(
                f"source '{source.id}': unknown exchange '{source.exchange}' "
                f"(expected one of {EXCHANGES})"
            )
        if not source.emits and not source.record.period and not source.record.flags:
            # Legitimate for the plain announcement feeds, whose evidence is
            # the filing timestamp - flagged only when they also declare AI
            # prompts that were supposed to produce something.
            if source.ai:
                problems.append(
                    f"source '{source.id}': declares AI prompts but emits nothing"
                )

    problems.extend(collect_event_code_problems(event_definitions))

    for location, exchange, evidence in iter_evidence(event_definitions):
        source_id = evidence.source_id
        if not source_id:
            # Deliberately unimplemented; surfaces as NOT_IMPLEMENTED.
            continue

        source = sources_by_id.get(source_id)
        if source is None:
            problems.append(
                f"{location} ({exchange}): source_id '{source_id}' is not in "
                f"sources.json - obligations against it would report NOT_FILED "
                f"forever instead of NOT_IMPLEMENTED"
            )
            continue

        if source.exchange != exchange:
            problems.append(
                f"{location} ({exchange}): source_id '{source_id}' is a "
                f"{source.exchange} source, so no {exchange} filing can ever match it"
            )

        missing = sorted(required_keys(evidence) - source_emits(source))
        if missing:
            problems.append(
                f"{location} ({exchange}): source '{source_id}' cannot produce "
                f"{missing} - demanded by result_key/key but not in its emits "
                f"{sorted(source_emits(source))}"
            )

    return problems


def collect_event_code_problems(
    event_definitions: dict[str, EventDefinition]
) -> list[str]:
    """Every problem with the short codes an occurrence key is built from.

    The code is half of `ev_bmfr_20250812T1430`, which is a primary key on the
    auditor's saved answers and a directory name under which their uploaded
    evidence sits. A missing one would build `ev__2025...`; a duplicate would
    file two different kinds of occurrence under one key and let a board
    meeting's answer show up against an AGM. Neither raises anywhere later, so
    both are caught here, the way a bad `source_id` is.
    """
    problems: list[str] = []
    by_code: dict[str, list[str]] = {}

    for event_def in event_definitions.values():
        code = event_def.code
        if not code:
            problems.append(
                f"event '{event_def.type}': no 'code' - it is half of the key "
                f"an occurrence's saved answers are filed under, so there is "
                f"nothing to build one from"
            )
            continue
        if not set(code) <= EVENT_CODE_ALPHABET:
            problems.append(
                f"event '{event_def.type}': code '{code}' must be lowercase "
                f"letters and digits only - it becomes part of a primary key "
                f"and of a directory name"
            )
        if len(code) > MAX_EVENT_CODE_LENGTH:
            problems.append(
                f"event '{event_def.type}': code '{code}' is longer than "
                f"{MAX_EVENT_CODE_LENGTH} characters"
            )
        by_code.setdefault(code, []).append(event_def.type)

    for code, types in sorted(by_code.items()):
        if len(types) > 1:
            problems.append(
                f"events.json: code '{code}' is shared by {sorted(types)} - "
                f"two kinds of occurrence would key their answers the same way"
            )

    return problems


def load_checklist(file_path: str) -> dict:
    """The committed checklist tree, as written. Generated once by
    tools/build_checklist.py and hand-verified; never re-derived at boot."""
    with open(file_path, encoding="utf-8") as file:
        return json.load(file)


def load_mr3(file_path: str) -> dict:
    """The MR-3 working paper's fixed content: the seven-law list, the 28
    verification points and the three sign-off roles.

    Configuration for the same reason checklist.json is. The points are a
    firm's audit-programme, revised when the ICSI guidance is; the roles are a
    firm's internal workflow. Neither is a statement about this codebase, and
    editing either should not mean editing Python.

    The report's own prose is *not* here. It is a document with a fixed legal
    form, rendered by the client, and lifting it into a JSON file would only
    make it a document stored awkwardly.
    """
    with open(file_path, encoding="utf-8") as file:
        return json.load(file)


#: The three tiers, in the order they must be signed. Held here rather than in
#: the service because it is what mr3.json is validated against - a file that
#: named them in another order would put a Partner ahead of a Reviewer, and the
#: sequential gate would enforce the wrong sequence perfectly.
MR3_ROLE_KEYS = ("preparer", "reviewer", "partner")


def collect_mr3_problems(mr3: dict) -> list[str]:
    """Every problem in mr3.json, as human-readable strings.

    Point ids key the saved verification ticks, so a duplicate or a blank one
    would make two rows of the grid share one row of answers - the same failure
    a duplicate checklist item id has, caught the same way and at the same
    moment.
    """
    problems: list[str] = []

    laws = mr3.get("laws")
    if not isinstance(laws, list) or not laws:
        problems.append(
            "mr3.json: 'laws' must be a non-empty list - it is the numbered "
            "list the report itself prints"
        )

    points = mr3.get("verification_points")
    if not isinstance(points, list) or not points:
        problems.append("mr3.json: 'verification_points' must be a non-empty list")
    else:
        seen: set[str] = set()
        for index, point in enumerate(points):
            point_id = (point or {}).get("id") if isinstance(point, dict) else None
            if not point_id:
                problems.append(
                    f"mr3.json: verification point #{index + 1} has no id - it is "
                    f"the key its maker/checker/partner ticks are stored under"
                )
                continue
            if point_id in seen:
                problems.append(
                    f"mr3.json: duplicate verification point id '{point_id}' - "
                    f"two rows of the grid would share one row of ticks"
                )
            seen.add(point_id)
            if not (point.get("text") or "").strip():
                problems.append(
                    f"mr3.json: verification point '{point_id}' has no text"
                )

    roles = mr3.get("roles")
    if not isinstance(roles, list):
        problems.append("mr3.json: 'roles' must be a list")
    else:
        keys = tuple(
            (role or {}).get("key") if isinstance(role, dict) else None
            for role in roles
        )
        if keys != MR3_ROLE_KEYS:
            problems.append(
                f"mr3.json: roles must be exactly {list(MR3_ROLE_KEYS)} in that "
                f"order, got {list(keys)} - the order is the sign-off sequence, "
                f"so a different one would let a Partner sign before a Reviewer"
            )
        for role in roles:
            if isinstance(role, dict) and not (role.get("label") or "").strip():
                problems.append(
                    f"mr3.json: role '{role.get('key')}' has no label"
                )

    return problems


def known_obligation_types(
    event_definitions: dict[str, EventDefinition]
) -> frozenset[str]:
    """Every `obligation_type` events.json defines, across all events. The same
    type can appear under more than one event (prior_intimation_board_meeting
    does), which is why this is a flat set rather than a per-event lookup."""
    return frozenset(
        obligation_type
        for event_def in event_definitions.values()
        for obligation_type in (event_def.obligations or {})
    )


def iter_checklist_items(checklist: dict):
    """Yield (location, item) for every row in the tree, where `location` is a
    human-readable path for error messages."""
    for group in checklist.get("groups", []):
        for section in group.get("sections", []):
            for item in section.get("items", []):
                yield (
                    f"checklist item '{item.get('id')}' "
                    f"({group.get('id')}/{section.get('id')})",
                    item,
                )


def collect_checklist_problems(
    checklist: dict,
    sources: list[SourceManifest],
    event_definitions: dict[str, EventDefinition],
) -> list[str]:
    """Every wiring problem in checklist.json, as human-readable strings."""
    problems: list[str] = []
    sources_by_id = {source.id: source for source in sources}
    obligation_types = known_obligation_types(event_definitions)

    seen_ids: set[str] = set()
    for location, item in iter_checklist_items(checklist):
        item_id = item.get("id")
        if not item_id:
            problems.append(f"{location}: item has no id")
        elif item_id in seen_ids:
            # Item ids key the saved auditor responses, so a duplicate would
            # make two rows share one row of answers.
            problems.append(f"checklist.json: duplicate item id '{item_id}'")
        else:
            seen_ids.add(item_id)

        # `periodicity` decides how many answers the row has. A typo would
        # silently collapse a quarterly row back to one answer a year.
        periodicity = item.get("periodicity")
        if periodicity is not None and periodicity not in PERIODICITIES:
            problems.append(
                f"{location}: unknown periodicity {periodicity!r} "
                f"(expected one of {PERIODICITIES}, or absent for annual)"
            )

        # `events` says which kinds of occurrence this row is answered per, and
        # which its "Add event" button may create. Explicit rather than derived
        # from the row's obligations because the reverse lookup is ambiguous:
        # prior_intimation_board_meeting belongs to both board meeting kinds.
        events = list(item.get("events") or ())
        if periodicity == PER_EVENT and not events:
            problems.append(
                f"{location}: periodicity '{PER_EVENT}' but names no events - "
                f"the row would have no occurrences to answer and no kind of "
                f"event the auditor could add"
            )
        if events and periodicity != PER_EVENT:
            problems.append(
                f"{location}: names events {sorted(events)} but its periodicity "
                f"is {periodicity!r} - the list is only read for '{PER_EVENT}' "
                f"rows, so it would be silently ignored"
            )
        for event_type in events:
            if event_type not in event_definitions:
                problems.append(
                    f"{location}: event '{event_type}' is not in events.json - "
                    f"the row would never find an occurrence and the auditor "
                    f"could never add one"
                )

        coverage = item.get("coverage") or {}
        for exchange in sorted(coverage):
            if exchange not in EXCHANGES:
                problems.append(
                    f"{location}: unknown exchange '{exchange}' "
                    f"(expected one of {EXCHANGES})"
                )
                continue

            cell = coverage[exchange] or {}
            level = cell.get("level")
            if level not in COVERAGE_LEVELS:
                problems.append(
                    f"{location} ({exchange}): unknown coverage level "
                    f"{level!r} (expected one of {COVERAGE_LEVELS})"
                )
                continue

            obligations = list(cell.get("obligations") or ())
            filings = list(cell.get("filings") or ())

            if level == "no":
                # A `no` cell issues no query at all, so anything named on it
                # would be silently dropped rather than rendered.
                if obligations or filings:
                    problems.append(
                        f"{location} ({exchange}): level 'no' but names "
                        f"{sorted(obligations + filings)} - a not-covered cell "
                        f"is never queried, so these would be silently ignored"
                    )
                continue

            if level == "yes" and not obligations and not filings:
                problems.append(
                    f"{location} ({exchange}): level 'yes' but names no "
                    f"obligations and no filings, so the cell can never show a "
                    f"verdict - it should be 'partial' or 'no'"
                )

            # A 'partial' cell naming nothing is legitimate - the feed is
            # fetched but this row's requirement is not machine checked, and
            # `_cell` renders it not_covered. The caveat is what distinguishes
            # that from having forgotten to wire the obligations up.
            if level == "partial" and not obligations and not filings:
                if not (cell.get("caveat") or "").strip():
                    problems.append(
                        f"{location} ({exchange}): level 'partial' but names no "
                        f"obligations, no filings and carries no caveat - the "
                        f"cell renders blank with nothing explaining why"
                    )

            for obligation_type in obligations:
                if obligation_type not in obligation_types:
                    problems.append(
                        f"{location} ({exchange}): obligation_type "
                        f"'{obligation_type}' is not in events.json - the row "
                        f"would match nothing and render blank"
                    )

            for source_id in filings:
                source = sources_by_id.get(source_id)
                if source is None:
                    problems.append(
                        f"{location} ({exchange}): filings source_id "
                        f"'{source_id}' is not in sources.json"
                    )
                elif source.exchange != exchange:
                    problems.append(
                        f"{location} ({exchange}): filings source_id "
                        f"'{source_id}' is a {source.exchange} source, so no "
                        f"{exchange} filing can ever match it"
                    )

    return problems


def validate_config(
    sources: list[SourceManifest],
    event_definitions: dict[str, EventDefinition],
    checklist: dict | None = None,
    mr3: dict | None = None,
) -> None:
    """Raise ConfigError listing every problem, or return quietly.

    `checklist` and `mr3` are optional so the sources/events pair can still be
    checked on its own; create_app always passes both.
    """
    problems = collect_problems(sources, event_definitions)
    if problems:
        raise ConfigError(
            "sources.json and events.json are inconsistent:\n  - "
            + "\n  - ".join(problems)
        )

    if checklist is not None:
        problems = collect_checklist_problems(checklist, sources, event_definitions)
        if problems:
            raise ConfigError(
                "checklist.json does not line up with events.json/sources.json:\n  - "
                + "\n  - ".join(problems)
            )

    if mr3 is None:
        return

    problems = collect_mr3_problems(mr3)
    if problems:
        raise ConfigError("mr3.json is not usable:\n  - " + "\n  - ".join(problems))
