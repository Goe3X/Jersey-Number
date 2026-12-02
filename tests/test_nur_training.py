"""Regel 5: Art 'training' – keine Alters-/Hochspiel-Prüfung, keine Nummernprüfung im Team."""


def test_aelterer_spieler_darf_in_juengerer_mannschaft_trainieren(db):
    a = db.spieler("Anna", 2019)  # 7 Jahre, in der U7 nicht spielberechtigt
    db.fails(db.kader_sql(a, "U7"), "Spielberechtigung")
    db.kader(a, "U7", art="training")


def test_training_ohne_hochspiel_grenze(db):
    k = db.spieler("Klein", 2025)
    db.kader(k, "U16", art="training")


def test_trainingsspieler_blockiert_teamnummer_nicht(db):
    a = db.spieler("Anna", 2019, 17)   # trainiert nur in der U7 mit
    b = db.spieler("Ben", 2021, 17)    # spielt in der U7
    db.kader(a, "U7", art="training")
    db.kader(b, "U7")


def test_trainingsspieler_blockiert_reserve_nicht(db):
    a = db.spieler("Anna", 2019, 17)
    db.kader(a, "U7", art="training")
    db.reserve("U7", 17)


def test_jahrgangsregel_gilt_trotz_training(db):
    db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", 2020)
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({b}, 17);", "Jahrgangsregel")


def test_wechsel_training_zu_spielberechtigt_prueft_alter(db):
    a = db.spieler("Anna", 2019)
    db.kader(a, "U7", art="training")
    db.fails("update kader set art = 'spielberechtigt';", "Spielberechtigung")


def test_wechsel_training_zu_spielberechtigt_prueft_nummer(db):
    a = db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", 2021, 17)
    db.kader(a, "U8")
    db.kader(b, "U8", art="training")
    db.fails(f"update kader set art = 'spielberechtigt' where spieler_id = {b};", "Mannschaftsregel")


def test_spieler_kann_in_mannschaft_nur_einmal_pro_saison_stehen(db):
    a = db.spieler("Anna", 2019)
    db.kader(a, "U8")
    db.fails(db.kader_sql(a, "U8", art="training"), "kader_spieler_id_mannschaft_id_saison_key")
