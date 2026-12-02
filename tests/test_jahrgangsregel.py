"""Regel 2: Eine Nummer ist über Jahrgang J-1, J und J+1 nur einmal vergeben."""
import pytest


def test_gleicher_jahrgang_gleiche_nummer_abgelehnt(db):
    db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", 2019)
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({b}, 17);", "Jahrgangsregel")


@pytest.mark.parametrize("jahr", [2018, 2020])
def test_nachbarjahrgang_abgelehnt(db, jahr):
    db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", jahr)
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({b}, 17);", "Jahrgangsregel")


@pytest.mark.parametrize("jahr", [2017, 2021, 2010, 2025])
def test_zwei_jahrgaenge_entfernt_erlaubt(db, jahr):
    db.spieler("Anna", 2019, 17)
    db.spieler("Ben", jahr, 17)


def test_nicht_transitiv(db):
    # 2018 und 2020 dürfen dieselbe Nummer haben, 2019 steht dazwischen und darf sie nicht.
    db.spieler("Alt", 2018, 17)
    db.spieler("Jung", 2020, 17)
    mitte = db.spieler("Mitte", 2019)
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({mitte}, 17);", "Jahrgangsregel")


def test_fehlermeldung_nennt_besitzer(db):
    db.spieler("Anna Muster", 2019, 17)
    b = db.spieler("Ben", 2020)
    err = db.fails(f"insert into spielernummer (spieler_id, nummer) values ({b}, 17);")
    assert "Anna Muster" in err and "2019" in err


def test_verschiedene_nummern_kein_konflikt(db):
    db.spieler("Anna", 2019, 17)
    db.spieler("Ben", 2019, 18)


def test_nur_eine_aktuelle_nummer_pro_spieler(db):
    a = db.spieler("Anna", 2019, 17)
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({a}, 18);", "spielernummer_eine_aktuelle")


def test_nummer_wechseln_behaelt_historie(db):
    a = db.spieler("Anna", 2019, 17)
    db.nummer(a, 18)
    zeilen = db.zeilen(f"select nummer, gueltig_bis is null from spielernummer where spieler_id = {a} order by id;")
    assert zeilen == [["17", "f"], ["18", "t"]]


def test_alte_nummer_nach_wechsel_frei(db):
    a = db.spieler("Anna", 2019, 17)
    db.nummer(a, 18)
    db.spieler("Ben", 2019, 17)


def test_gleiche_nummer_erneut_vergeben_ist_kein_selbstkonflikt(db):
    a = db.spieler("Anna", 2019, 17)
    db.nummer(a, 17)


def test_wechsel_mit_konflikt_laesst_alte_nummer_unveraendert(db):
    a = db.spieler("Anna", 2019, 17)
    db.spieler("Ben", 2019, 18)
    db.fails(f"select nummer_vergeben({a}, 18);", "Jahrgangsregel")
    assert db.val(f"select nummer from spielernummer where spieler_id = {a} and gueltig_bis is null;") == "17"
    assert db.val(f"select count(*) from spielernummer where spieler_id = {a};") == "1"


def test_austritt_gibt_nummer_frei_historie_bleibt(db):
    a = db.spieler("Anna", 2019, 17)
    db.run(f"update spieler set aktiv = false where id = {a};")
    db.spieler("Ben", 2019, 17)
    assert db.val(f"select count(*) from spielernummer where spieler_id = {a} and gueltig_bis is not null;") == "1"
    assert db.val(f"select count(*) from spielernummer where spieler_id = {a} and gueltig_bis is null;") == "0"


def test_geburtsjahr_korrektur_mit_konflikt_abgelehnt(db):
    db.spieler("Anna", 2019, 5)
    b = db.spieler("Ben", 2021, 5)
    db.fails(f"update spieler set geburtsjahr = 2020 where id = {b};", "Jahrgangsregel")
    assert db.val(f"select geburtsjahr from spieler where id = {b};") == "2021"


def test_geburtsjahr_korrektur_ohne_konflikt_erlaubt(db):
    db.spieler("Anna", 2019, 5)
    b = db.spieler("Ben", 2021, 5)
    db.run(f"update spieler set geburtsjahr = 2022 where id = {b};")
