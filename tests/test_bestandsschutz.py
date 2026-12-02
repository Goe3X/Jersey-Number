"""Altfehler im Bestand: erfassen (nur Admin), weiterarbeiten, auflösen, nichts Neues zulassen."""
import pytest

SAISON = 2026


@pytest.fixture
def admin(db):
    return db.nutzer("admin@verein.at", "admin")


@pytest.fixture
def office(db):
    return db.nutzer("office@verein.at", "office")


def bestand_nummer(db, admin, sid, nummer):
    db.als(admin, f"select bestand_nummer_setzen({sid}, {nummer});")


def bestand_kader(db, admin, sid, mannschaft, art="spielberechtigt", saison=SAISON):
    db.als(admin, f"select bestand_kader({sid}, {db.mid(mannschaft)}, {saison}, '{art}');")


# --- Erfassen ------------------------------------------------------------

def test_admin_kann_jahrgangskonflikt_erfassen(db, admin):
    a = db.spieler("Anna", 2019)
    b = db.spieler("Ben", 2020)
    bestand_nummer(db, admin, a, 17)
    bestand_nummer(db, admin, b, 17)
    assert db.val("select count(*) from spielernummer where nummer = 17 and gueltig_bis is null;") == "2"


def test_admin_kann_mannschaftskonflikt_und_zu_alt_erfassen(db, admin):
    a = db.spieler("Anna", 2019, 17)
    c = db.spieler("Carl", 2021, 17)
    alt = db.spieler("Alt", 2015, 5)
    bestand_kader(db, admin, a, "U8")
    bestand_kader(db, admin, c, "U8")      # gleiche Nummer im Kader
    bestand_kader(db, admin, alt, "U8")    # zu alt
    assert db.val(f"select count(*) from kader where mannschaft_id = {db.mid('U8')};") == "3"


def test_admin_kann_reservekonflikt_erfassen(db, admin):
    a = db.spieler("Anna", 2019, 17)
    bestand_kader(db, admin, a, "U8")
    db.als(admin, f"select bestand_reserve({db.mid('U8')}, {SAISON}, 17, 'Altlast');")


@pytest.mark.parametrize("rolle", ["office", "lesen", "keine"])
def test_nur_admin_darf_bestand_erfassen(db, rolle):
    u = db.nutzer(f"{rolle}@verein.at", rolle)
    s = db.spieler("Anna", 2019)
    db.als_fails(u, f"select bestand_nummer_setzen({s}, 17);", "Admin")
    db.als_fails(u, f"select bestand_kader({s}, {db.mid('U8')}, {SAISON}, 'spielberechtigt');", "Admin")
    db.als_fails(u, f"select bestand_reserve({db.mid('U8')}, {SAISON}, 17);", "Admin")


def test_office_kann_den_bestandsmodus_nicht_selbst_einschalten(db, office):
    db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", 2020)
    db.als_fails(office,
                 f"begin; select set_config('rn.bestand', 'on', true);"
                 f"insert into spielernummer (spieler_id, nummer) values ({b}, 17); commit;",
                 "Jahrgangsregel")


def test_bestandsmodus_endet_mit_dem_aufruf(db, admin):
    a = db.spieler("Anna", 2019)
    b = db.spieler("Ben", 2020)
    bestand_nummer(db, admin, a, 17)
    # Im selben Verbindungsaufbau danach normal: neuer Konflikt wird abgelehnt
    db.als_fails(admin,
                 f"begin; select bestand_nummer_setzen({a}, 17);"
                 f"insert into spielernummer (spieler_id, nummer) values ({b}, 17); commit;",
                 "Jahrgangsregel")


# --- Weiterarbeiten ------------------------------------------------------

@pytest.fixture
def altlast(db, admin):
    """Anna (2019) und Ben (2020) haben beide die 17 (Jahrgangskonflikt)."""
    a = db.spieler("Anna", 2019)
    b = db.spieler("Ben", 2020)
    bestand_nummer(db, admin, a, 17)
    bestand_nummer(db, admin, b, 17)
    return a, b


def test_neuer_konflikt_bleibt_verboten(db, altlast):
    c = db.spieler("Carl", 2021)
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({c}, 17);", "Jahrgangsregel")


def test_andere_nummern_sind_nicht_blockiert(db, altlast):
    a, b = altlast
    db.kader(a, "U8")
    c = db.spieler("Carl", 2020, 18)
    db.kader(c, "U8")
    db.run(f"update spieler set name = 'Anna M.' where id = {a};")


def test_konflikt_aufloesen_durch_neue_nummer(db, altlast):
    a, b = altlast
    db.nummer(b, 18)
    assert db.val(f"select nummer from spielernummer where spieler_id = {b} and gueltig_bis is null;") == "18"


def test_aufloesen_auf_wieder_belegte_nummer_abgelehnt(db, altlast):
    a, b = altlast
    db.spieler("Dora", 2020, 18)
    db.fails(f"select nummer_vergeben({b}, 18);", "Jahrgangsregel")
    # alte Nummer bleibt erhalten
    assert db.val(f"select nummer from spielernummer where spieler_id = {b} and gueltig_bis is null;") == "17"


@pytest.fixture
def team_altlast(db, admin):
    """Anna (2019, 17) und Carl (2021, 17) stehen beide in der U8 mit der 17."""
    a = db.spieler("Anna", 2019, 17)
    c = db.spieler("Carl", 2021, 17)
    bestand_kader(db, admin, a, "U8")
    bestand_kader(db, admin, c, "U8")
    return a, c


def test_weiterer_spieler_im_kader_trotz_altlast(db, team_altlast):
    d = db.spieler("Dora", 2020, 30)
    db.kader(d, "U8")


def test_reserve_anderer_nummer_trotz_altlast(db, team_altlast):
    db.reserve("U8", 40)


def test_dritter_mit_derselben_nummer_abgelehnt(db, team_altlast):
    e = db.spieler("Emil", 2023, 17)   # Jahrgang weit weg, Nummer erlaubt
    db.fails(db.kader_sql(e, "U8"), "Mannschaftsregel")


def test_reserve_mit_belegter_nummer_abgelehnt(db, team_altlast):
    db.fails(db.reserve_sql("U8", 17), "Mannschaftsregel")


def test_unveraenderte_zeile_wird_nicht_beanstandet(db, team_altlast):
    a, _ = team_altlast
    db.run(f"update kader set saison = saison where spieler_id = {a};")
    db.run(f"update kader set art = art where spieler_id = {a};")


def test_konflikt_aufloesen_durch_neue_nummer_im_team(db, team_altlast):
    _, c = team_altlast
    db.nummer(c, 18)
    assert db.val(f"select count(*) from kader k join spielernummer sn on sn.spieler_id = k.spieler_id "
                  f"and sn.gueltig_bis is null where sn.nummer = 17 and k.mannschaft_id = {db.mid('U8')};") == "1"


def test_aufloesen_auf_nummer_mit_neuem_teamkonflikt_abgelehnt(db, team_altlast):
    _, c = team_altlast
    d = db.spieler("Dora", 2023, 18)    # Jahrgang weit weg: Jahrgangsregel greift nicht
    db.kader(d, "U8")
    db.fails(f"select nummer_vergeben({c}, 18);", "Mannschaftsregel")


def test_wechsel_der_art_in_den_konflikt_abgelehnt(db, team_altlast):
    # Training -> spielberechtigt erzeugt einen neuen Konflikt und bleibt verboten
    e = db.spieler("Emil", 2023, 17)
    db.kader(e, "U8", art="training")
    db.fails(f"update kader set art = 'spielberechtigt' where spieler_id = {e};", "Mannschaftsregel")


# --- Korrektur des Geburtsjahrs -----------------------------------------

def test_geburtsjahr_korrektur_darf_an_altlast_nicht_scheitern(db, altlast):
    _, b = altlast
    db.run(f"update spieler set geburtsjahr = 2022 where id = {b};")   # beseitigt den Konflikt


def test_geburtsjahr_bleibt_im_konflikt_ist_erlaubt(db, altlast):
    _, b = altlast
    db.run(f"update spieler set geburtsjahr = 2019 where id = {b};")   # Konflikt besteht schon


def test_geburtsjahr_aenderung_mit_neuem_konflikt_abgelehnt(db, altlast):
    _, b = altlast
    db.spieler("Carl", 2023, 17)
    db.fails(f"update spieler set geburtsjahr = 2022 where id = {b};", "Jahrgangsregel")


def test_zu_alt_im_kader_korrigierbar_neu_zu_alt_nicht(db, admin):
    alt = db.spieler("Alt", 2015, 5)
    jung = db.spieler("Jung", 2019, 6)
    bestand_kader(db, admin, alt, "U8")
    bestand_kader(db, admin, jung, "U8")
    db.run(f"update spieler set geburtsjahr = 2014 where id = {alt};")   # war schon zu alt
    db.run(f"update spieler set geburtsjahr = 2019 where id = {alt};")   # Korrektur
    db.fails(f"update spieler set geburtsjahr = 2015 where id = {jung};", "Spielberechtigung")


# --- Auswirkungen auf Saisonen -------------------------------------------

def test_altlast_wird_nicht_in_neue_saison_uebernommen(db, team_altlast):
    # Carl (2021) und Emil (2023) mit gleicher Nummer: im Folgejahr nur einer von beiden möglich
    _, c = team_altlast
    e = db.spieler("Emil", 2023, 17)
    db.kader(c, "U8", saison=SAISON + 1)
    db.fails(db.kader_sql(e, "U8", saison=SAISON + 1), "Mannschaftsregel")
