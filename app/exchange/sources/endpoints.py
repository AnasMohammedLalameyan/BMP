"""
The generic request engine: one Endpoint + one listing -> a list of records.

This replaces argument_builder.py and the ~25 near-identical sub-client
methods that differed only in a path, a params dict, and which key the records
hid under. Both exchanges' whole surface reduces to:

  - a URL shape per exchange (BSE suffixes `/w`, NSE does not)
  - params resolved from a small set of placeholders
  - an envelope key path to walk
  - one of exactly two pagination strategies, or none

Failure handling is unchanged and deliberate: `_payload` raises
SourceUnavailable when the feed could not be read, and returns an empty list
when it answered with nothing. Those two must never collapse into each other.
"""
from __future__ import annotations

import math
import re
from datetime import datetime

from app.exchange.api_requests import SourceUnavailable, _payload
from app.exchange.exchanges import path_suffix as exchange_path_suffix
from app.exchange.util import get_indian_now

#: `{name}` or `{name:strftime-pattern}`; anything else is a literal.
PLACEHOLDER = re.compile(r"^\{(?P<name>\w+)(?::(?P<format>[^}]+))?\}$")


class RequestContext:
    """The values a manifest's params can refer to."""

    def __init__(self, listing, category=None, subcategory=None,
                 start_date=None, end_date=None):
        self.listing = listing
        self.category = category
        self.subcategory = subcategory
        self.start_date = start_date
        self.end_date = end_date or get_indian_now()

    def value(self, name: str):
        if name == "identifier":
            return self.listing.identifier
        if name == "symbol":
            return self.listing.symbol
        if name == "index":
            return self.listing.index
        if name == "name":
            return self.listing.name
        if name == "category":
            return self.category
        if name == "subcategory":
            return self.subcategory
        if name == "start_date":
            return self.start_date
        if name == "end_date":
            return self.end_date
        raise KeyError(f"unknown request placeholder '{{{name}}}'")


def resolve_params(template: dict, ctx: RequestContext, page: int | None = None,
                   pagination=None) -> dict:
    """Turn a params template into the dict handed to requests.

    A placeholder resolving to None drops the param, which is what requests
    does with a None value anyway and matches how the old args_builders left
    `strCat`/`subcategory` off for sources that have neither.
    """
    params = {}
    for key, raw in template.items():
        value = _resolve(raw, ctx)
        if value is not None:
            params[key] = value
    if pagination and page is not None:
        params[pagination.param] = page
        if pagination.size_param:
            params[pagination.size_param] = pagination.page_size
    return params


def _resolve(raw, ctx: RequestContext):
    if not isinstance(raw, str):
        return raw
    match = PLACEHOLDER.match(raw)
    if not match:
        return raw
    value = ctx.value(match.group("name"))
    fmt = match.group("format")
    if value is None:
        return None
    if fmt:
        if not isinstance(value, datetime):
            raise SourceUnavailable(
                "resolve_params", None,
                f"placeholder {raw!r} needs a datetime, got {type(value).__name__}",
            )
        return value.strftime(fmt)
    return value


def build_url(client, exchange: str, path: str) -> str:
    """Each exchange's API has its own path shape - BSE's suffixes every path
    with `/w`, NSE's does not - and that shape is declared in the registry
    rather than branched on here."""
    return f"{client.api_url}/{path}{exchange_path_suffix(exchange)}"


def walk(body, envelope: tuple[str, ...]):
    """Follow the envelope key path down to the record list."""
    current = body
    for key in envelope:
        if not isinstance(current, dict):
            return []
        current = current.get(key)
        if current is None:
            return []
    if isinstance(current, list):
        return [record for record in current if isinstance(record, dict)]
    return []


def fetch_records(client, manifest, ctx: RequestContext) -> list[dict]:
    endpoint = manifest.endpoint
    url = build_url(client, manifest.exchange, endpoint.path)
    pagination = endpoint.pagination

    body = _get(client, manifest.id, url, resolve_params(endpoint.params, ctx, 1, pagination))
    records = walk(body, endpoint.envelope)
    if not pagination:
        return records

    total = _total_count(body, pagination)
    for page in range(2, math.ceil(total / pagination.page_size) + 1):
        page_body = _get(
            client, manifest.id, url,
            resolve_params(endpoint.params, ctx, page, pagination),
        )
        records.extend(walk(page_body, endpoint.envelope))
    return records


def _get(client, source_id: str, url: str, params: dict):
    return _payload(source_id, client.fetch(url, params=params))


def _total_count(body, pagination) -> int:
    """How many records the feed says exist, so we know how many pages to walk.

    BSE buries it at `Table1[0].ROWCNT`; NSE puts a `totalCount` at the top
    level. A body that does not say means one page.
    """
    if not isinstance(body, (dict, list)):
        return 0
    if pagination.strategy == "nse_total_count":
        value = body.get(pagination.count_field) if isinstance(body, dict) else None
    else:
        value = _dig(body, pagination.count_path)
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return 0


def _dig(body, path):
    current = body
    for key in path:
        try:
            current = current[key]
        except (KeyError, IndexError, TypeError):
            return None
    return current
