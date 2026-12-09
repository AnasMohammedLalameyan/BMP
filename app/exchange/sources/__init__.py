"""
Everything about "what is a source and how do we collect one".

`collect()` is the whole pipeline for a single source: request -> envelope ->
pagination -> per-record mapping -> hook, returning a FetchResult so the
caller has to look at the outcome before it can reach the records.
"""
from app.exchange.collection import FetchResult, fetch_result_from_exception
from app.exchange.sources.endpoints import RequestContext, fetch_records
from app.exchange.sources.hooks import HOOKS
from app.exchange.sources.manifest import (
    Endpoint,
    ManifestError,
    Pagination,
    RecordSpec,
    SourceManifest,
    build_manifest,
    load_manifests,
    load_source_list,
)
from app.exchange.sources.mapping import MappingContext, map_record

__all__ = [
    "Endpoint",
    "ManifestError",
    "MappingContext",
    "Pagination",
    "RecordSpec",
    "RequestContext",
    "SourceManifest",
    "build_manifest",
    "collect",
    "load_manifests",
    "load_source_list",
    "map_records",
]


def collect(client, manifest: SourceManifest, listing, start_date) -> FetchResult:
    """Run one source end to end.

    Returns a FetchResult rather than a bare list so that a blocked request
    can never be mistaken for "this company filed nothing".
    """
    ctx = RequestContext(
        listing=listing,
        category=manifest.category,
        subcategory=manifest.subcategory,
        start_date=start_date,
    )
    try:
        records = fetch_records(client, manifest, ctx)
    except Exception as exc:
        return fetch_result_from_exception(manifest.id, exc)

    try:
        filings = map_records(
            records, manifest,
            base_url=getattr(client, "base_url", ""),
            start_date=start_date,
        )
    except Exception as exc:
        return fetch_result_from_exception(manifest.id, exc)

    return FetchResult.collected(manifest.id, filings)


def map_records(records, manifest: SourceManifest, *, base_url: str, start_date) -> list:
    """Records -> RawFilings. Pure: no I/O, so it can be run against a
    recorded fixture with no client in sight."""
    from app.exchange.util import ensure_indian

    cutoff = ensure_indian(start_date)
    ctx = MappingContext(
        source_id=manifest.id,
        document_name=manifest.document_name,
        base_url=base_url,
        category=manifest.category,
        subcategory=manifest.subcategory,
    )
    hook = HOOKS[manifest.record.hook] if manifest.record.hook else None

    filings = []
    for record in records or ():
        filing = map_record(record, manifest.record, ctx, manifest.enrichments)
        if filing is None:
            continue
        if cutoff and filing.filing_submission_datetime < cutoff:
            continue
        # A hook returning False rejects the record - the declarative filters
        # can't reason about whatever irregular field the hook exists for.
        if hook and hook(record, filing, ctx) is False:
            continue
        filings.append(filing)
    return filings
