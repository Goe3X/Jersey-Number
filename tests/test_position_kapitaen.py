"""Position (G/D/F), Nummer 1 nur für Goalies, Kapitän (C) und Assistenten (A)."""
import pytest

SAISON = 2026


def frei(db, *args):
    return [int(z[0]) for z in db.zeilen(f"select * from freie_nummern({', '.join(args)});")]


# --- Nummer 1 nur für Goalies -------------------------------------------

@pytest.mark.parametrize("position", [None, "D", "F"])
def test_nummer_1_nur_fuer_goalies(db, position):
    sid = db.spieler("Anna", 2019, position=position)
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({sid}, 1);", "Goalie-Regel")


def test_goalie_darf_nummer_1(db):
    db.spieler("Anna", 2019, 1, position="G")


def test_goalie_darf_auch_andere_nummer(db):
    db.spieler("Anna", 2019, 30, position="G")


def test_nummer_vergeben_1_fuer_feldspieler_abgelehnt_alte_bleibt(db):
    sid = db.spieler("Anna", 2019, 7, position="F")
    db.fails(f"select nummer_vergeben({sid}, 1);", "Goalie-Regel")
    assert db.val(f"select nummer from spielernummer where spieler_id = {sid} and gueltig_bis is null;") == "7"


def test_jahrgangsregel_gilt_auch_fuer_die_1(db):
    db.spieler("Anna", 2019, 1, position="G")
    b = db.spieler("Ben", 2020, position="G")
    db.fails(f"insert into spielernummer (spieler_id, nummer) values ({b}, 1);", "Jahrgangsregel")


def test_goalie_mit_1_kann_nicht_feldspieler_werden(db):
    sid = db.spieler("Anna", 2019, 1, position="G")
    db.fails(f"update spieler set spielposition = 'D' where id = {sid};", "Goalie-Regel")
    db.fails(f"update spieler set spielposition = null where id = {sid};", "Goalie-Regel")


def test_goalie_ohne_1_kann_feldspieler_werden_und_zurueck(db):
    sid = db.spieler("Anna", 2019, 30, position="G")
    db.run(f"update spieler set spielposition = 'F' where id = {sid};")
    db.run(f"update spieler set spielposition = 'G' where id = {sid};")


def test_nach_nummernwechsel_ist_positionswechsel_moeglich(db):
    sid = db.spieler("Anna", 2019, 1, position="G")
    db.nummer(sid, 30)
    db.run(f"update spieler set spielposition = 'D' where id = {sid};")


def test_freie_nummern_ohne_goalie_ohne_1(db):
    assert 1 not in frei(db, "2019")
    assert 1 not in frei(db, "2019", "null", "null", "null", "'F'")
    assert 1 not in frei(db, "2019", "null", "null", "null", "null")


def test_freie_nummern_fuer_goalie_mit_1(db):
    assert 1 in frei(db, "2019", "null", "null", "null", "'G'")


def test_freie_nummern_goalie_1_trotzdem_belegt(db):
    db.spieler("Anna", 2019, 1, position="G")
    assert 1 not in frei(db, "2020", "null", "null", "null", "'G'")


# --- Bestandsschutz -------------------------------------------------------

def test_feldspieler_mit_1_im_bestand_ist_erfassbar_und_blockiert_nichts(db):
    admin = db.nutzer("admin@verein.at", "admin")
    sid = db.spieler("Anna", 2019, position="F")
    db.als(admin, f"select bestand_nummer_setzen({sid}, 1);")
    db.run(f"update spieler set spielposition = 'D' where id = {sid};")
    db.run(f"update spieler set name = 'Anna M.' where id = {sid};")
    db.kader(sid, "U8")
    db.nummer(sid, 12)   # Konflikt aufgelöst


# --- Kapitän und Assistenten ---------------------------------------------

def spieler_im_kader(db, name, jahr, nummer, mannschaft="U8", saison=SAISON, art="spielberechtigt"):
    sid = db.spieler(name, jahr, nummer)
    db.kader(sid, mannschaft, saison, art)
    return sid


def funktion(db, sid, f, mannschaft="U8", saison=SAISON):
    wert = f"'{f}'" if f else "null"
    return (f"update kader set funktion = {wert} where spieler_id = {sid} "
            f"and mannschaft_id = {db.mid(mannschaft)} and saison = {saison};")


def test_ein_kapitaen_je_mannschaft_und_saison(db):
    a = spieler_im_kader(db, "Anna", 2019, 10)
    b = spieler_im_kader(db, "Ben", 2019, 11)
    db.run(funktion(db, a, "C"))
    db.fails(funktion(db, b, "C"))
    db.run(funktion(db, a, None))
    db.run(funktion(db, b, "C"))   # nach Wegfall wieder möglich


def test_kapitaen_in_anderer_mannschaft_oder_saison_erlaubt(db):
    a = spieler_im_kader(db, "Anna", 2020, 10, "U7")
    b = spieler_im_kader(db, "Ben", 2019, 11, "U8")
    c = spieler_im_kader(db, "Carl", 2020, 12, "U8", SAISON + 1)
    db.run(funktion(db, a, "C", "U7"))
    db.run(funktion(db, b, "C", "U8"))
    db.run(funktion(db, c, "C", "U8", SAISON + 1))


def test_hoechstens_zwei_assistenten(db):
    a = spieler_im_kader(db, "Anna", 2019, 10)
    b = spieler_im_kader(db, "Ben", 2019, 11)
    c = spieler_im_kader(db, "Carl", 2019, 12)
    db.run(funktion(db, a, "A"))
    db.run(funktion(db, b, "A"))
    db.fails(funktion(db, c, "A"), "zwei Assistenten")
    db.run(funktion(db, a, "A"))    # unverändert: kein Fehler
    db.run(funktion(db, a, "C"))    # A -> C gibt einen Platz frei
    db.run(funktion(db, c, "A"))


def test_kapitaen_und_assistenten_nebeneinander(db):
    ids = [spieler_im_kader(db, f"S{i}", 2019, 10 + i) for i in range(4)]
    db.run(funktion(db, ids[0], "C"))
    db.run(funktion(db, ids[1], "A"))
    db.run(funktion(db, ids[2], "A"))
    db.fails(funktion(db, ids[3], "A"), "zwei Assistenten")


def test_funktion_nur_fuer_spielberechtigte(db):
    t = spieler_im_kader(db, "Tim", 2019, 10, art="training")
    db.fails(funktion(db, t, "C"), "kader_funktion_nur_spielberechtigt")
    a = spieler_im_kader(db, "Anna", 2019, 11)
    db.run(funktion(db, a, "A"))
    db.fails(f"update kader set art = 'training' where spieler_id = {a};", "kader_funktion_nur_spielberechtigt")


def test_funktion_beim_anlegen(db):
    a = db.spieler("Anna", 2019, 10)
    db.run(f"insert into kader (spieler_id, mannschaft_id, saison, funktion) "
           f"values ({a}, {db.mid('U8')}, {SAISON}, 'C');")
    b = db.spieler("Ben", 2019, 11)
    db.fails(f"insert into kader (spieler_id, mannschaft_id, saison, funktion) "
             f"values ({b}, {db.mid('U8')}, {SAISON}, 'C');")


# --- Rechte --------------------------------------------------------------

def test_office_setzt_position_und_funktion_lesen_nicht(db):
    office = db.nutzer("office@verein.at", "office")
    lesen = db.nutzer("lesen@verein.at", "lesen")
    a = spieler_im_kader(db, "Anna", 2019, 10)
    db.als(office, f"update spieler set spielposition = 'D' where id = {a};")
    db.als(office, funktion(db, a, "C"))
    assert db.val(f"select spielposition from spieler where id = {a};") == "D"
    assert db.val(f"select funktion from kader where spieler_id = {a};") == "C"
    db.als(lesen, f"update spieler set spielposition = 'F' where id = {a};")   # RLS: 0 Zeilen
    assert db.val(f"select spielposition from spieler where id = {a};") == "D"
    db.als(lesen, funktion(db, a, None))
    assert db.val(f"select funktion from kader where spieler_id = {a};") == "C"
