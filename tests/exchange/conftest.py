"""A throwaway PostgreSQL database for the exchange store and pipeline tests.

The exchange tables block DELETE (like every business table), so tests cannot clean up after themselves in the shared
development database. Instead a fresh database is created once per test session from db/migrations, and dropped at the
end. Needs DATABASE_URL_ADMIN (a superuser URL, as setup_db.py uses); without it these tests are skipped.
"""
from __future__ import annotations

import os
import uuid
from pathlib import Path

import psycopg
import pytest

ROOT = Path(__file__).resolve().parents[2]


def _clean(url: str) -> str:
    return url.replace("postgresql+psycopg://", "postgresql://")


def _swap_db(url: str, name: str) -> str:
    base, _, rest = _clean(url).rpartition("/")
    query = ("?" + rest.split("?", 1)[1]) if "?" in rest else ""
    return f"{base}/{name}{query}"


@pytest.fixture(scope="session")
def scratch_urls():
    admin = os.environ.get("DATABASE_URL_ADMIN")
    app = os.environ.get("DATABASE_URL_APP")
    if not admin or not app:
        pytest.skip("DATABASE_URL_ADMIN and DATABASE_URL_APP are needed for the exchange database tests")
    name = f"bmp_test_exchange_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(_clean(admin), autocommit=True) as conn:
        conn.execute(f"CREATE DATABASE {name}")
    try:
        with psycopg.connect(_swap_db(admin, name), autocommit=True) as conn:
            for f in sorted((ROOT / "db" / "migrations").glob("*.sql")):
                conn.execute(f.read_text(encoding="utf-8"))
            conn.execute("SELECT set_config('app.current_user_id', '1', false)")
            conn.execute("INSERT INTO core.app_user (email, name) VALUES ('seed@system.internal', 'Seed')")
        yield {"admin": _swap_db(admin, name), "app": _swap_db(app, name)}
    finally:
        with psycopg.connect(_clean(admin), autocommit=True) as conn:
            conn.execute(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")


@pytest.fixture(scope="session")
def scratch_db(scratch_urls):
    """An app.db.Database on the scratch database, connected as the superuser (it plays the privileged connection)."""
    from app.db import Database
    db = Database(scratch_urls["admin"], name="exchange-test", min_size=1, max_size=8)
    db.open()
    yield db
    db.close()


@pytest.fixture
def make_company(scratch_db):
    """Creates a company with a BSE listing; returns (company_id, listing_id). Unique per call."""
    def make(tracked_from="2024-04-01", isin=None, exchange="BSE"):
        n = uuid.uuid4().int % 10**6
        with scratch_db.tx(1) as conn:
            cid = conn.execute(
                "INSERT INTO core.company (name, cin, isin, date_of_incorporation, is_listed) "
                "VALUES (%s, %s, %s, '2000-01-01', true) RETURNING id",
                (f"Test {n} Ltd", f"L{n % 100000:05d}MH2000PLC{n:06d}", isin)).fetchone()["id"]
            lid = conn.execute(
                "INSERT INTO exchange.company_listing (company_id, exchange, identifier, symbol, name, tracked_from) "
                "VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                (cid, exchange, str(500000 + n % 1000), f"T{n}", f"Test {n} Ltd", tracked_from)).fetchone()["id"]
        return cid, lid
    return make
