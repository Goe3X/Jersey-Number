"""Regel 3: In einer Mannschaft und Saison ist jede Nummer nur einmal vergeben
(spielberechtigte Spieler und Reserven)."""


def test_hochgespielter_spieler_kollidiert_mit_kaderkollege(db):
    # 2019 und 2021 sind zwei Jahrgänge auseinander (Jahrgangsregel erlaubt dieselbe Nummer),
    # stehen aber in der U8 zusammen auf dem Eis.
    a = db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", 2021, 17)
    db.kader(a, "U8")
    err = db.fails(db.kader_sql(b, "U8"), "Mannschaftsregel")
    assert "Anna" in err and "Ben" in err and "U8" in err and "2026/27" in err


def test_gleiche_nummer_in_verschiedenen_mannschaften_erlaubt(db):
    a = db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", 2021, 17)
    db.kader(a, "U8")
    db.kader(b, "U7")


def test_gleiche_nummer_in_verschiedenen_saisons_erlaubt(db):
    a = db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", 2021, 17)
    db.kader(a, "U9", saison=2027)
    db.kader(b, "U8", saison=2027)  # andere Mannschaft, aber beide Saison 2027
    c = db.spieler("Cleo", 2023, 17)
    db.kader(c, "U7", saison=2028)


def test_zukuenftige_saison_wird_geprueft(db):
    # Saison 2027: 2020 hat die eigene Klasse U8, 2022 die eigene Klasse U7 und spielt hoch.
    a = db.spieler("Anna", 2020, 17)
    b = db.spieler("Ben", 2022, 17)
    db.kader(a, "U8", saison=2027)
    db.fails(db.kader_sql(b, "U8", saison=2027), "Mannschaftsregel")


def test_vergangene_saison_wird_nicht_geprueft(db):
    # Abgeschlossene Saisons sind eingefroren; ihre Kader werden nicht mehr validiert.
    a = db.spieler("Anna", 2018, 17)
    b = db.spieler("Ben", 2020, 17)
    db.kader(a, "U8", saison=2025)
    db.kader(b, "U8", saison=2025)


def test_reserve_blockiert_spielernummer_im_team(db):
    db.reserve("U8", 17)
    a = db.spieler("Anna", 2019, 17)
    err = db.fails(db.kader_sql(a, "U8"), "Mannschaftsregel")
    assert "Reserve" in err


def test_reserve_auf_vergebene_nummer_abgelehnt(db):
    a = db.spieler("Anna", 2019, 17)
    db.kader(a, "U8")
    db.fails(db.reserve_sql("U8", 17), "Mannschaftsregel")


def test_reserve_doppelt_abgelehnt(db):
    db.reserve("U8", 17)
    db.fails(db.reserve_sql("U8", 17), "Mannschaftsregel")


def test_reserve_wirkt_nur_in_eigener_mannschaft(db):
    db.reserve("U8", 40)
    # Reserve hat keinen Jahrgang: Die Nummer ist für jeden Jahrgang vergebbar ...
    a = db.spieler("Anna", 2019, 40)
    db.kader(a, "U9")          # ... und auch in anderen Mannschaften erlaubt.
    # Im Vorschlag fehlt sie nur, wenn die Mannschaft angegeben ist.
    u8 = db.mid("U8")
    mit = [int(z[0]) for z in db.zeilen(f"select * from freie_nummern(2021, {u8}, 2026);")]
    ohne = [int(z[0]) for z in db.zeilen("select * from freie_nummern(2021);")]
    assert 40 not in mit and 40 in ohne


def test_reserve_gleiche_nummer_in_anderer_mannschaft_oder_saison_erlaubt(db):
    db.reserve("U8", 17)
    db.reserve("U9", 17)
    db.reserve("U8", 17, saison=2027)


def test_nummernwechsel_mit_kollision_im_team_abgelehnt(db):
    a = db.spieler("Anna", 2019, 5)
    b = db.spieler("Ben", 2021, 6)
    db.kader(a, "U8")
    db.kader(b, "U8")
    db.fails(f"select nummer_vergeben({b}, 5);", "Mannschaftsregel")
    assert db.val(f"select nummer from spielernummer where spieler_id = {b} and gueltig_bis is null;") == "6"


def test_nummernwechsel_ohne_kollision_erlaubt(db):
    a = db.spieler("Anna", 2019, 5)
    b = db.spieler("Ben", 2021, 6)
    db.kader(a, "U8")
    db.kader(b, "U8")
    db.nummer(b, 7)


def test_austritt_gibt_nummer_im_team_frei(db):
    a = db.spieler("Anna", 2019, 17)
    db.kader(a, "U8")
    db.run(f"update spieler set aktiv = false where id = {a};")
    db.reserve("U8", 17)


def test_spieler_ohne_nummer_im_kader_erlaubt(db):
    a = db.spieler("Anna", 2019)
    db.kader(a, "U8")
