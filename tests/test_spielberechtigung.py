"""Regel 4: Altersgrenze (Jahrgang >= Saison - x + 1) und maximal +1 Stufe hochspielen.

Saison 2026/27. Älteste erlaubte Jahrgänge:
U7 2020, U8 2019, U9 2018, U10 2017, U12 2015, U14 2013, U16 2011.
"""
import pytest

# (Jahrgang, Mannschaft, erlaubt?)
FAELLE = [
    # 2020: eigene Klasse U7, +1 = U8
    (2020, "U7", True), (2020, "U8", True), (2020, "U9", False),
    # 2021: eigene Klasse U7 (jünger als U7-Grenze), +1 = U8
    (2021, "U7", True), (2021, "U8", True), (2021, "U9", False),
    # 2019: eigene Klasse U8, U7 ist zu alt, +1 = U9
    (2019, "U7", False), (2019, "U8", True), (2019, "U9", True), (2019, "U10", False),
    # 2018: eigene Klasse U9
    (2018, "U8", False), (2018, "U9", True), (2018, "U10", True), (2018, "U12", False),
    # 2017: eigene Klasse U10, +1 = U12 (Stufen zählen nach Mannschaftsliste, nicht nach x)
    (2017, "U9", False), (2017, "U10", True), (2017, "U12", True), (2017, "U14", False),
    # 2016: eigene Klasse U12
    (2016, "U10", False), (2016, "U12", True), (2016, "U14", True), (2016, "U16", False),
    # Ältester Jahrgang der Liste
    (2011, "U16", True), (2010, "U16", False),
]


@pytest.mark.parametrize("jahr,mannschaft,erlaubt", FAELLE)
def test_spielberechtigung_saison_2026(db, jahr, mannschaft, erlaubt):
    sid = db.spieler("Test", jahr)
    if erlaubt:
        db.kader(sid, mannschaft)
    else:
        db.fails(db.kader_sql(sid, mannschaft), "Spielberechtigung")


def test_meldung_zu_alt_nennt_aeltesten_jahrgang(db):
    sid = db.spieler("Anna", 2019)
    err = db.fails(db.kader_sql(sid, "U7"))
    assert "zu alt" in err and "2020" in err and "U7" in err


def test_meldung_zu_weit_hoch_nennt_eigene_klasse(db):
    sid = db.spieler("Ben", 2020)
    err = db.fails(db.kader_sql(sid, "U9"))
    assert "U7" in err and "U9" in err


def test_max_hochspielen_zwei(db):
    db.run("update einstellung set max_hochspielen = 2;")
    sid = db.spieler("Ben", 2020)
    db.kader(sid, "U9")
    sid2 = db.spieler("Cleo", 2020)
    db.fails(db.kader_sql(sid2, "U10"), "Spielberechtigung")


def test_max_hochspielen_null_nur_eigene_klasse(db):
    db.run("update einstellung set max_hochspielen = 0;")
    sid = db.spieler("Ben", 2020)
    db.fails(db.kader_sql(sid, "U8"), "Spielberechtigung")
    db.kader(sid, "U7")


def test_saisonwechsel_verschiebt_grenzen(db):
    # In Saison 2027 ist Jahrgang 2019 acht Jahre alt: U8 zu alt, eigene Klasse U9.
    sid = db.spieler("Anna", 2019)
    db.fails(db.kader_sql(sid, "U8", saison=2027), "zu alt")
    db.kader(sid, "U9", saison=2027)


def test_spieler_in_zwei_mannschaften_gleichzeitig(db):
    sid = db.spieler("Ben", 2020)
    db.kader(sid, "U7")
    db.kader(sid, "U8")


def test_geburtsjahr_korrektur_macht_spieler_zu_alt(db):
    sid = db.spieler("Ben", 2020)
    db.kader(sid, "U7")
    db.fails(f"update spieler set geburtsjahr = 2019 where id = {sid};", "Spielberechtigung")
    assert db.val(f"select geburtsjahr from spieler where id = {sid};") == "2020"


def test_spieler_ohne_passende_mannschaft_zu_alt(db):
    sid = db.spieler("Opa", 2005)
    db.fails(db.kader_sql(sid, "U16"), "zu alt")
