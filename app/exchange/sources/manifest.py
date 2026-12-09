"""
The typed loader for sources.json.

One entry describes a source completely: how to request it, how to read a
record out of the response, what to enrich it with afterwards, and what
metadata keys it can produce. Adding a source is that entry plus a recorded
fixture - not edits to seven files coupled by matching strings.

`emits` is what makes boot-time validation possible: it states what the source
can produce, so config_validation can prove every `result_key` events.json
demands is actually reachable.

Everything is validated at load time. A manifest that names a period rule, a
filter type, or a hook that does not exist fails at boot rather than silently
producing no filings - which, in a compliance tool, reads as "this company
broke the law".
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field

from app.exchange.exchanges import EXCHANGES
from app.exchange.sources import hooks as hooks_module
from app.exchange.sources.mapping import FILTER_TYPES, FLAG_TYPES, PERIOD_RULES

PAGINATION_STRATEGIES = ("bse_rowcount", "nse_total_count")
ENRICHMENT_TYPES = ("xbrl_probe",)


class ManifestError(Exception):
    """A sources.json entry does not describe a usable source."""


@dataclass(frozen=True)
class Pagination:
    strategy: str
    param: str
    page_size: int
    count_path: tuple = ()
    count_field: str | None = None
    size_param: str | None = None


@dataclass(frozen=True)
class Endpoint:
    path: str
    params: dict
    envelope: tuple[str, ...] = ()
    pagination: Pagination | None = None


@dataclass(frozen=True)
class RecordSpec:
    submitted_at: dict
    disseminated_at: dict | str = "same_as_submitted"
    document_url: dict | None = None
    period: tuple[dict, ...] = ()
    filters: tuple[dict, ...] = ()
    flags: tuple[dict, ...] = ()
    hook: str | None = None


@dataclass(frozen=True)
class SourceManifest:
    """A v2 source: everything needed to collect it, in one place."""

    id: str
    exchange: str
    document_name: str
    endpoint: Endpoint
    record: RecordSpec
    emits: frozenset[str]
    category: str | None = None
    subcategory: str | None = None
    ai: tuple[dict, ...] = ()
    enrichments: tuple[dict, ...] = ()

    @property
    def extraction_keys(self) -> frozenset[str]:
        """The metadata keys this source gets by reading a document, as opposed
        to by mapping the feed record. Empty means the source fetches no
        documents at all and so has nothing to remember between runs."""
        keys = {cfg.get("result_key") for cfg in self.ai}
        keys |= {cfg.get("key") for cfg in self.enrichments}
        return frozenset(k for k in keys if k)

    @property
    def prompt_fingerprint(self) -> str:
        """Digest of every prompt and probe tag that shapes what reading a
        document produces.

        Stored alongside each extraction so that editing a prompt in
        sources.json makes the stored rows stop matching, and those documents
        re-extract on the next run. That is the whole reason there is no cache
        to clear and no button for anyone to press.
        """
        material = json.dumps(
            {
                "ai": [
                    {k: cfg.get(k) for k in ("prompt", "result_key", "page_start", "page_end")}
                    for cfg in self.ai
                ],
                "enrichments": sorted(
                    ((cfg.get("type"), cfg.get("key"), cfg.get("tag")) for cfg in self.enrichments),
                    key=lambda item: tuple(str(part) for part in item),
                ),
            },
            sort_keys=True,
        )
        return hashlib.sha256(material.encode("utf-8")).hexdigest()[:16]


def load_manifests(file_path: str) -> dict[str, SourceManifest]:
    with open(file_path) as file:
        data = json.load(file)
    manifests = {}
    for entry in data:
        if "endpoint" not in entry:
            raise ManifestError(
                f"{entry.get('id')}: no endpoint. Every source is described by "
                f"its manifest entry now; there is no other path for one to "
                f"take."
            )
        manifest = build_manifest(entry)
        if manifest.id in manifests:
            raise ManifestError(f"duplicate source id '{manifest.id}'")
        manifests[manifest.id] = manifest
    return manifests


def load_source_list(file_path: str) -> list[SourceManifest]:
    return list(load_manifests(file_path).values())


def build_manifest(entry: dict) -> SourceManifest:
    source_id = entry.get("id")
    if not source_id:
        raise ManifestError(f"entry has no id: {entry}")
    exchange = entry.get("exchange")
    if exchange not in EXCHANGES:
        raise ManifestError(f"{source_id}: exchange must be one of {EXCHANGES}, got {exchange!r}")

    manifest = SourceManifest(
        id=source_id,
        exchange=exchange,
        document_name=entry.get("document_name") or source_id,
        category=entry.get("category"),
        subcategory=entry.get("subcategory"),
        ai=tuple(entry.get("ai") or ()),
        endpoint=_endpoint(source_id, entry["endpoint"]),
        record=_record(source_id, entry.get("record") or {}),
        enrichments=tuple(entry.get("enrichments") or ()),
        emits=frozenset(entry.get("emits") or ()),
    )
    _validate_enrichments(manifest)
    _validate_emits(manifest)
    return manifest


def _endpoint(source_id: str, raw: dict) -> Endpoint:
    if not raw.get("path"):
        raise ManifestError(f"{source_id}: endpoint needs a path")
    pagination = raw.get("pagination")
    return Endpoint(
        path=raw["path"],
        params=dict(raw.get("params") or {}),
        envelope=tuple(raw.get("envelope") or ()),
        pagination=_pagination(source_id, pagination) if pagination else None,
    )


def _pagination(source_id: str, raw: dict) -> Pagination:
    strategy = raw.get("strategy")
    if strategy not in PAGINATION_STRATEGIES:
        raise ManifestError(
            f"{source_id}: unknown pagination strategy {strategy!r} "
            f"(expected one of {PAGINATION_STRATEGIES})"
        )
    if not raw.get("param") or not raw.get("page_size"):
        raise ManifestError(f"{source_id}: pagination needs both param and page_size")
    return Pagination(
        strategy=strategy,
        param=raw["param"],
        page_size=int(raw["page_size"]),
        count_path=tuple(raw.get("count_path") or ()),
        count_field=raw.get("count_field"),
        size_param=raw.get("size_param"),
    )


def _record(source_id: str, raw: dict) -> RecordSpec:
    if not raw.get("submitted_at"):
        raise ManifestError(f"{source_id}: record needs submitted_at")

    period = raw.get("period") or ()
    if isinstance(period, dict):
        period = (period,)
    for rule in period:
        if rule.get("rule") not in PERIOD_RULES:
            raise ManifestError(
                f"{source_id}: unknown period rule {rule.get('rule')!r} "
                f"(expected one of {sorted(PERIOD_RULES)})"
            )
        if not rule.get("key"):
            raise ManifestError(f"{source_id}: period rule {rule} has no key")

    for filter_spec in raw.get("filters") or ():
        if filter_spec.get("type") not in FILTER_TYPES:
            raise ManifestError(
                f"{source_id}: unknown filter type {filter_spec.get('type')!r} "
                f"(expected one of {sorted(FILTER_TYPES)})"
            )

    for flag in raw.get("flags") or ():
        if flag.get("type") not in FLAG_TYPES:
            raise ManifestError(
                f"{source_id}: unknown flag type {flag.get('type')!r} "
                f"(expected one of {sorted(FLAG_TYPES)})"
            )
        if not flag.get("key"):
            raise ManifestError(f"{source_id}: flag {flag} has no key")

    hook = raw.get("hook")
    if hook and hook not in hooks_module.HOOKS:
        raise ManifestError(
            f"{source_id}: unknown hook {hook!r} "
            f"(expected one of {sorted(hooks_module.HOOKS)})"
        )

    return RecordSpec(
        submitted_at=raw["submitted_at"],
        disseminated_at=raw.get("disseminated_at", "same_as_submitted"),
        document_url=raw.get("document_url"),
        period=tuple(period),
        filters=tuple(raw.get("filters") or ()),
        flags=tuple(raw.get("flags") or ()),
        hook=hook,
    )


def _validate_enrichments(manifest: SourceManifest) -> None:
    for enrichment in manifest.enrichments:
        kind = enrichment.get("type")
        if kind not in ENRICHMENT_TYPES:
            raise ManifestError(
                f"{manifest.id}: unknown enrichment type {kind!r} "
                f"(expected one of {ENRICHMENT_TYPES})"
            )
        if not enrichment.get("key") or not enrichment.get("tag"):
            raise ManifestError(f"{manifest.id}: xbrl_probe needs both key and tag")
        if not enrichment.get("url_field"):
            raise ManifestError(f"{manifest.id}: xbrl_probe needs a url_field to fetch")


def _validate_emits(manifest: SourceManifest) -> None:
    """Everything the manifest says it produces must actually be produced by
    something, and vice versa. A key declared but never written would let
    events.json depend on evidence that never arrives; a key written but not
    declared is invisible to boot-time validation."""
    declared = manifest.emits
    produced = declarable_keys(manifest)

    undeclared = produced - declared
    if undeclared:
        raise ManifestError(
            f"{manifest.id}: produces {sorted(undeclared)} but does not declare "
            f"them in emits"
        )
    # A hook can write keys the declarative spec cannot see, so entries with a
    # hook are allowed to declare more than the spec accounts for.
    unproduced = declared - produced
    if unproduced and not manifest.record.hook:
        raise ManifestError(
            f"{manifest.id}: declares {sorted(unproduced)} in emits but nothing "
            f"produces them"
        )


def declarable_keys(manifest: SourceManifest) -> frozenset[str]:
    """Metadata keys the declarative parts of the manifest write."""
    keys = {rule["key"] for rule in manifest.record.period}
    for flag in manifest.record.flags:
        keys.add(flag["key"])
        if flag.get("else_key"):
            keys.add(flag["else_key"])
    keys |= {e["key"] for e in manifest.enrichments}
    keys |= {p["result_key"] for p in manifest.ai if p.get("result_key")}
    return frozenset(keys)
