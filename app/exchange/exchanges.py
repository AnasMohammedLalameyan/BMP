"""
The filing sources this app collects from, declared once.

One entry describes everything about a source of filings that is not specific
to a single feed: what it is called, where its documents resolve against, and
the shape of its API's URLs. The feeds themselves live in sources.json, and the
HTTP client for each lives in api_requests; this module is what ties a
`sources.json` entry's `"exchange": "BSE"` to both.

It exists so that "there are exactly two exchanges" is written down once rather
than in every module that needs to know.

Deliberately import-light: `sources.manifest` and `config_validation` both
validate against this at boot, and neither can afford to drag in pandas and
fitz to do it.

Adding a source is: an entry here, a client class in api_requests registered in
`build_clients`, and one sources.json entry per feed.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Exchange:
    """One place we fetch filings from."""

    #: What sources.json, the database and the dashboard all call it.
    code: str

    #: The exchange's own site. Filings store document URLs site-relative, so
    #: the checklist's evidence links resolve against this. Leaving it blank
    #: resolves every evidence link against the dashboard's own host.
    site_url: str

    #: Appended to every API path. BSE's API suffixes each one with `/w`;
    #: NSE's does not.
    path_suffix: str = ""

    #: Every hostname this source's client will contact, so `egress` can budget
    #: them. Not derivable from the two URLs above: BSE serves its feeds from a
    #: different host than its site, and NSE's listing archives from a third. A
    #: missing host falls back to the default budget rather than erroring, so
    #: `test_every_exchange_host_is_still_budgeted` checks this list against
    #: what the clients actually reach.
    hosts: tuple[str, ...] = ()


REGISTRY: dict[str, Exchange] = {
    exchange.code: exchange
    for exchange in (
        Exchange(
            "BSE", "https://www.bseindia.com", path_suffix="/w",
            hosts=("www.bseindia.com", "api.bseindia.com"),
        ),
        Exchange(
            "NSE", "https://www.nseindia.com",
            hosts=("www.nseindia.com", "archives.nseindia.com"),
        ),
    )
}

#: Every exchange a source may declare. Insertion order, which is also the
#: order the dashboard offers them in.
EXCHANGES: tuple[str, ...] = tuple(REGISTRY)

#: Where each exchange's evidence links point.
BASE_URLS: dict[str, str] = {code: ex.site_url for code, ex in REGISTRY.items()}


def in_registry_order(codes) -> list[str]:
    """Exchange codes in registry order.

    The order matters in two places that have to agree: which tab the dashboard
    opens on, and which order the MR3 report walks its sections in. Sorting
    alphabetically would open the dashboard on whichever code sorted first
    rather than on the primary listing.

    An unregistered code is appended rather than dropped, sorted so the result
    is stable. A listing row survives its exchange leaving the registry, and
    hiding it would take a company's filings off the page with no explanation.

    Both halves read `REGISTRY`, never the `EXCHANGES` snapshot: mixing the two
    is how a code could land in neither half and disappear.
    """
    codes = set(codes)
    known = [code for code in REGISTRY if code in codes]
    return known + sorted(codes - set(REGISTRY))


def path_suffix(exchange: str) -> str:
    """The suffix this exchange's API appends to every path, or '' if we do not
    know the exchange - `build_url` is not the right place to reject one, and
    the manifest loader has already refused anything unregistered."""
    known = REGISTRY.get(exchange)
    return known.path_suffix if known else ""
