"""
Record real API responses into src/tests/fixtures/<source_id>.json.

Generalises the old nse_shape_probe.py: it walks every source in sources.json
rather than a hand-listed set of NSE methods, drives each one through the same
manifest and request engine the app uses, and covers BSE as well as NSE.

Two reasons the fixtures exist:

  - every source gets an offline parser test against a payload that really
    came off the exchange, instead of one somebody typed from memory
  - `pytest --live` re-fetches and diffs today's key sets against the recorded
    ones, which is how a silent field rename gets caught before it turns into
    a batch of false violations

Usage, from the repo root:

    python -m app.exchange.tools.record_fixtures                  # every source
    python -m app.exchange.tools.record_fixtures --source bse_ascr
    python -m app.exchange.tools.record_fixtures --bse TITAN --nse TITAN
    python -m app.exchange.tools.record_fixtures --shapes         # print, don't write

Recording hits the live exchanges, so it is a manual step - never part of the
test run.
"""
import argparse
import json
import os
import sys
from datetime import datetime


from app.exchange.api_requests import BSEClient, NSEClient  # noqa: E402
from app.exchange.models.listing import Listing as CompanyListing  # noqa: E402
from app.exchange.sources import SourceManifest, load_source_list  # noqa: E402
from app.exchange.sources.endpoints import RequestContext, fetch_records  # noqa: E402
from app.exchange.util import ensure_indian  # noqa: E402

FIXTURE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "tests", "exchange", "fixtures")
DEFAULT_START_DATE = ensure_indian(datetime(2020, 4, 1))
DEFAULT_RECORD_LIMIT = 3


def fixture_path(source_id: str) -> str:
    return os.path.normpath(os.path.join(FIXTURE_DIR, f"{source_id}.json"))


def load_fixture(source_id: str) -> dict | None:
    path = fixture_path(source_id)
    if not os.path.exists(path):
        return None
    with open(path) as file:
        return json.load(file)


def write_fixture(source_id: str, payload: dict) -> str:
    os.makedirs(FIXTURE_DIR, exist_ok=True)
    path = fixture_path(source_id)
    with open(path, "w") as file:
        json.dump(payload, file, indent=2, sort_keys=True, default=str)
        file.write("\n")
    return path


def resolve_listing(client, exchange: str, query: str) -> CompanyListing:
    """Turn a search term into the listing fields a manifest's params read.

    Exchange-agnostic since the directories normalise to DirectoryEntry; this
    used to be one branch per exchange, each reaching into a DataFrame by that
    exchange's own column names.
    """
    # BMP port: the directory is no longer pre-loaded from a CSV beside the executable, so download it first.
    if not client.directory.entries and client.directory.refresh() is None:
        raise SystemExit(f"{exchange}: the exchange's company list could not be downloaded (blocked or offline?)")
    found = client.find(query)
    if not found:
        raise SystemExit(f"{exchange}: no company matching {query!r}")
    entry = found[0]
    return CompanyListing(
        company_id=entry.isin, exchange=exchange,
        symbol=entry.symbol, identifier=entry.identifier,
        name=entry.name, index=entry.index,
    )


def fetch_raw(client, source: SourceManifest, listing: CompanyListing, start_date):
    """The exact request the app makes for this source, minus the mapping."""
    return fetch_records(client, source, RequestContext(
        listing=listing,
        category=source.category,
        subcategory=source.subcategory,
        start_date=start_date,
    ))


def as_records(raw) -> list[dict]:
    """Normalise a raw response down to a list of records. The request engine
    already applies the manifest's envelope, so this is mostly a pass-through
    for anything fetched outside it."""
    if raw is None:
        return []
    if isinstance(raw, dict):
        for key in ("data", "Table", "Table2"):
            if isinstance(raw.get(key), list):
                return raw[key]
        return [raw]
    if isinstance(raw, list):
        return [r for r in raw if isinstance(r, dict)]
    return []


def record(source: SourceManifest, records: list[dict], listing: CompanyListing, limit: int) -> dict:
    return {
        "source_id": source.id,
        "exchange": source.exchange,
        "endpoint_path": source.endpoint.path,
        "provenance": "recorded",
        "recorded_at": datetime.now().isoformat(timespec="seconds"),
        "recorded_from": {"symbol": listing.symbol, "identifier": listing.identifier},
        "records": records[:limit],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", action="append", dest="sources",
                        help="record only this source id (repeatable)")
    parser.add_argument("--bse", default="TITAN", help="BSE company to record from")
    parser.add_argument("--nse", default="TITAN", help="NSE company to record from")
    parser.add_argument("--limit", type=int, default=DEFAULT_RECORD_LIMIT,
                        help="records kept per fixture")
    parser.add_argument("--shapes", action="store_true",
                        help="print key sets instead of writing fixtures")
    args = parser.parse_args()

    from app.exchange.paths import resource_path
    sources = load_source_list(resource_path("sources.json"))
    if args.sources:
        wanted = set(args.sources)
        sources = [s for s in sources if s.id in wanted]
        missing = wanted - {s.id for s in sources}
        if missing:
            raise SystemExit(f"unknown source ids: {sorted(missing)}")

    needed = {s.exchange for s in sources}
    clients, listings = {}, {}
    if "BSE" in needed:
        clients["BSE"] = BSEClient()
        listings["BSE"] = resolve_listing(clients["BSE"], "BSE", args.bse)
    if "NSE" in needed:
        clients["NSE"] = NSEClient()
        listings["NSE"] = resolve_listing(clients["NSE"], "NSE", args.nse)
    for exchange, listing in listings.items():
        print(f"{exchange}: {listing.name} symbol={listing.symbol} identifier={listing.identifier}")

    for source in sources:
        try:
            records = fetch_raw(
                clients[source.exchange], source, listings[source.exchange], DEFAULT_START_DATE)
        except Exception as exc:
            print(f"{source.id}: FAILED - {type(exc).__name__}: {exc}")
            continue

        if not records:
            print(f"{source.id}: no records returned - fixture left unchanged")
            continue

        keys = sorted(records[0].keys())
        if args.shapes:
            print(f"{source.id}: {len(records)} record(s), keys={keys}")
            print(json.dumps(records[:1], indent=2, default=str)[:2000])
            continue

        path = write_fixture(source.id, record(source, records, listings[source.exchange], args.limit))
        print(f"{source.id}: wrote {len(records[:args.limit])} record(s) to {path}")


if __name__ == "__main__":
    main()
