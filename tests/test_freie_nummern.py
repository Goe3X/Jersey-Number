"""freie_nummern(): Nummernvorschlag für die App."""


def frei(db, *args):
    return [int(z[0]) for z in db.zeilen(f"select * from freie_nummern({', '.join(args)});")]


def test_leer_ohne_position_ist_die_1_gesperrt(db):
    assert frei(db, "2019") == list(range(2, 99))


def test_leer_goalie_bekommt_alle_1_bis_98(db):
    assert frei(db, "2019", "null", "null", "null", "'G'") == list(range(1, 99))


def test_nachbarjahrgaenge_gesperrt_zwei_entfernt_frei(db):
    db.spieler("Anna", 2019, 17)
    assert 17 not in frei(db, "2019")
    assert 17 not in frei(db, "2018")
    assert 17 not in frei(db, "2020")
    assert 17 in frei(db, "2021")
    assert 17 in frei(db, "2017")


def test_mit_mannschaft_zaehlen_kaderkollegen_und_reserven(db):
    a = db.spieler("Anna", 2019, 17)
    db.kader(a, "U8")
    db.reserve("U8", 40)
    f = frei(db, "2021", str(db.mid("U8")), "2026")
    assert 17 not in f and 40 not in f
    assert 18 in f


def test_mit_mannschaft_trainingsspieler_zaehlt_nicht(db):
    a = db.spieler("Anna", 2019, 17)
    db.kader(a, "U7", art="training")
    assert 17 in frei(db, "2021", str(db.mid("U7")), "2026")


def test_ohne_mannschaft_nur_jahrgangsregel(db):
    a = db.spieler("Anna", 2019, 17)
    db.kader(a, "U8")
    assert 17 in frei(db, "2021")


def test_eigene_nummer_gilt_als_frei(db):
    a = db.spieler("Anna", 2019, 17)
    db.kader(a, "U8")
    f = frei(db, "2019", str(db.mid("U8")), "2026", str(a))
    assert 17 in f


def test_austritt_gibt_nummer_im_vorschlag_frei(db):
    a = db.spieler("Anna", 2019, 17)
    db.run(f"update spieler set aktiv = false where id = {a};")
    assert 17 in frei(db, "2019")


def test_vorschlag_stimmt_mit_den_regeln_ueberein(db):
    """Jede vorgeschlagene Nummer lässt sich vergeben, jede nicht vorgeschlagene wird abgelehnt."""
    u8 = db.mid("U8")
    for i, (jahr, n) in enumerate([(2018, 3), (2019, 7), (2020, 7 + 1), (2021, 20), (2022, 21)]):
        sid = db.spieler(f"S{i}", jahr, n)
        if jahr <= 2021:
            db.kader(sid, "U8" if jahr >= 2019 else "U9")
    db.reserve("U8", 50)
    neu = db.spieler("Neu", 2021)
    db.run(f"""
      do $$
      declare
        n integer;
        vorschlag integer[];
        ok boolean;
      begin
        select array_agg(frei) into vorschlag from freie_nummern(2021, {u8}, 2026, {neu});
        for n in 1..98 loop
          begin
            insert into spielernummer (spieler_id, nummer) values ({neu}, n);
            insert into kader (spieler_id, mannschaft_id, saison) values ({neu}, {u8}, 2026);
            ok := true;
            raise exception 'zurueck' using errcode = 'NR999';
          exception when sqlstate 'NR999' then
            ok := true;
          when others then
            ok := false;
          end;
          if ok <> (n = any(vorschlag)) then
            raise exception 'Abweichung bei Nummer %: vergebbar=%, vorgeschlagen=%',
              n, ok, (n = any(vorschlag));
          end if;
        end loop;
      end $$;
    """)
