// @ts-check
import { SUPABASE_KEY, SUPABASE_URL } from './config.js';
import { createClient } from './supabase.js';
import { ladeDaten, ladeRolle } from './daten.js';
import { ersetze, h, jahrgangAnsicht, keinZugriffAnsicht, kopf, loginAnsicht, mannschaftAnsicht } from './ui.js';

const wurzel = /** @type {HTMLElement} */ (document.getElementById('app'));
const client = createClient({ url: SUPABASE_URL, key: SUPABASE_KEY, storage: window.localStorage });

const start = client.init(location.hash);
if (location.hash) history.replaceState(null, '', location.pathname + location.search); // Tokens aus der Adresszeile entfernen
let loginFehler = start.fehler;
let loginInfo = '';

/** @type {{ tab: 'mannschaft' | 'jahrgang', saison: number, mannschaftId: number, jahrgang: number, fuerJahrgang: number | null, nummer: number | null }} */
const z = { tab: 'mannschaft', saison: 0, mannschaftId: 0, jahrgang: 0, fuerJahrgang: null, nummer: null };
/** @type {import('./regeln.js').Daten | null} */
let daten = null;
/** @type {'keine' | 'lesen' | 'office' | 'admin'} */
let rolle = 'keine';

function seitenUrl() {
  return location.origin + location.pathname;
}

function zeigeLogin() {
  ersetze(wurzel, loginAnsicht({
    fehler: loginFehler, info: loginInfo,
    beiSenden: async (email) => {
      try {
        await client.anmeldelinkSenden(email, seitenUrl());
        loginFehler = undefined;
        loginInfo = 'Falls die Adresse freigeschaltet ist, wurde ein Link verschickt. Schau auch im Spam-Ordner nach.';
      } catch (e) {
        loginInfo = '';
        loginFehler = e instanceof Error ? e.message : 'Unbekannter Fehler';
      }
      zeigeLogin();
    },
  }));
}

async function abmelden() {
  await client.abmelden();
  daten = null;
  loginFehler = undefined;
  loginInfo = '';
  zeigeLogin();
}

function zeichne() {
  if (!daten) return;
  const d = daten;
  const inhalt = h('main', null,
    h('nav', { class: 'tabs', role: 'tablist' },
      ...[['mannschaft', 'Mannschaft'], ['jahrgang', 'Jahrgang']].map(([id, text]) => h('button', {
        role: 'tab', 'aria-selected': z.tab === id, onclick: () => { z.tab = /** @type {any} */ (id); z.nummer = null; zeichne(); },
      }, text))),
    z.tab === 'mannschaft'
      ? mannschaftAnsicht({ daten: d, zustand: z, bei: (n) => { Object.assign(z, n); zeichne(); } })
      : jahrgangAnsicht({ daten: d, zustand: z, bei: (n) => { Object.assign(z, n); zeichne(); } }));
  ersetze(wurzel, kopf({ rolle, beiAbmelden: abmelden, beiNeuLaden: laden }), inhalt);
}

async function laden() {
  const sitzung = client.session;
  if (!sitzung) return zeigeLogin();
  ersetze(wurzel, h('p', { class: 'laden' }, 'Lädt …'));
  try {
    rolle = await ladeRolle(client, sitzung.user.id);
    if (rolle === 'keine') {
      return ersetze(wurzel, keinZugriffAnsicht({ email: sitzung.user.email, beiAbmelden: abmelden, beiNeuLaden: laden }));
    }
    daten = await ladeDaten(client);
    if (!z.saison) {
      z.saison = daten.einstellung.aktuelle_saison;
      z.mannschaftId = daten.mannschaften[0]?.id ?? 0;
      z.jahrgang = z.saison - 7;
    }
    zeichne();
  } catch (e) {
    if (!client.session) return; // Abmeldung wurde bereits angezeigt
    ersetze(wurzel, h('div', { class: 'karte login' }, h('h1', null, 'Das hat nicht geklappt'),
      h('div', { class: 'meldung fehler' }, e instanceof Error ? e.message : String(e)),
      h('button', { class: 'primaer', onclick: laden }, 'Erneut versuchen')));
  }
}

client.beiAbmeldung(() => {
  daten = null;
  loginFehler = 'Die Sitzung ist abgelaufen. Bitte melde dich neu an.';
  zeigeLogin();
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
await laden();
