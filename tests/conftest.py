"""Test-Infrastruktur: startet einen temporären PostgreSQL-Cluster, legt das Schema
einmal als Template an und gibt jedem Test eine frische Datenbank.

Läuft ohne zusätzliche Python-Pakete (nur pytest + psql/postgres-Binaries).
"""
import glob
import itertools
import os
import pathlib
import shutil
import subprocess
import tempfile

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIGRATIONS = sorted((ROOT / "db" / "migrations").glob("*.sql"))
SEED = ROOT / "db" / "seed.sql"
STUB = ROOT / "tests" / "supabase_stub.sql"

SAISON = 2026


def _pg_bin() -> pathlib.Path:
    kandidaten = sorted(glob.glob("/usr/lib/postgresql/*/bin"))
    if not kandidaten:
        pytest.exit("Keine PostgreSQL-Binaries unter /usr/lib/postgresql gefunden", 2)
    return pathlib.Path(kandidaten[-1])


PGBIN = _pg_bin()


def _als_postgres(cmd: list[str]) -> list[str]:
    """Der Server darf nicht als root laufen."""
    if os.geteuid() == 0:
        return ["runuser", "-u", "postgres", "--"] + cmd
    return cmd


class Fehler(Exception):
    pass


class Db:
    """Dünner Wrapper um psql."""

    def __init__(self, sockdir: str, name: str):
        self.sockdir = sockdir
        self.name = name

    def _psql(self, sql: str):
        return subprocess.run(
            [str(PGBIN / "psql"), "-X", "-q", "-A", "-t", "-F", "|",
             "-v", "ON_ERROR_STOP=1",
             "-h", self.sockdir, "-U", "postgres", "-d", self.name, "-f", "-"],
            input=sql, capture_output=True, text=True,
        )

    def popen(self, sql: str) -> subprocess.Popen:
        """Startet psql im Hintergrund und sendet das SQL sofort. Ergebnis mit abwarten()."""
        p = subprocess.Popen(
            [str(PGBIN / "psql"), "-X", "-q", "-A", "-t", "-F", "|",
             "-v", "ON_ERROR_STOP=1",
             "-h", self.sockdir, "-U", "postgres", "-d", self.name, "-f", "-"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
        )
        p.stdin.write(sql)
        p.stdin.close()
        return p

    @staticmethod
    def abwarten(p: subprocess.Popen, timeout: float = 20) -> tuple[str, str]:
        p.wait(timeout=timeout)
        return p.stdout.read(), p.stderr.read()

    def run(self, sql: str) -> str:
        """Führt SQL aus und erwartet Erfolg. Gibt stdout zurück."""
        r = self._psql(sql)
        if r.returncode != 0:
            raise Fehler(f"SQL fehlgeschlagen:\n{sql}\n--\n{r.stderr}")
        return r.stdout.strip()

    def val(self, sql: str) -> str:
        return self.run(sql)

    def zeilen(self, sql: str) -> list[list[str]]:
        out = self.run(sql)
        return [z.split("|") for z in out.splitlines()] if out else []

    def fails(self, sql: str, enthaelt: str | None = None) -> str:
        """Erwartet einen Fehler; prüft optional den Meldungstext."""
        r = self._psql(sql)
        assert r.returncode != 0, f"SQL hätte fehlschlagen müssen:\n{sql}\nstdout: {r.stdout}"
        if enthaelt is not None:
            assert enthaelt in r.stderr, f"'{enthaelt}' nicht in Fehlermeldung:\n{r.stderr}"
        return r.stderr

    # --- Komfortfunktionen für Testdaten --------------------------------

    def spieler(self, name: str, jahr: int, nummer: int | None = None, position: str | None = None) -> int:
        pos = f"'{position}'" if position else "null"
        sid = int(self.val(
            f"insert into spieler (name, geburtsjahr, spielposition) values ('{name}', {jahr}, {pos}) returning id;"))
        if nummer is not None:
            self.run(f"insert into spielernummer (spieler_id, nummer) values ({sid}, {nummer});")
        return sid

    def nummer(self, spieler_id: int, nummer: int):
        self.run(f"select nummer_vergeben({spieler_id}, {nummer});")

    def kader_sql(self, spieler_id: int, mannschaft: str, saison: int = SAISON,
                  art: str = "spielberechtigt") -> str:
        return (f"insert into kader (spieler_id, mannschaft_id, saison, art) values "
                f"({spieler_id}, (select id from mannschaft where name = '{mannschaft}'), "
                f"{saison}, '{art}');")

    def kader(self, spieler_id: int, mannschaft: str, saison: int = SAISON,
              art: str = "spielberechtigt"):
        self.run(self.kader_sql(spieler_id, mannschaft, saison, art))

    def reserve_sql(self, mannschaft: str, nummer: int, saison: int = SAISON) -> str:
        return (f"insert into reserve (mannschaft_id, saison, nummer) values "
                f"((select id from mannschaft where name = '{mannschaft}'), {saison}, {nummer});")

    def reserve(self, mannschaft: str, nummer: int, saison: int = SAISON):
        self.run(self.reserve_sql(mannschaft, nummer, saison))

    def mid(self, mannschaft: str) -> int:
        return int(self.val(f"select id from mannschaft where name = '{mannschaft}';"))

    # --- Nutzer und Rollen (Supabase-Stub) ------------------------------

    def nutzer(self, email: str, rolle: str = "keine") -> str:
        """Legt einen Auth-Nutzer an (der Trigger erzeugt das Profil) und setzt die Rolle."""
        uid = self.val(f"insert into auth.users (email) values ('{email}') returning id;")
        if rolle != "keine":
            self.run(f"update public.profil set rolle = '{rolle}' where id = '{uid}';")
        return uid

    @staticmethod
    def _als_sql(nutzer: str | None, sql: str) -> str:
        if nutzer is None:
            return "set role anon;\n" + sql
        return f"set role authenticated;\nset request.jwt.claim.sub = '{nutzer}';\n" + sql

    def als(self, nutzer: str | None, sql: str) -> str:
        """Führt SQL als angemeldeter Nutzer aus (None = nicht angemeldet / anon)."""
        return self.run(self._als_sql(nutzer, sql))

    def als_fails(self, nutzer: str | None, sql: str, enthaelt: str | None = None) -> str:
        return self.fails(self._als_sql(nutzer, sql), enthaelt)


@pytest.fixture(scope="session")
def cluster():
    basis = tempfile.mkdtemp(prefix="rueckennummern-pg-")
    if os.geteuid() == 0:
        shutil.chown(basis, "postgres", "postgres")
    daten = os.path.join(basis, "data")
    sock = os.path.join(basis, "sock")
    os.mkdir(sock)
    if os.geteuid() == 0:
        shutil.chown(sock, "postgres", "postgres")

    subprocess.run(_als_postgres([str(PGBIN / "initdb"), "-D", daten, "-U", "postgres",
                                  "--auth=trust", "-E", "UTF8", "--locale=C.UTF-8"]),
                   check=True, capture_output=True)
    subprocess.run(_als_postgres([str(PGBIN / "pg_ctl"), "-D", daten, "-w", "-l",
                                  os.path.join(basis, "pg.log"), "-o",
                                  f"-c listen_addresses='' -c unix_socket_directories={sock} "
                                  f"-c fsync=off -c synchronous_commit=off -c full_page_writes=off",
                                  "start"]),
                   check=True, capture_output=True)

    def psql(db, sql=None, datei=None):
        cmd = [str(PGBIN / "psql"), "-X", "-q", "-v", "ON_ERROR_STOP=1",
               "-h", sock, "-U", "postgres", "-d", db]
        cmd += ["-f", str(datei)] if datei else ["-c", sql]
        subprocess.run(cmd, check=True, capture_output=True, text=True)

    # Supabase-Rollen (clusterweit) und Schema auth als Stub
    psql("postgres", "create role anon nologin; create role authenticated nologin; "
                     "create role service_role nologin bypassrls;")
    psql("postgres", "create database vorlage")
    psql("vorlage", datei=STUB)
    for m in MIGRATIONS:
        psql("vorlage", datei=m)
    psql("vorlage", datei=SEED)
    psql("vorlage", f"update einstellung set aktuelle_saison = {SAISON}")

    yield sock

    subprocess.run(_als_postgres([str(PGBIN / "pg_ctl"), "-D", daten, "-m", "immediate", "stop"]),
                   capture_output=True)
    shutil.rmtree(basis, ignore_errors=True)


_zaehler = itertools.count(1)


@pytest.fixture
def db(cluster):
    name = f"t{next(_zaehler)}"
    subprocess.run([str(PGBIN / "createdb"), "-h", cluster, "-U", "postgres",
                    "-T", "vorlage", name], check=True, capture_output=True)
    yield Db(cluster, name)
    subprocess.run([str(PGBIN / "dropdb"), "-h", cluster, "-U", "postgres", "--force", name],
                   capture_output=True)
