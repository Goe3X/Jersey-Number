// @ts-check
// Ansichten. Alle Texte werden über textContent gesetzt (kein innerHTML) – Namen aus der
// Datenbank können dadurch kein Skript einschleusen.
import { NUMMERN, saisonText, mannschaftsBelegung, jahrgangsBelegung, nachbarKlasse, beziehungText } from './regeln.js';
import { ROLLEN_TEXT } from './daten.js';

/** @typedef {import('./regeln.js').Daten} Daten */

const POSITION_TEXT = { G: 'Goalie', D: 'Verteidiger', F: 'Stürmer' };

/**
 * @param {string} tag
 * @param {Record<string, any> | null} [attr]
 * @param {...(Node | string | null | undefined)} kinder
 * @returns {HTMLElement}
 */
export function h(tag, attr, ...kinder) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attr ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kind of kinder) if (kind !== null && kind !== undefined) el.append(kind);
  return el;
}

/** @param {HTMLElement} wurzel @param {...Node} inhalt */
export function ersetze(wurzel, ...inhalt) {
  wurzel.replaceChildren(...inhalt);
}

/**
 * @param {{ fehler?: string, info?: string, beiSenden: (email: string) => Promise<void> }} p
 */
export function loginAnsicht({ fehler, info, beiSenden }) {
  const meldung = h('div', { role: 'status' });
  if (fehler) meldung.append(h('div', { class: 'meldung fehler' }, fehler));
  if (info) meldung.append(h('div', { class: 'meldung' }, info));
  const email = /** @type {HTMLInputElement} */ (h('input', { type: 'email', id: 'email', required: true, autocomplete: 'email', inputmode: 'email' }));
  const knopf = h('button', { class: 'primaer', type: 'submit' }, 'Anmeldelink senden');
  const form = h('form', {
    onsubmit: async (/** @type {Event} */ e) => {
      e.preventDefault();
      knopf.setAttribute('disabled', '');
      try {
        await beiSenden(email.value.trim());
      } finally {
        knopf.removeAttribute('disabled');
      }
    },
  }, h('label', { for: 'email' }, 'E-Mail-Adresse'), email, knopf);
  return h('div', { class: 'karte login' },
    h('h1', null, 'Rückennummern'),
    h('p', null, 'Melde dich mit deiner E-Mail-Adresse an. Du bekommst einen Link, der dich direkt anmeldet – ein Passwort brauchst du nicht.'),
    meldung, form);
}

/** @param {{ email: string, beiAbmelden: () => void, beiNeuLaden: () => void }} p */
export function keinZugriffAnsicht({ email, beiAbmelden, beiNeuLaden }) {
  return h('div', { class: 'karte login' },
    h('h1', null, 'Noch nicht freigeschaltet'),
    h('p', null, `Du bist als ${email} angemeldet, hast aber noch keinen Zugriff. Bitte den Admin, dich freizuschalten, und lade danach neu.`),
    h('p', null, h('button', { class: 'primaer', onclick: beiNeuLaden }, 'Neu laden'), ' ', h('button', { onclick: beiAbmelden }, 'Abmelden')));
}

/** @param {{ rolle: keyof typeof ROLLEN_TEXT, beiAbmelden: () => void, beiNeuLaden: () => void }} p */
export function kopf({ rolle, beiAbmelden, beiNeuLaden }) {
  return h('header', { class: 'kopf' },
    h('h1', null, 'Rückennummern'),
    h('span', { class: 'rolle' }, ROLLEN_TEXT[rolle]),
    h('button', { onclick: beiNeuLaden, 'aria-label': 'Daten neu laden' }, '↻'),
    h('button', { onclick: beiAbmelden }, 'Abmelden'));
}

/**
 * @param {string} label @param {{ wert: string | number, text: string }[]} optionen @param {string | number} gewaehlt
 * @param {(wert: string) => void} bei
 */
function auswahl(label, optionen, gewaehlt, bei) {
  const sel = /** @type {HTMLSelectElement} */ (h('select', { onchange: (/** @type {Event} */ e) => bei(/** @type {HTMLSelectElement} */ (e.target).value) },
    ...optionen.map((o) => h('option', { value: o.wert, selected: String(o.wert) === String(gewaehlt) }, o.text))));
  return h('label', null, label, sel);
}

/** @param {{ jahrgang?: number | null, reserve?: boolean }} [opt] */
function legende({ jahrgang = null, reserve = false } = {}) {
  /** @param {string} name @param {string} text */
  const punkt = (name, text) => h('span', null, h('i', { class: `farbe ${name}` }), text);
  return h('div', { class: 'legende' },
    punkt('frei', 'frei'),
    punkt('belegt', jahrgang ? `vergeben (Jg. ${jahrgang} oder im Team)` : 'vergeben'),
    jahrgang ? punkt('drueber', `Jg. ${jahrgang - 1} (älter, drüber)`) : null,
    jahrgang ? punkt('drunter', `Jg. ${jahrgang + 1} (jünger, drunter)`) : null,
    reserve ? punkt('reserve', 'Reserve') : null);
}

/** @param {number} aktuell */
function jahreListe(aktuell) {
  return Array.from({ length: 14 }, (_, i) => aktuell - 4 - i);
}

/**
 * @param {{ daten: Daten, zustand: { saison: number, mannschaftId: number, fuerJahrgang: number | null, nummer: number | null }, bei: (z: Partial<{ saison: number, mannschaftId: number, fuerJahrgang: number | null, nummer: number | null }>) => void }} p
 */
export function mannschaftAnsicht({ daten, zustand, bei }) {
  const aktuell = daten.einstellung.aktuelle_saison;
  const b = mannschaftsBelegung(daten, zustand.mannschaftId, zustand.saison);
  const fuer = zustand.fuerJahrgang;
  const jb = fuer ? jahrgangsBelegung(daten, fuer) : null;
  const kacheln = NUMMERN.map((n) => {
    const besitzer = b.belegt.get(n) ?? [];
    let art = besitzer.length === 0 ? 'frei' : besitzer.some((x) => x.typ === 'spieler') ? 'belegt' : 'reserve';
    if (jb && fuer && art !== 'reserve') {
      const k = nachbarKlasse(jb.gesperrt.get(n) ?? [], fuer);
      if (k) art = k === 'gleich' ? 'belegt' : k;
    }
    return h('button', {
      class: `kachel ${art}${besitzer.length > 1 ? ' konflikt' : ''}`,
      'data-nummer': n, 'data-art': art, 'aria-pressed': zustand.nummer === n,
      title: n === 1 ? 'Nummer 1: nur für Goalies' : undefined,
      onclick: () => bei({ nummer: zustand.nummer === n ? null : n }),
    }, String(n), n === 1 ? h('sup', null, 'G') : null);
  });

  const detail = h('div', { class: 'karte detail', 'data-testid': 'detail' });
  if (zustand.nummer === null) {
    detail.append(h('span', { class: 'leise' }, `${NUMMERN.length - b.belegt.size} Nummern in dieser Mannschaft frei. Tippe eine Nummer an, um Details zu sehen.`));
  } else {
    const bs = b.belegt.get(zustand.nummer) ?? [];
    detail.append(h('h3', null, `Nummer ${zustand.nummer}`));
    if (bs.length === 0) detail.append(h('span', null, 'In dieser Mannschaft frei.'));
    for (const x of bs) {
      detail.append(h('div', null, x.typ === 'spieler' ? `${x.name} (Jg. ${x.geburtsjahr})${x.position ? ` · ${x.position}` : ''}` : `Reserve${x.bemerkung ? `: ${x.bemerkung}` : ''}`));
    }
    const nachbarn = jb?.gesperrt.get(zustand.nummer) ?? [];
    if (fuer && nachbarn.length) {
      detail.append(h('h3', { class: 'unter' }, `Für Jahrgang ${fuer} gesperrt durch:`));
      for (const x of nachbarn) detail.append(h('div', null, `${x.name} (Jg. ${x.geburtsjahr}) – ${beziehungText(x.geburtsjahr, fuer)}`));
    }
  }

  /** @param {typeof b.kader} liste */
  const spielerListe = (liste) => h('ul', { class: 'liste' }, ...liste.map((z) => h('li', null,
    h('span', { class: 'nr' }, z.nummer === null ? '–' : String(z.nummer)),
    h('span', null, `${z.name} `, h('span', { class: 'leise' }, `Jg. ${z.geburtsjahr}`)),
    z.funktion ? h('span', { class: `funktion ${z.funktion}`, title: z.funktion === 'C' ? 'Kapitän' : 'Assistent' }, z.funktion) : null,
    z.position ? h('span', { class: `pos ${z.position}`, title: POSITION_TEXT[z.position] }, z.position) : null,
    z.hochgespielt ? h('span', { class: 'tag' }, `spielt hoch (${z.eigeneKlasse})`) : null)));

  return h('div', null,
    h('div', { class: 'auswahl' },
      auswahl('Saison', [aktuell - 1, aktuell, aktuell + 1].map((s) => ({ wert: s, text: saisonText(s) })), zustand.saison,
        (v) => bei({ saison: Number(v), nummer: null })),
      auswahl('Mannschaft', daten.mannschaften.map((m) => ({ wert: m.id, text: m.name })), zustand.mannschaftId,
        (v) => bei({ mannschaftId: Number(v), nummer: null })),
      auswahl('Jahrgang des neuen Spielers', [{ wert: '', text: '– keiner –' }, ...jahreListe(aktuell).map((j) => ({ wert: j, text: String(j) }))],
        fuer ?? '', (v) => bei({ fuerJahrgang: v ? Number(v) : null, nummer: null }))),
    b.konflikte.length ? h('div', { class: 'meldung fehler' }, `Achtung, doppelt vergeben: ${b.konflikte.join(', ')}`) : null,
    h('div', { class: 'raster', 'data-testid': 'raster' }, ...kacheln),
    legende({ jahrgang: fuer, reserve: true }), detail,
    h('div', { class: 'abschnitt karte' }, h('h3', null, `Kader (${b.kader.length})`),
      b.kader.length ? spielerListe(b.kader) : h('span', { class: 'leise' }, 'Noch keine Spieler eingetragen.')),
    b.training.length ? h('div', { class: 'abschnitt karte' }, h('h3', null, `Nur Training (${b.training.length})`), spielerListe(b.training)) : null,
    b.reserven.length ? h('div', { class: 'abschnitt karte' }, h('h3', null, `Reserven (${b.reserven.length})`),
      h('ul', { class: 'liste' }, ...b.reserven.map((r) => h('li', null, h('span', { class: 'nr' }, String(r.nummer)), h('span', null, r.bemerkung ?? 'ohne Bemerkung'))))) : null);
}

/**
 * @param {{ daten: Daten, zustand: { jahrgang: number, nummer: number | null }, bei: (z: Partial<{ jahrgang: number, nummer: number | null }>) => void }} p
 */
export function jahrgangAnsicht({ daten, zustand, bei }) {
  const { gesperrt, frei } = jahrgangsBelegung(daten, zustand.jahrgang);
  const aktuell = daten.einstellung.aktuelle_saison;
  const jahre = jahreListe(aktuell);
  const kacheln = NUMMERN.map((n) => {
    const k = nachbarKlasse(gesperrt.get(n) ?? [], zustand.jahrgang);
    const art = k === null ? 'frei' : k === 'gleich' ? 'belegt' : k;
    return h('button', {
    class: `kachel ${art}`, 'data-nummer': n, 'data-art': art, 'aria-pressed': zustand.nummer === n,
    title: n === 1 ? 'Nummer 1: nur für Goalies' : undefined,
    onclick: () => bei({ nummer: zustand.nummer === n ? null : n }),
    }, String(n), n === 1 ? h('sup', null, 'G') : null);
  });
  const detail = h('div', { class: 'karte detail', 'data-testid': 'detail' });
  if (zustand.nummer === null) {
    detail.append(h('span', { class: 'leise' }, `${frei.length} Nummern frei für Jahrgang ${zustand.jahrgang} (gilt auch für ${zustand.jahrgang - 1} und ${zustand.jahrgang + 1}).`));
  } else {
    const bs = gesperrt.get(zustand.nummer) ?? [];
    detail.append(h('h3', null, `Nummer ${zustand.nummer}`));
    if (!bs.length) detail.append('Frei.');
    for (const x of bs) detail.append(h('div', null, `${x.name} (Jg. ${x.geburtsjahr}) – ${beziehungText(x.geburtsjahr, zustand.jahrgang)}`));
  }
  return h('div', null,
    h('div', { class: 'auswahl' }, auswahl('Jahrgang des Spielers', jahre.map((j) => ({ wert: j, text: String(j) })), zustand.jahrgang,
      (v) => bei({ jahrgang: Number(v), nummer: null }))),
    h('div', { class: 'raster', 'data-testid': 'raster' }, ...kacheln),
    legende({ jahrgang: zustand.jahrgang }), detail);
}
