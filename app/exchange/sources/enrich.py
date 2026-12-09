"""
Post-mapping enrichment: the document fetches the manifest declares but the
mapper never performs.

Keeping the fetch out of mapping is what makes mapping pure and testable
offline, and it puts these requests on the shared egress scheduler -
previously each parser called `options['api'].xbrlFile(...)` inline, once per
record, in a tight loop, with no limiting at all.

Enrichment is best-effort by design: a document we cannot fetch costs the keys
it would have answered, and those keys then read as "no evidence" - never as a
negative answer.
"""
from app.exchange.util import FALSE, TRUE


def probe_xbrl(document: str | None, tags: dict[str, str]) -> dict[str, str]:
    """Map each probe key to TRUE/FALSE by substring-searching the XBRL text.

    Returns {} when the document could not be fetched, leaving the keys absent
    rather than answering them FALSE.
    """
    if not document:
        return {}
    return {
        key: TRUE if document.find(tag) != -1 else FALSE
        for key, tag in tags.items()
    }


def apply_xbrl_probes(filings, api, queue=None) -> None:
    """Resolve every RawFiling's declared XBRL probes, in place.

    `queue` is the shared egress scheduler; when omitted the fetches run
    inline, which is what the offline tests want.
    """
    pending = [f for f in filings if f.xbrl_probe_url and f.xbrl_probes]
    if not pending:
        return

    if queue is None:
        for filing in pending:
            filing.metadata.update(
                probe_xbrl(_fetch(api, filing.xbrl_probe_url), filing.xbrl_probes)
            )
        return

    futures = [(filing, queue.submit(_fetch, api, filing.xbrl_probe_url)) for filing in pending]
    for filing, future in futures:
        try:
            document = future.result()
        except Exception:
            document = None
        filing.metadata.update(probe_xbrl(document, filing.xbrl_probes))


def _fetch(api, url: str) -> str | None:
    try:
        return api.xbrlFile(url)
    except Exception:
        return None
