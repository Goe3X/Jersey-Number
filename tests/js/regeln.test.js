import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NUMMERN, aeltesterJahrgang, eigeneKlasse, jahrgangsBelegung, mannschaftsBelegung, nachbarKlasse, beziehungText,
  saisonText, spielberechtigung,
} from '../../docs/js/regeln.js';

const MANNSCHAFTEN = [7, 8, 9, 10, 12, 14, 16].map((x, i) => ({ id: i + 1, name: `U${x}`, x }));
const M = Object.fromEntries(MANNSCHAFTEN.map((m) => [m.name, m]));

test('Saisontext und älteste Jahrgänge (Saison 2026/27)', () => {
  assert.equal(saisonText(2026), '2026/27');
  assert.equal(saisonText(2099), '2099/00');
  const erwartet = { U7: 2020, U8: 2019, U9: 2018, U10: 2017, U12: 2015, U14: 2013, U16: 2011 };
  for (const [name, jahr] of Object.entries(erwartet)) {
    assert.equal(aeltesterJahrgang(2026, M[name].x), jahr, name);
  }
});

test('Nummern 1 bis 98, ohne 0 und 99', () => {
  assert.equal(NUMMERN.length, 98);
  assert.equal(NUMMERN[0], 1);
  assert.equal(NUMMERN.at(-1), 98);
});

// Dieselbe Tabelle wie in tests/test_spielberechtigung.py (Datenbank-Tests)
const FAELLE = [
  [2020, 'U7', true], [2020, 'U8', true], [2020, 'U9', false],
  [2021, 'U7', true], [2021, 'U8', true], [2021, 'U9', false],
  [2019, 'U7', false], [2019, 'U8', true], [2019, 'U9', true], [2019, 'U10', false],
  [2018, 'U8', false], [2018, 'U9', true], [2018, 'U10', true], [2018, 'U12', false],
  [2017, 'U9', false], [2017, 'U10', true], [2017, 'U12', true], [2017, 'U14', false],
  [2016, 'U10', false], [2016, 'U12', true], [2016, 'U14', true], [2016, 'U16', false],
  [2011, 'U16', true], [2010, 'U16', false],
];

for (const [jahr, name, erlaubt] of FAELLE) {
  test(`Spielberechtigung Saison 2026: Jahrgang ${jahr} in ${name} → ${erlaubt ? 'erlaubt' : 'abgelehnt'}`, () => {
    const r = spielberechtigung(jahr, 2026, M[name], MANNSCHAFTEN, 1);
    assert.equal(r.ok, erlaubt, JSON.stringify(r));
  });
}

test('Eigene Klasse und Hochspielen', () => {
  assert.equal(eigeneKlasse(2020, 2026, MANNSCHAFTEN)?.name, 'U7');
  assert.equal(eigeneKlasse(2021, 2026, MANNSCHAFTEN)?.name, 'U7');
  assert.equal(eigeneKlasse(2019, 2026, MANNSCHAFTEN)?.name, 'U8');
  assert.equal(eigeneKlasse(2016, 2026, MANNSCHAFTEN)?.name, 'U12');
  assert.equal(eigeneKlasse(2005, 2026, MANNSCHAFTEN), null);
  const r = spielberechtigung(2020, 2026, M.U8, MANNSCHAFTEN, 1);
  assert.ok(r.ok && r.hochgespielt && r.eigene.name === 'U7');
  const e = spielberechtigung(2020, 2026, M.U7, MANNSCHAFTEN, 1);
  assert.ok(e.ok && !e.hochgespielt);
});

test('Hochspiel-Grenze ist einstellbar und Meldungen nennen die Gründe', () => {
  assert.equal(spielberechtigung(2020, 2026, M.U9, MANNSCHAFTEN, 2).ok, true);
  assert.equal(spielberechtigung(2020, 2026, M.U10, MANNSCHAFTEN, 2).ok, false);
  assert.equal(spielberechtigung(2020, 2026, M.U8, MANNSCHAFTEN, 0).ok, false);
  const alt = spielberechtigung(2019, 2026, M.U7, MANNSCHAFTEN, 1);
  assert.ok(!alt.ok && alt.grund === 'zu_alt' && alt.text.includes('2020'));
  const hoch = spielberechtigung(2020, 2026, M.U9, MANNSCHAFTEN, 1);
  assert.ok(!hoch.ok && hoch.grund === 'zu_weit_hoch');
});

test('Saisonwechsel verschiebt die Grenzen', () => {
  assert.equal(spielberechtigung(2019, 2027, M.U8, MANNSCHAFTEN, 1).ok, false);
  assert.equal(spielberechtigung(2019, 2027, M.U9, MANNSCHAFTEN, 1).ok, true);
});

/** @returns {import('../../docs/js/regeln.js').Daten} */
function daten() {
  return {
    mannschaften: MANNSCHAFTEN,
    einstellung: { aktuelle_saison: 2026, max_hochspielen: 1 },
    spieler: [
      { id: 1, name: 'Anna', geburtsjahr: 2019, aktiv: true },
      { id: 2, name: 'Ben', geburtsjahr: 2021, aktiv: true },
      { id: 3, name: 'Cleo', geburtsjahr: 2019, aktiv: true },   // trainiert nur in der U7
      { id: 4, name: 'Dora', geburtsjahr: 2017, aktiv: true },
      { id: 5, name: 'Emil', geburtsjahr: 2018, aktiv: true },
    ],
    nummern: [
      { spieler_id: 1, nummer: 17 },
      { spieler_id: 2, nummer: 5 },
      { spieler_id: 3, nummer: 17 },
      { spieler_id: 4, nummer: 20 },
      { spieler_id: 5, nummer: 20 },
    ],
    kader: [
      { spieler_id: 1, mannschaft_id: M.U8.id, saison: 2026, art: 'spielberechtigt' },
      { spieler_id: 2, mannschaft_id: M.U8.id, saison: 2026, art: 'spielberechtigt' },
      { spieler_id: 3, mannschaft_id: M.U7.id, saison: 2026, art: 'training' },
      { spieler_id: 2, mannschaft_id: M.U7.id, saison: 2026, art: 'spielberechtigt' },
      { spieler_id: 1, mannschaft_id: M.U8.id, saison: 2025, art: 'spielberechtigt' },
    ],
    reserve: [
      { id: 1, mannschaft_id: M.U8.id, saison: 2026, nummer: 40, bemerkung: 'Torwart' },
      { id: 2, mannschaft_id: M.U7.id, saison: 2026, nummer: 9, bemerkung: null },
    ],
  };
}

test('Mannschaftsraster: Kader, Reserven und Hochspiel-Kennzeichnung', () => {
  const b = mannschaftsBelegung(daten(), M.U8.id, 2026);
  assert.deepEqual(b.kader.map((z) => [z.name, z.nummer]), [['Ben', 5], ['Anna', 17]]);
  assert.equal(b.kader[0].hochgespielt, true);
  assert.equal(b.kader[0].eigeneKlasse, 'U7');
  assert.equal(b.kader[1].hochgespielt, false);
  assert.equal(b.training.length, 0);
  assert.deepEqual([...b.belegt.keys()].sort((a, c) => a - c), [5, 17, 40]);
  assert.equal(b.belegt.get(40)?.[0].typ, 'reserve');
  assert.deepEqual(b.konflikte, []);
});

test('Mannschaftsraster: Trainingsspieler blockiert keine Nummer', () => {
  const b = mannschaftsBelegung(daten(), M.U7.id, 2026);
  assert.deepEqual(b.training.map((z) => [z.name, z.nummer]), [['Cleo', 17]]);
  assert.equal(b.belegt.has(17), false);
  assert.deepEqual([...b.belegt.keys()].sort((a, c) => a - c), [5, 9]);
});

test('Mannschaftsraster: Saisons sind getrennt', () => {
  const b = mannschaftsBelegung(daten(), M.U8.id, 2025);
  assert.deepEqual(b.kader.map((z) => z.name), ['Anna']);
  assert.equal(b.reserven.length, 0);
});

test('Mannschaftsraster: doppelte Nummer wird als Konflikt gemeldet', () => {
  const d = daten();
  d.reserve.push({ id: 3, mannschaft_id: M.U8.id, saison: 2026, nummer: 17, bemerkung: null });
  assert.deepEqual(mannschaftsBelegung(d, M.U8.id, 2026).konflikte, [17]);
});

test('Jahrgangsraster: Nachbarjahrgänge sperren, zwei Jahrgänge Abstand nicht', () => {
  const j2019 = jahrgangsBelegung(daten(), 2019);
  assert.ok(j2019.gesperrt.has(17));          // Anna 2019
  assert.ok(j2019.gesperrt.has(20));          // Emil 2018 (Nachbar), Dora 2017 nicht
  assert.equal(j2019.gesperrt.get(20)?.length, 1);
  assert.equal(j2019.gesperrt.has(5), false); // Ben 2021: zwei Jahre entfernt
  const j2021 = jahrgangsBelegung(daten(), 2021);
  assert.ok(j2021.gesperrt.has(5));
  assert.equal(j2021.gesperrt.has(17), false);
});

test('Jahrgangsraster: nicht transitiv – Jahrgang dazwischen sieht beide Besitzer', () => {
  const j2018 = jahrgangsBelegung(daten(), 2018);
  assert.equal(j2018.gesperrt.get(20)?.length, 2);   // Dora 2017 und Emil 2018
  assert.equal(j2018.gesperrt.get(17)?.length, 2);   // Anna 2019 und Cleo 2019
  const j2016 = jahrgangsBelegung(daten(), 2016);
  assert.equal(j2016.gesperrt.get(20)?.length, 1);   // nur Dora 2017
  assert.equal(j2016.frei.length, 97);
});

test('Jahrgangsraster: freie Nummern ergänzen die gesperrten zu 98', () => {
  const j = jahrgangsBelegung(daten(), 2019);
  assert.equal(j.frei.length + j.gesperrt.size, 98);
  assert.equal(j.frei.includes(17), false);
  assert.equal(j.frei.includes(18), true);
});

test('Kaderzeilen enthalten Position und Funktion', () => {
  const d = {
    mannschaften: [{ id: 1, name: 'U8', x: 8 }],
    einstellung: { aktuelle_saison: 2026, max_hochspielen: 1 },
    spieler: [{ id: 1, name: 'Ben', geburtsjahr: 2019, aktiv: true, spielposition: 'G' },
              { id: 2, name: 'Cora', geburtsjahr: 2019, aktiv: true }],
    nummern: [{ spieler_id: 1, nummer: 1 }, { spieler_id: 2, nummer: 7 }],
    kader: [{ spieler_id: 1, mannschaft_id: 1, saison: 2026, art: 'spielberechtigt', funktion: 'A' },
            { spieler_id: 2, mannschaft_id: 1, saison: 2026, art: 'spielberechtigt' }],
    reserve: [],
  };
  const b = mannschaftsBelegung(d, 1, 2026);
  assert.deepEqual(b.kader.map((z) => [z.name, z.position, z.funktion]), [['Ben', 'G', 'A'], ['Cora', null, null]]);
  assert.equal(b.belegt.get(1)[0].position, 'G');
});

test('Nachbarklasse: drüber = älterer, drunter = jüngerer Jahrgang', () => {
  const j = (...jahre) => jahre.map((geburtsjahr) => ({ geburtsjahr }));
  assert.equal(nachbarKlasse([], 2020), null);
  assert.equal(nachbarKlasse(j(2020), 2020), 'gleich');
  assert.equal(nachbarKlasse(j(2019), 2020), 'drueber');
  assert.equal(nachbarKlasse(j(2021), 2020), 'drunter');
  assert.equal(nachbarKlasse(j(2019, 2021), 2020), 'beide');
  assert.equal(nachbarKlasse(j(2019, 2021, 2020), 2020), 'gleich');   // gleicher Jahrgang geht vor
  assert.equal(nachbarKlasse(j(2018), 2020), null);                    // zwei Jahre entfernt
  assert.equal(nachbarKlasse(j(2022), 2020), null);
});

test('Beziehungstext', () => {
  assert.equal(beziehungText(2020, 2020), 'gleicher Jahrgang');
  assert.equal(beziehungText(2019, 2020), 'ein Jahrgang drüber (älter)');
  assert.equal(beziehungText(2021, 2020), 'ein Jahrgang drunter (jünger)');
});
