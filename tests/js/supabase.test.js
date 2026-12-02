import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiFehler, createClient, hashAuswerten, jwtPayload, linkFehlerText,
} from '../../docs/js/supabase.js';
import { ladeDaten, ladeRolle } from '../../docs/js/daten.js';

const URL = 'https://projekt.supabase.co';
const KEY = 'sb_publishable_test';

/** Unsigniertes Test-JWT (der Client liest nur die Nutzdaten). */
function jwt(payload) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.sig`;
}

function speicher() {
  const m = new Map();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    _m: m,
  };
}

/** fetch-Attrappe: Antworten aus einer Liste, Aufrufe werden protokolliert. */
function fetchAttrappe(antworten) {
  const aufrufe = [];
  const f = async (url, init = {}) => {
    aufrufe.push({ url, ...init });
    const a = typeof antworten === 'function' ? antworten(url, init, aufrufe.length) : antworten.shift();
    const status = a.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => a.body ?? {},
      text: async () => (a.body === undefined ? '' : JSON.stringify(a.body)),
    };
  };
  f.aufrufe = aufrufe;
  return f;
}

test('JWT-Nutzdaten lesen, auch mit Umlauten', () => {
  const p = jwtPayload(jwt({ sub: 'abc', email: 'jörg@verein.at', exp: 123 }));
  assert.deepEqual(p, { sub: 'abc', email: 'jörg@verein.at', exp: 123 });
});

test('Fragment nach dem E-Mail-Link auswerten', () => {
  const r = hashAuswerten('#access_token=AT&refresh_token=RT&expires_in=3600&token_type=bearer&type=magiclink');
  assert.deepEqual(r, { tokens: { access_token: 'AT', refresh_token: 'RT', expires_in: 3600 } });
  const f = hashAuswerten('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid');
  assert.deepEqual(f, { fehler: { code: 'otp_expired', text: 'Email link is invalid' } });
  assert.deepEqual(hashAuswerten(''), {});
  assert.deepEqual(hashAuswerten('#etwas=anderes'), {});
});

test('Fehlertexte sind verständlich', () => {
  assert.match(linkFehlerText('otp_expired'), /abgelaufen/);
  assert.match(linkFehlerText('access_denied'), /ungültig/);
  assert.match(linkFehlerText('xyz'), /nicht geklappt/);
});

test('init übernimmt Tokens aus dem Link und speichert die Sitzung', () => {
  const st = speicher();
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const c = createClient({ url: URL, key: KEY, storage: st, fetchImpl: fetchAttrappe([]) });
  const r = c.init(`#access_token=${jwt({ sub: 'u1', email: 'a@b.at', exp })}&refresh_token=RT&expires_in=3600`);
  assert.deepEqual(r, {});
  assert.equal(c.session?.user.id, 'u1');
  assert.equal(c.session?.user.email, 'a@b.at');
  assert.ok(st._m.has('rn.session'));
  // Neuer Client liest die gespeicherte Sitzung
  assert.equal(createClient({ url: URL, key: KEY, storage: st, fetchImpl: fetchAttrappe([]) }).session?.user.id, 'u1');
});

test('init meldet Link-Fehler und lässt keine Sitzung zurück', () => {
  const c = createClient({ url: URL, key: KEY, storage: speicher(), fetchImpl: fetchAttrappe([]) });
  const r = c.init('#error=access_denied&error_code=otp_expired');
  assert.match(r.fehler ?? '', /abgelaufen/);
  assert.equal(c.session, null);
});

test('Anmeldelink: richtige Anfrage, keine Neuanlage von Nutzern', async () => {
  const f = fetchAttrappe([{ status: 200, body: {} }]);
  const c = createClient({ url: URL, key: KEY, storage: speicher(), fetchImpl: f });
  await c.anmeldelinkSenden('a@b.at', 'https://verein.github.io/rueckennummern/');
  const a = f.aufrufe[0];
  assert.equal(a.url, `${URL}/auth/v1/otp?redirect_to=${encodeURIComponent('https://verein.github.io/rueckennummern/')}`);
  assert.equal(a.method, 'POST');
  assert.equal(a.headers.apikey, KEY);
  assert.deepEqual(JSON.parse(a.body), { email: 'a@b.at', create_user: false });
});

test('Anmeldelink: unbekannte Adresse verrät sich nicht, Limit wird gemeldet', async () => {
  const unbekannt = createClient({
    url: URL, key: KEY, storage: speicher(),
    fetchImpl: fetchAttrappe([{ status: 422, body: { error_code: 'otp_disabled' } }]),
  });
  await unbekannt.anmeldelinkSenden('x@y.at', 'https://x/');

  const limit = createClient({
    url: URL, key: KEY, storage: speicher(),
    fetchImpl: fetchAttrappe([{ status: 429, body: { error_code: 'over_email_send_rate_limit' } }]),
  });
  await assert.rejects(() => limit.anmeldelinkSenden('x@y.at', 'https://x/'), (e) => e instanceof ApiFehler && e.status === 429 && /zu viele/i.test(e.message));
});

function mitSitzung(antworten, { exp } = {}) {
  const st = speicher();
  const f = fetchAttrappe(antworten);
  const c = createClient({ url: URL, key: KEY, storage: st, fetchImpl: f });
  const ablauf = exp ?? Math.floor(Date.now() / 1000) + 3600;
  c.init(`#access_token=${jwt({ sub: 'u1', email: 'a@b.at', exp: ablauf })}&refresh_token=RT`);
  return { c, f, st };
}

test('Datenabfrage sendet Schlüssel und Token', async () => {
  const { c, f } = mitSitzung([{ status: 200, body: [{ id: 1 }] }]);
  const zeilen = await c.getAlle('spieler', 'select=id');
  assert.deepEqual(zeilen, [{ id: 1 }]);
  const a = f.aufrufe[0];
  assert.equal(a.url, `${URL}/rest/v1/spieler?select=id`);
  assert.equal(a.headers.apikey, KEY);
  assert.match(a.headers.Authorization, /^Bearer /);
  assert.equal(a.headers.Range, '0-999');
});

test('getAlle blättert über mehrere Seiten', async () => {
  const seite = (n, von) => Array.from({ length: n }, (_, i) => ({ id: von + i }));
  const { c, f } = mitSitzung([
    { status: 206, body: seite(1000, 0) },
    { status: 206, body: seite(1000, 1000) },
    { status: 200, body: seite(5, 2000) },
  ]);
  const alle = await c.getAlle('spieler');
  assert.equal(alle.length, 2005);
  assert.deepEqual(f.aufrufe.map((a) => a.headers.Range), ['0-999', '1000-1999', '2000-2999']);
});

test('Datenbankfehler werden mit Meldung und Code weitergegeben', async () => {
  const { c } = mitSitzung([{ status: 400, body: { code: 'NR101', message: 'Jahrgangsregel: Nummer 17 ...' } }]);
  await assert.rejects(() => c.rpc('nummer_vergeben', { p_spieler: 1, p_nummer: 17 }),
    (e) => e instanceof ApiFehler && e.code === 'NR101' && /Jahrgangsregel/.test(e.message));
});

test('Abgelaufenes Token wird vor der Anfrage erneuert', async () => {
  const neu = jwt({ sub: 'u1', email: 'a@b.at', exp: Math.floor(Date.now() / 1000) + 3600 });
  const { c, f } = mitSitzung([
    { status: 200, body: { access_token: neu, refresh_token: 'RT2', expires_in: 3600 } },
    { status: 200, body: [] },
  ], { exp: Math.floor(Date.now() / 1000) - 10 });
  await c.getAlle('mannschaft');
  assert.match(f.aufrufe[0].url, /\/auth\/v1\/token\?grant_type=refresh_token$/);
  assert.deepEqual(JSON.parse(f.aufrufe[0].body), { refresh_token: 'RT' });
  assert.equal(f.aufrufe[1].headers.Authorization, `Bearer ${neu}`);
  assert.equal(c.session?.refresh_token, 'RT2');
});

test('Bei 401 wird einmal erneuert und wiederholt', async () => {
  const neu = jwt({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 });
  const { c, f } = mitSitzung([
    { status: 401, body: { message: 'JWT expired' } },
    { status: 200, body: { access_token: neu, refresh_token: 'RT2' } },
    { status: 200, body: [{ id: 7 }] },
  ]);
  assert.deepEqual(await c.getAlle('mannschaft'), [{ id: 7 }]);
  assert.equal(f.aufrufe.length, 3);
});

test('Scheitert die Erneuerung, wird man abgemeldet', async () => {
  const { c, st } = mitSitzung([
    { status: 401, body: {} },
    { status: 400, body: { error: 'invalid_grant' } },
  ]);
  let abgemeldet = false;
  c.beiAbmeldung(() => { abgemeldet = true; });
  await assert.rejects(() => c.getAlle('mannschaft'), (e) => e instanceof ApiFehler && e.status === 401);
  assert.equal(c.session, null);
  assert.equal(st._m.has('rn.session'), false);
  assert.ok(abgemeldet);
});

test('Gleichzeitige Erneuerungen laufen nur einmal', async () => {
  const neu = jwt({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 });
  let tokenAufrufe = 0;
  const { c } = mitSitzung((url) => {
    if (url.includes('/auth/v1/token')) { tokenAufrufe++; return { body: { access_token: neu, refresh_token: 'RT2' } }; }
    return { body: [] };
  }, { exp: Math.floor(Date.now() / 1000) - 10 });
  await Promise.all([c.getAlle('a'), c.getAlle('b'), c.getAlle('c')]);
  assert.equal(tokenAufrufe, 1);
});

test('Abmelden löscht die Sitzung lokal, auch wenn der Server nicht erreichbar ist', async () => {
  const st = speicher();
  const c = createClient({ url: URL, key: KEY, storage: st, fetchImpl: async () => { throw new Error('offline'); } });
  c.init(`#access_token=${jwt({ sub: 'u1', exp: Math.floor(Date.now() / 1000) + 3600 })}&refresh_token=RT`);
  await c.abmelden();
  assert.equal(c.session, null);
  assert.equal(st._m.size, 0);
});

test('Ohne Sitzung wird keine Datenabfrage gesendet', async () => {
  const f = fetchAttrappe([]);
  const c = createClient({ url: URL, key: KEY, storage: speicher(), fetchImpl: f });
  await assert.rejects(() => c.getAlle('spieler'), (e) => e instanceof ApiFehler && e.status === 401);
  assert.equal(f.aufrufe.length, 0);
});

test('Rolle und Daten laden mit den richtigen Abfragen', async () => {
  const antworten = {
    profil: [{ rolle: 'office' }],
    mannschaft: [{ id: 1, name: 'U7', x: 7 }],
    einstellung: [{ aktuelle_saison: 2026, max_hochspielen: 1 }],
    spieler: [], spielernummer: [], kader: [], reserve: [],
  };
  const { c, f } = mitSitzung((url) => {
    const tabelle = url.split('/rest/v1/')[1].split('?')[0];
    return { body: antworten[tabelle] };
  });
  assert.equal(await ladeRolle(c, 'u1'), 'office');
  const d = await ladeDaten(c);
  assert.equal(d.einstellung.aktuelle_saison, 2026);
  assert.equal(d.mannschaften[0].name, 'U7');
  const urls = f.aufrufe.map((a) => a.url.replace(URL, ''));
  assert.ok(urls.includes('/rest/v1/profil?select=rolle&id=eq.u1'));
  assert.ok(urls.includes('/rest/v1/spielernummer?select=spieler_id,nummer&gueltig_bis=is.null'));
});

test('Unbekannte oder fehlende Rolle gilt als "keine"', async () => {
  const { c } = mitSitzung([{ body: [] }]);
  assert.equal(await ladeRolle(c, 'u1'), 'keine');
  const { c: c2 } = mitSitzung([{ body: [{ rolle: 'superuser' }] }]);
  assert.equal(await ladeRolle(c2, 'u1'), 'keine');
});
