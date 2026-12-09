"""One company's listing on one exchange, as the collection pipeline needs it.

The previous implementation used its SQLAlchemy `CompanyListing` row here. The pipeline only ever reads these attributes,
so a plain dataclass loaded from `exchange.company_listing` (or built by hand in a test) is enough. `company_id` is the
BMP platform's `core.company.id`, not an ISIN.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class Listing:
    company_id: int
    exchange: str                 # a code from exchanges.REGISTRY ("BSE" / "NSE")
    symbol: str
    identifier: str | None        # BSE scrip code; NSE trading symbol
    name: str | None = None
    index: str | None = None      # NSE segment (equities / sme / debt); None on BSE
    isin: str | None = None
    listing_id: int | None = None
    tracked_from: date | None = None   # start of the first financial year collected
