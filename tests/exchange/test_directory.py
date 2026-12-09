"""The company directories were pandas DataFrames in the previous implementation; the port reads them into plain
DirectoryEntry lists. These pin the parsing and the search rules that came across unchanged."""
from __future__ import annotations

import json

from app.exchange.api_requests import AI, BSEClient, DirectoryEntry, NSEClient


class FakeResponse:
    def __init__(self, status=200, body=None, content=b""):
        self.status_code = status
        self._body = body
        self.content = content
        self.text = content.decode("utf-8", "replace") if content else json.dumps(body or {})

    def json(self):
        if self._body is None:
            raise ValueError("not json")
        return self._body


class FakeEgress:
    """Answers requests from a dict of url-substring -> response; records what was asked."""

    def __init__(self, answers):
        self.answers = answers
        self.calls = []

    def request(self, session, url, params=None, **kw):
        self.calls.append((url, params))
        for key, resp in self.answers.items():
            if key in url and (not isinstance(resp, dict) or (params or {}).get("segment") in resp):
                return resp[(params or {}).get("segment")] if isinstance(resp, dict) else resp
        return FakeResponse(404)


BSE_ROWS = [
    {"SCRIP_CD": "500325", "Scrip_Name": "Reliance Industries Ltd", "ISIN_NUMBER": "INE002A01018", "scrip_id": "RELIANCE"},
    {"SCRIP_CD": "500570", "Scrip_Name": "Tata Motors Ltd", "ISIN_NUMBER": "INE155A01022", "scrip_id": "TATAMOTORS"},
    {"SCRIP_CD": "", "Scrip_Name": "No code", "ISIN_NUMBER": "INE000000000", "scrip_id": "X"},
]


def bse_client(answers):
    client = BSEClient(egress=FakeEgress(answers))
    client.transport.egress = client.directory.egress = client.egress
    return client


def test_bse_download_normalises_rows_and_skips_rows_without_code():
    client = bse_client({"ListofScripData_new": {"Equity": FakeResponse(body={"Table": BSE_ROWS}),
                                                 "EQT0": FakeResponse(500), "Debentures and Bonds": FakeResponse(body=[])}})
    entries = client.directory.download()
    assert entries == [
        DirectoryEntry("INE002A01018", "500325", "Reliance Industries Ltd", "RELIANCE", None),
        DirectoryEntry("INE155A01022", "500570", "Tata Motors Ltd", "TATAMOTORS", None),
    ]


def test_bse_download_with_unknown_columns_returns_nothing():
    client = bse_client({"ListofScripData_new": {"Equity": FakeResponse(body={"Table": [{"foo": 1, "bar": 2}]})}})
    assert client.directory.download() == []


def test_failed_refresh_keeps_what_was_loaded():
    client = bse_client({})
    client.directory.load([DirectoryEntry("INE002A01018", "500325", "Reliance", "RELIANCE")])
    assert client.directory.refresh() is None
    assert len(client.directory.entries) == 1


def test_bse_search_and_exact_isin_lookup():
    client = bse_client({})
    client.directory.load([DirectoryEntry(r["ISIN_NUMBER"], r["SCRIP_CD"], r["Scrip_Name"], r["scrip_id"])
                           for r in BSE_ROWS[:2]])
    assert [e.identifier for e in client.find("tata")] == ["500570"]
    assert [e.identifier for e in client.find("5003")] == ["500325"]
    assert client.lookup("ine002a01018").identifier == "500325"
    assert client.lookup("INE002A0101") is None                 # a prefix of an ISIN is not that company
    assert client.resolve_isin("RELIANCE") == "INE002A01018"


NSE_CSV = b"\xef\xbb\xbfSYMBOL,NAME OF COMPANY, SERIES, ISIN NUMBER\nRELIANCE,Reliance Industries Limited,EQ,INE002A01018\n"


def test_nse_download_reads_each_archive_with_its_segment():
    egress = FakeEgress({"equities/EQUITY_L.csv": FakeResponse(content=NSE_CSV), "SME_EQUITY_L.csv": FakeResponse(500)})
    client = NSEClient(egress=egress)
    client._warm = True                                          # no warm-up requests in this test
    entries = client.directory.download()
    assert entries == [DirectoryEntry("INE002A01018", "RELIANCE", "Reliance Industries Limited", "RELIANCE", "equities")]
    # NSE resolves only an exact ISIN, never a search match
    client.directory.load(entries)
    assert client.resolve_isin("RELIANCE") is None
    assert client.resolve_isin("INE002A01018") == "INE002A01018"


def test_exchange_ai_is_off_by_default_and_without_key(monkeypatch):
    monkeypatch.delenv("EXCHANGE_AI_ENABLED", raising=False)
    assert AI().enabled is False
    monkeypatch.setenv("EXCHANGE_AI_ENABLED", "true")
    monkeypatch.delenv("EXCHANGE_AI_API_KEY", raising=False)
    ai = AI()
    assert ai.enabled is False
    assert ai.process_text("anything", ["q"]) is None


def test_fixture_recorder_downloads_the_company_list_before_searching():
    """The recorder used to search a list loaded from a CSV cache; in the port it must download the list first."""
    import pytest
    from app.exchange.tools.record_fixtures import resolve_listing
    client = bse_client({"ListofScripData_new": {"Equity": FakeResponse(body={"Table": BSE_ROWS})}})
    listing = resolve_listing(client, "BSE", "RELIANCE")
    assert (listing.identifier, listing.symbol, listing.company_id) == ("500325", "RELIANCE", "INE002A01018")
    with pytest.raises(SystemExit, match="could not be downloaded"):
        resolve_listing(bse_client({}), "BSE", "RELIANCE")
