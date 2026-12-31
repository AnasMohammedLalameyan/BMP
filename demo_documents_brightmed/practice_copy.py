"""Rehearse without touching the real database: copies `bmp` to `bmp_practice` and opens the app on the copy, at http://127.0.0.1:8020

    .\\venv\\Scripts\\python.exe demo_documents_brightmed\\practice_copy.py

`bmp` is only read. Every start makes a fresh copy, so each rehearsal begins from the same point. BrightMed's records that were loaded twice are
archived in the copy. Sign in with your usual users. Stop it with Ctrl+C."""
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from shutil import copytree
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parents[1]
os.chdir(ROOT)
sys.path.insert(0, str(ROOT))
import psycopg  # noqa: E402
from dotenv import load_dotenv  # noqa: E402

load_dotenv(ROOT / ".env")
COPY, PORT = "bmp_practice", 8020
TWICE = {"share_class": "class_id, nominal_value, description", "capital_snapshot": "share_class_id, financial_year, snapshot_type", "committee": "name", "auditor": "name, account_period_from",
         "government_filing": "form_name, due_date, filing_date", "loan_deposit": "financial_year, borrowing_type", "meeting": "meeting_type_id, committee_id, meeting_number, meeting_date",
         "remuneration": "directorship_id, person_name, financial_year", "s188_related_party_txn": "related_party_name, financial_year, nature_of_txn, transaction_value"}


def at(name: str, db: str):
    return urlparse(os.environ[name].replace("postgresql+psycopg://", "postgresql://"))._replace(path="/" + db)


def tool(name: str) -> str:
    found = sorted(Path("C:/Program Files/PostgreSQL").glob(f"*/bin/{name}.exe"), key=lambda p: int(p.parts[-3]) if p.parts[-3].isdigit() else 0)
    return str(found[-1]) if found else name


def main() -> None:
    admin = at("DATABASE_URL_ADMIN", "postgres")
    source = urlparse(os.environ["DATABASE_URL"]).path.lstrip("/")
    assert source != COPY, "DATABASE_URL already points to the practice copy"
    env = {**os.environ, "PGPASSWORD": unquote(admin.password or ""), "PGHOST": admin.hostname, "PGPORT": str(admin.port or 5432), "PGUSER": unquote(admin.username)}
    print("Copying the database...")
    with psycopg.connect(admin.geturl(), autocommit=True) as c:
        c.execute(f"DROP DATABASE IF EXISTS {COPY} WITH (FORCE)")
        c.execute(f"CREATE DATABASE {COPY} OWNER bmp_owner")
    with tempfile.TemporaryDirectory() as tmp:
        dump = str(Path(tmp) / "copy.dump")
        subprocess.run([tool("pg_dump"), "-Fc", "-f", dump, source], env=env, check=True)
        subprocess.run([tool("pg_restore"), "-d", COPY, dump], env=env, check=True)
    with psycopg.connect(at("DATABASE_URL", COPY).geturl()) as c:                       # database updates that `bmp` has not had yet
        done = {r[0] for r in c.execute("SELECT filename FROM schema_migrations")}
        for f in sorted((ROOT / "db" / "migrations").glob("*.sql")):
            if f.name not in done:
                print("Applying to the copy only:", f.name)
                c.execute(f.read_text(encoding="utf-8"))
                c.execute("INSERT INTO schema_migrations (filename) VALUES (%s)", (f.name,))
        c.execute("SELECT set_config('app.current_user_id', '2', true)")
        company = c.execute("SELECT id FROM core.company WHERE cin = 'L24100MH2010PLC178002'").fetchone()[0]
        for table, same in TWICE.items():
            c.execute(f"UPDATE core.{table} SET is_archived = true, archived_at = now(), archived_by = 2 WHERE id IN (SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY {same} ORDER BY id) AS n "
                      f"FROM core.{table} WHERE company_id = %s AND NOT is_archived) x WHERE n > 1)", (company,))
    files = Path(tempfile.gettempdir()) / "bmp_practice_storage"
    kept = Path(os.environ.get("STORAGE_DIR") or ROOT / "storage")
    if kept.exists():
        copytree(kept, files, dirs_exist_ok=True)
    os.environ.update(STORAGE_DIR=str(files), **{k: at(k, COPY).geturl() for k in os.environ if k.startswith("DATABASE_URL")})
    import uvicorn

    from app.main import create_app
    print(f"\nPractice copy ready: http://127.0.0.1:{PORT}   (Ctrl+C to stop)\n")
    uvicorn.run(create_app(), host="127.0.0.1", port=PORT, log_level="warning")


if __name__ == "__main__":
    main()
