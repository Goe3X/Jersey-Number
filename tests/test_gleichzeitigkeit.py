"""Gleichzeitige Vergaben dürfen keine Doppelvergabe erzeugen."""
import time


def test_gleichzeitige_vergabe_derselben_nummer_jahrgangsregel(db):
    a = db.spieler("Anna", 2019)
    b = db.spieler("Ben", 2020)
    # A hält seine Transaktion offen, B versucht in der Zwischenzeit dieselbe Nummer.
    pa = db.popen(f"""
      begin;
      insert into spielernummer (spieler_id, nummer) values ({a}, 7);
      select pg_sleep(1.5);
      commit;
    """)
    time.sleep(0.5)
    t0 = time.monotonic()
    pb = db.popen(f"insert into spielernummer (spieler_id, nummer) values ({b}, 7);")
    _, err_a = db.abwarten(pa)
    _, err_b = db.abwarten(pb)
    assert pa.returncode == 0, err_a
    assert pb.returncode != 0 and "Jahrgangsregel" in err_b, err_b
    # B musste wirklich auf A warten (sonst wäre die Sperre nicht getestet).
    assert time.monotonic() - t0 > 0.8
    assert db.val("select count(*) from spielernummer where nummer = 7 and gueltig_bis is null;") == "1"


def test_gleichzeitige_kaderaufnahme_mannschaftsregel(db):
    a = db.spieler("Anna", 2019, 17)
    b = db.spieler("Ben", 2021, 17)
    pa = db.popen(f"""
      begin;
      {db.kader_sql(a, "U8")}
      select pg_sleep(1.5);
      commit;
    """)
    time.sleep(0.5)
    t0 = time.monotonic()
    pb = db.popen(db.kader_sql(b, "U8"))
    _, err_a = db.abwarten(pa)
    _, err_b = db.abwarten(pb)
    assert pa.returncode == 0, err_a
    assert pb.returncode != 0 and "Mannschaftsregel" in err_b, err_b
    assert time.monotonic() - t0 > 0.8
    assert db.val("select count(*) from kader;") == "1"
