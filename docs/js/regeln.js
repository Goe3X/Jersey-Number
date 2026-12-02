// @ts-check
// Reine Anzeigelogik. Sie bildet die Regeln der Datenbank NUR für die Darstellung nach
// (Altersgrenze, Hochspielen, Belegung). Durchgesetzt werden die Regeln von der Datenbank.

/** @typedef {{ id: number, name: string, x: number }} Mannschaft */
/** @typedef {'G' | 'D' | 'F'} Position */
/** @typedef {'C' | 'A'} Funktion */
/** @typedef {{ id: number, name: string, geburtsjahr: number, aktiv: boolean, spielposition?: Position | null }} Spieler */
/** @typedef {{ spieler_id: number, nummer: number }} Nummer */
/** @typedef {'spielberechtigt' | 'training'} KaderArt */
/** @typedef {{ spieler_id: number, mannschaft_id: number, saison: number, art: KaderArt, funktion?: Funktion | null }} Kader */
/** @typedef {{ id: number, mannschaft_id: number, saison: number, nummer: number, bemerkung: string | null }} Reserve */
/** @typedef {{ aktuelle_saison: number, max_hochspielen: number }} Einstellung */
/**
 * @typedef {object} Daten
 * @property {Mannschaft[]} mannschaften
 * @property {Einstellung} einstellung
 * @property {Spieler[]} spieler
 * @property {Nummer[]} nummern   nur aktuelle Nummern (gueltig_bis is null)
 * @property {Kader[]} kader
 * @property {Reserve[]} reserve
 */

export const NUMMER_MIN = 1;
export const NUMMER_MAX = 98;
/** Alle vergebbaren Nummern (0 und 99 sind gesperrt). */
export const NUMMERN = Array.from({ length: NUMMER_MAX - NUMMER_MIN + 1 }, (_, i) => NUMMER_MIN + i);

/** @param {number} saison Startjahr, z. B. 2026 */
export function saisonText(saison) {
  return `${saison}/${String((saison + 1) % 100).padStart(2, '0')}`;
}

/**
 * Ältester spielberechtigter Jahrgang einer Mannschaft "unter x Jahre".
 * @param {number} saison
 * @param {number} x
 */
export function aeltesterJahrgang(saison, x) {
  return saison - x + 1;
}

/**
 * Eigene Altersklasse: die kleinste Mannschaft, für die der Spieler alt genug (jung genug) ist.
 * @param {number} geburtsjahr
 * @param {number} saison
 * @param {Mannschaft[]} mannschaften
 * @returns {Mannschaft | null}
 */
export function eigeneKlasse(geburtsjahr, saison, mannschaften) {
  const passend = mannschaften
    .filter((m) => geburtsjahr >= aeltesterJahrgang(saison, m.x))
    .sort((a, b) => a.x - b.x);
  return passend[0] ?? null;
}

/**
 * Spielberechtigung nach Regel 4.
 * @param {number} geburtsjahr
 * @param {number} saison
 * @param {Mannschaft} ziel
 * @param {Mannschaft[]} mannschaften
 * @param {number} maxHochspielen
 * @returns {{ ok: true, eigene: Mannschaft, stufen: number, hochgespielt: boolean }
 *         | { ok: false, grund: 'zu_alt' | 'zu_weit_hoch', text: string }}
 */
export function spielberechtigung(geburtsjahr, saison, ziel, mannschaften, maxHochspielen) {
  const aeltester = aeltesterJahrgang(saison, ziel.x);
  if (geburtsjahr < aeltester) {
    return {
      ok: false,
      grund: 'zu_alt',
      text: `Jahrgang ${geburtsjahr} ist für die ${ziel.name} zu alt (ältester erlaubter Jahrgang: ${aeltester})`,
    };
  }
  const eigene = eigeneKlasse(geburtsjahr, saison, mannschaften);
  if (!eigene) throw new Error('Keine Altersklasse gefunden'); // unmöglich: ziel selbst ist passend
  const stufen = mannschaften.filter((m) => m.x > eigene.x && m.x <= ziel.x).length;
  if (stufen > maxHochspielen) {
    return {
      ok: false,
      grund: 'zu_weit_hoch',
      text: `Jahrgang ${geburtsjahr} darf höchstens ${maxHochspielen} Stufe(n) über der eigenen Altersklasse ${eigene.name} spielen, nicht in der ${ziel.name}`,
    };
  }
  return { ok: true, eigene, stufen, hochgespielt: stufen > 0 };
}

/**
 * @typedef {object} KaderZeile
 * @property {number} spielerId
 * @property {string} name
 * @property {number} geburtsjahr
 * @property {number | null} nummer
 * @property {Position | null} position
 * @property {Funktion | null} funktion
 * @property {KaderArt} art
 * @property {string | null} eigeneKlasse
 * @property {boolean} hochgespielt
 */

/**
 * @typedef {{ typ: 'spieler', name: string, geburtsjahr: number, spielerId: number, position: Position | null }
 *         | { typ: 'reserve', bemerkung: string | null }} Besitzer
 */

/**
 * Belegung einer Mannschaft in einer Saison (Mannschaftsraster).
 * Spieler mit Art "training" blockieren keine Nummer.
 * @param {Daten} daten
 * @param {number} mannschaftId
 * @param {number} saison
 */
export function mannschaftsBelegung(daten, mannschaftId, saison) {
  const ziel = daten.mannschaften.find((m) => m.id === mannschaftId);
  if (!ziel) throw new Error(`Mannschaft ${mannschaftId} unbekannt`);
  const spielerById = new Map(daten.spieler.map((s) => [s.id, s]));
  const nummerVon = new Map(daten.nummern.map((n) => [n.spieler_id, n.nummer]));

  /** @type {KaderZeile[]} */
  const zeilen = [];
  for (const k of daten.kader) {
    if (k.mannschaft_id !== mannschaftId || k.saison !== saison) continue;
    const s = spielerById.get(k.spieler_id);
    if (!s) continue;
    const eigene = eigeneKlasse(s.geburtsjahr, saison, daten.mannschaften);
    zeilen.push({
      spielerId: s.id,
      name: s.name,
      geburtsjahr: s.geburtsjahr,
      nummer: nummerVon.get(s.id) ?? null,
      position: s.spielposition ?? null,
      funktion: k.funktion ?? null,
      art: k.art,
      eigeneKlasse: eigene?.name ?? null,
      hochgespielt: k.art === 'spielberechtigt' && eigene !== null && eigene.x < ziel.x,
    });
  }
  const sortiert = (/** @type {KaderZeile} */ a, /** @type {KaderZeile} */ b) =>
    (a.nummer ?? 999) - (b.nummer ?? 999) || a.name.localeCompare(b.name, 'de');
  const kader = zeilen.filter((z) => z.art === 'spielberechtigt').sort(sortiert);
  const training = zeilen.filter((z) => z.art === 'training').sort(sortiert);
  const reserven = daten.reserve
    .filter((r) => r.mannschaft_id === mannschaftId && r.saison === saison)
    .sort((a, b) => a.nummer - b.nummer);

  /** @type {Map<number, Besitzer[]>} */
  const belegt = new Map();
  const merke = (/** @type {number} */ nummer, /** @type {Besitzer} */ b) => {
    belegt.set(nummer, [...(belegt.get(nummer) ?? []), b]);
  };
  for (const z of kader) {
    if (z.nummer !== null) merke(z.nummer, { typ: 'spieler', name: z.name, geburtsjahr: z.geburtsjahr, spielerId: z.spielerId, position: z.position });
  }
  for (const r of reserven) merke(r.nummer, { typ: 'reserve', bemerkung: r.bemerkung });

  const konflikte = [...belegt.entries()].filter(([, b]) => b.length > 1).map(([n]) => n).sort((a, b) => a - b);
  return { ziel, kader, training, reserven, belegt, konflikte };
}

/**
 * Belegung für einen Jahrgang nach Regel 2: Nummern, die von Spielern der Jahrgänge
 * J-1, J und J+1 gehalten werden, sind gesperrt.
 * @param {Daten} daten
 * @param {number} jahrgang
 */
export function jahrgangsBelegung(daten, jahrgang) {
  const spielerById = new Map(daten.spieler.map((s) => [s.id, s]));
  /** @type {Map<number, { spielerId: number, name: string, geburtsjahr: number }[]>} */
  const gesperrt = new Map();
  for (const n of daten.nummern) {
    const s = spielerById.get(n.spieler_id);
    if (!s || Math.abs(s.geburtsjahr - jahrgang) > 1) continue;
    gesperrt.set(n.nummer, [
      ...(gesperrt.get(n.nummer) ?? []),
      { spielerId: s.id, name: s.name, geburtsjahr: s.geburtsjahr },
    ]);
  }
  const frei = NUMMERN.filter((n) => !gesperrt.has(n));
  return { gesperrt, frei };
}

/** @typedef {'gleich' | 'drueber' | 'drunter' | 'beide'} NachbarKlasse */

/**
 * Wie belegen Spieler eine Nummer im Verhältnis zu einem Jahrgang?
 * "drüber" = der ältere Jahrgang (Geburtsjahr - 1), "drunter" = der jüngere (Geburtsjahr + 1).
 * Der gleiche Jahrgang geht vor; belegen beide Nachbarn die Nummer, ist das Ergebnis "beide".
 * @param {{ geburtsjahr: number }[]} besitzer
 * @param {number} jahrgang
 * @returns {NachbarKlasse | null}
 */
export function nachbarKlasse(besitzer, jahrgang) {
  let drueber = false;
  let drunter = false;
  for (const b of besitzer) {
    const d = b.geburtsjahr - jahrgang;
    if (d === 0) return 'gleich';
    if (d === -1) drueber = true;
    if (d === 1) drunter = true;
  }
  if (drueber && drunter) return 'beide';
  if (drueber) return 'drueber';
  if (drunter) return 'drunter';
  return null;
}

/**
 * Text zur Beziehung eines Spielers zum gewählten Jahrgang.
 * @param {number} geburtsjahr
 * @param {number} jahrgang
 */
export function beziehungText(geburtsjahr, jahrgang) {
  const d = geburtsjahr - jahrgang;
  if (d === 0) return 'gleicher Jahrgang';
  return d < 0 ? 'ein Jahrgang drüber (älter)' : 'ein Jahrgang drunter (jünger)';
}
