"""Regel 1: Nummern 1–98, 0 und 99 gesperrt."""
import pytest


@pytest.mark.parametrize("nummer", [0, 99, 100, -1])
def test_spielernummer_ausserhalb_abgelehnt(db, nummer):
    sid = db.spieler("Anna", 2019)
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({sid}, {nummer});",
             "spielernummer_bereich")


@pytest.mark.parametrize("nummer", [1, 98])
def test_spielernummer_grenzen_erlaubt(db, nummer):
    db.spieler("Anna", 2019, nummer, position="G")


@pytest.mark.parametrize("nummer", [0, 99])
def test_reserve_ausserhalb_abgelehnt(db, nummer):
    db.fails(db.reserve_sql("U8", nummer), "reserve_bereich")


def test_reserve_grenzen_erlaubt(db):
    db.reserve("U8", 1)
    db.reserve("U8", 98)


def test_nummer_vergeben_99_abgelehnt_und_alte_bleibt(db):
    sid = db.spieler("Anna", 2019, 5)
    db.fails(f"select nummer_vergeben({sid}, 99);", "spielernummer_bereich")
    assert db.val(f"select nummer from spielernummer where spieler_id = {sid} and gueltig_bis is null;") == "5"
