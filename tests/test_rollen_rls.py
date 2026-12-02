"""Rollen (keine/lesen/office/admin), Zugriffsregeln (RLS), Rechte und Änderungsprotokoll."""
import pytest

TABELLEN = ["mannschaft", "einstellung", "spieler", "spielernummer", "kader", "reserve",
            "profil", "protokoll"]


@pytest.fixture
def n(db):
    """Vier Nutzer, je eine Rolle, plus ein Spieler mit Nummer und Kader als Testdaten."""
    class N:
        pass
    x = N()
    x.keine = db.nutzer("keine@verein.at")
    x.lesen = db.nutzer("lesen@verein.at", "lesen")
    x.office = db.nutzer("office@verein.at", "office")
    x.admin = db.nutzer("admin@verein.at", "admin")
    x.sid = db.spieler("Anna", 2019, 17)
    db.kader(x.sid, "U8")
    db.reserve("U8", 40)
    return x


# --- Profil und Standardrolle -----------------------------------------------

def test_neuer_nutzer_bekommt_profil_ohne_rechte(db):
    uid = db.nutzer("neu@verein.at")
    assert db.zeilen(f"select email, rolle from public.profil where id = '{uid}';") == [["neu@verein.at", "keine"]]


# --- Nicht angemeldet (anon) ------------------------------------------------

@pytest.mark.parametrize("tabelle", TABELLEN)
def test_anon_hat_keinen_tabellenzugriff(db, tabelle):
    db.als_fails(None, f"select * from public.{tabelle};", "permission denied")


def test_anon_kann_funktionen_nicht_aufrufen(db):
    db.als_fails(None, "select public.freie_nummern(2019);", "permission denied")
    db.als_fails(None, "select public.nummer_vergeben(1, 5);", "permission denied")


# --- Rolle "keine" ----------------------------------------------------------

@pytest.mark.parametrize("tabelle", ["mannschaft", "einstellung", "spieler", "spielernummer",
                                     "kader", "reserve", "protokoll"])
def test_keine_sieht_keine_zeilen(db, n, tabelle):
    assert db.als(n.keine, f"select count(*) from public.{tabelle};") == "0"


def test_keine_sieht_nur_eigenes_profil(db, n):
    assert db.als(n.keine, "select count(*) from public.profil;") == "1"


def test_keine_kann_nicht_schreiben(db, n):
    db.als_fails(n.keine, "insert into public.spieler (name, geburtsjahr) values ('X', 2019);",
                 "row-level security")


# --- Rolle "lesen" ----------------------------------------------------------

@pytest.mark.parametrize("tabelle", ["mannschaft", "einstellung", "spieler", "spielernummer",
                                     "kader", "reserve"])
def test_lesen_sieht_daten(db, n, tabelle):
    assert int(db.als(n.lesen, f"select count(*) from public.{tabelle};")) >= 1


def test_lesen_sieht_protokoll_nicht(db, n):
    db.als(n.office, "insert into public.spieler (name, geburtsjahr) values ('Log', 2019);")
    assert db.als(n.lesen, "select count(*) from public.protokoll;") == "0"


def test_lesen_kann_nicht_schreiben(db, n):
    db.als_fails(n.lesen, "insert into public.spieler (name, geburtsjahr) values ('X', 2019);",
                 "row-level security")
    db.als_fails(n.lesen, "insert into public.reserve (mannschaft_id, saison, nummer) "
                          f"values ({db.mid('U9')}, 2026, 5);", "row-level security")
    db.als(n.lesen, "update public.spieler set name = 'Hacker';")           # 0 Zeilen betroffen
    db.als(n.lesen, "delete from public.spieler;")
    assert db.val(f"select name from public.spieler where id = {n.sid};") == "Anna"


def test_lesen_kann_nummer_nicht_vergeben(db, n):
    db.als_fails(n.lesen, f"select public.nummer_vergeben({n.sid}, 18);", "row-level security")
    assert db.val(f"select nummer from public.spielernummer where spieler_id = {n.sid} and gueltig_bis is null;") == "17"


def test_lesen_darf_nummernvorschlag_abrufen(db, n):
    frei = db.als(n.lesen, "select count(*) from public.freie_nummern(2019);")
    assert int(frei) > 0


# --- Rolle "office": Regeln gelten auch über die Rolle ----------------------

def test_office_kann_spieler_nummer_kader_reserve_anlegen(db, n):
    sid = db.als(n.office, "insert into public.spieler (name, geburtsjahr) values ('Ben', 2021) returning id;")
    db.als(n.office, f"insert into public.spielernummer (spieler_id, nummer) values ({sid}, 5);")
    db.als(n.office, f"insert into public.kader (spieler_id, mannschaft_id, saison) "
                     f"values ({sid}, {db.mid('U8')}, 2026);")
    db.als(n.office, f"insert into public.reserve (mannschaft_id, saison, nummer) values ({db.mid('U8')}, 2026, 41);")


def test_office_jahrgangsregel_greift(db, n):
    sid = db.als(n.office, "insert into public.spieler (name, geburtsjahr) values ('Ben', 2020) returning id;")
    db.als_fails(n.office, f"insert into public.spielernummer (spieler_id, nummer) values ({sid}, 17);",
                 "Jahrgangsregel")


def test_office_mannschaftsregel_und_reserve_greifen(db, n):
    sid = db.als(n.office, "insert into public.spieler (name, geburtsjahr) values ('Ben', 2021) returning id;")
    db.als(n.office, f"insert into public.spielernummer (spieler_id, nummer) values ({sid}, 17);")
    db.als_fails(n.office, f"insert into public.kader (spieler_id, mannschaft_id, saison) "
                           f"values ({sid}, {db.mid('U8')}, 2026);", "Mannschaftsregel")
    db.als_fails(n.office, f"insert into public.reserve (mannschaft_id, saison, nummer) "
                           f"values ({db.mid('U8')}, 2026, 17);", "Mannschaftsregel")


def test_office_nummer_vergeben_und_austritt(db, n):
    db.als(n.office, f"select public.nummer_vergeben({n.sid}, 18);")
    assert db.val(f"select nummer from public.spielernummer where spieler_id = {n.sid} and gueltig_bis is null;") == "18"
    db.als(n.office, f"update public.spieler set aktiv = false where id = {n.sid};")
    assert db.val(f"select count(*) from public.spielernummer where spieler_id = {n.sid} and gueltig_bis is null;") == "0"


def test_office_darf_reserve_und_kader_loeschen(db, n):
    db.als(n.office, "delete from public.reserve;")
    db.als(n.office, "delete from public.kader;")
    assert db.val("select count(*) from public.reserve;") == "0"
    assert db.val("select count(*) from public.kader;") == "0"


def test_office_darf_spieler_nicht_loeschen(db, n):
    db.als(n.office, f"delete from public.spieler where id = {n.sid};")
    db.als(n.office, f"delete from public.spielernummer where spieler_id = {n.sid};")
    assert db.val(f"select count(*) from public.spieler where id = {n.sid};") == "1"
    assert db.val(f"select count(*) from public.spielernummer where spieler_id = {n.sid};") == "1"


def test_office_darf_keine_admin_dinge(db, n):
    db.als_fails(n.office, "insert into public.mannschaft (name, x) values ('U11', 11);", "row-level security")
    db.als("%s" % n.office, "update public.einstellung set max_hochspielen = 5;")
    assert db.val("select max_hochspielen from public.einstellung;") == "1"
    db.als(n.office, f"update public.mannschaft set x = 20 where name = 'U7';")
    assert db.val("select x from public.mannschaft where name = 'U7';") == "7"


def test_office_kann_sich_nicht_selbst_zum_admin_machen(db, n):
    db.als(n.office, f"update public.profil set rolle = 'admin' where id = '{n.office}';")
    assert db.val(f"select rolle from public.profil where id = '{n.office}';") == "office"


def test_lesen_kann_sich_nicht_selbst_befoerdern(db, n):
    db.als(n.lesen, f"update public.profil set rolle = 'admin' where id = '{n.lesen}';")
    assert db.val(f"select rolle from public.profil where id = '{n.lesen}';") == "lesen"


def test_office_sieht_protokoll(db, n):
    db.als(n.office, "insert into public.spieler (name, geburtsjahr) values ('Ben', 2021);")
    assert int(db.als(n.office, "select count(*) from public.protokoll;")) >= 1


def test_office_sieht_nur_eigenes_profil(db, n):
    assert db.als(n.office, "select count(*) from public.profil;") == "1"


# --- Rolle "admin" ----------------------------------------------------------

def test_admin_sieht_alle_profile_und_vergibt_rollen(db, n):
    assert db.als(n.admin, "select count(*) from public.profil;") == "4"
    db.als(n.admin, f"update public.profil set rolle = 'office' where id = '{n.keine}';")
    assert db.val(f"select rolle from public.profil where id = '{n.keine}';") == "office"


def test_admin_darf_nur_die_rolle_aendern(db, n):
    db.als_fails(n.admin, f"update public.profil set email = 'x@y.at' where id = '{n.keine}';",
                 "permission denied")


def test_admin_darf_mannschaft_einstellung_und_loeschen(db, n):
    db.als(n.admin, "insert into public.mannschaft (name, x) values ('U11', 11);")
    db.als(n.admin, "update public.einstellung set max_hochspielen = 2;")
    assert db.val("select max_hochspielen from public.einstellung;") == "2"
    db.als(n.admin, f"delete from public.spieler where id = {n.sid};")
    assert db.val(f"select count(*) from public.spieler where id = {n.sid};") == "0"


def test_niemand_loescht_profil_direkt(db, n):
    db.als_fails(n.admin, f"delete from public.profil where id = '{n.keine}';", "permission denied")


# --- Änderungsprotokoll -----------------------------------------------------

def test_protokoll_erfasst_insert_update_delete_mit_nutzer(db, n):
    sid = db.als(n.office, "insert into public.spieler (name, geburtsjahr) values ('Ben', 2021) returning id;")
    db.als(n.office, f"update public.spieler set name = 'Benjamin' where id = {sid};")
    db.als(n.admin, f"delete from public.spieler where id = {sid};")
    zeilen = db.zeilen(
        "select aktion, nutzer_id::text, alt ->> 'name', neu ->> 'name' from public.protokoll "
        f"where tabelle = 'spieler' and datensatz_id = '{sid}' order by id;")
    assert zeilen == [
        ["INSERT", n.office, "", "Ben"],
        ["UPDATE", n.office, "Ben", "Benjamin"],
        ["DELETE", n.admin, "Benjamin", ""],
    ]


def test_protokoll_erfasst_rollenaenderung(db, n):
    db.als(n.admin, f"update public.profil set rolle = 'lesen' where id = '{n.keine}';")
    zeile = db.zeilen("select alt ->> 'rolle', neu ->> 'rolle', nutzer_id::text from public.protokoll "
                      f"where tabelle = 'profil' and datensatz_id = '{n.keine}' and aktion = 'UPDATE';")
    assert zeile == [["keine", "lesen", n.admin]]


def test_protokoll_erfasst_folgeaenderungen_des_austritts(db, n):
    db.als(n.office, f"update public.spieler set aktiv = false where id = {n.sid};")
    assert db.val("select count(*) from public.protokoll where tabelle = 'spielernummer' "
                  f"and aktion = 'UPDATE' and nutzer_id = '{n.office}';") == "1"


@pytest.mark.parametrize("rolle", ["office", "admin"])
def test_protokoll_ist_nicht_beschreibbar(db, n, rolle):
    uid = getattr(n, rolle)
    db.als_fails(uid, "insert into public.protokoll (tabelle, aktion) values ('x', 'y');", "permission denied")
    db.als_fails(uid, "update public.protokoll set aktion = 'x';", "permission denied")
    db.als_fails(uid, "delete from public.protokoll;", "permission denied")


# --- Rechte-Hygiene ---------------------------------------------------------

def test_rls_auf_allen_tabellen_aktiv(db):
    off = db.zeilen("select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace "
                    "where s.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;")
    assert off == []


def test_anon_hat_keine_tabellenrechte(db):
    assert db.zeilen("select table_name, privilege_type from information_schema.role_table_grants "
                     "where grantee = 'anon' and table_schema = 'public';") == []


def test_authenticated_hat_keine_unnoetigen_tabellenrechte(db):
    rechte = {z[0] for z in db.zeilen(
        "select distinct privilege_type from information_schema.role_table_grants "
        "where grantee = 'authenticated' and table_schema = 'public';")}
    assert rechte <= {"SELECT", "INSERT", "UPDATE", "DELETE"}


def test_nur_die_vorgesehenen_public_funktionen_sind_aufrufbar(db):
    aufrufbar = {z[0] for z in db.zeilen(
        "select p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace "
        "where s.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute');")}
    assert aufrufbar == {"nummer_vergeben", "freie_nummern", "bestand_nummer_setzen",
                          "bestand_kader", "bestand_reserve"}


def test_keine_public_funktion_fuer_anon_aufrufbar(db):
    assert db.zeilen(
        "select p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace "
        "where s.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute');") == []


def test_anon_kommt_nicht_an_private_funktionen(db):
    db.als_fails(None, "select private.rolle();", "permission denied")


def test_security_definer_funktionen_haben_festen_search_path(db):
    offen = db.zeilen(
        "select s.nspname || '.' || p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace "
        "where s.nspname in ('public', 'private') and (p.proconfig is null "
        "or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'));")
    assert offen == []
