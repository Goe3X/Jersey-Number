import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const require = createRequire(execSync('npm root -g').toString().trim() + '/');
const { chromium } = require('@playwright/test' in {} ? '@playwright/test' : 'playwright');

const DOCS = path.resolve('docs');
const SB = 'https://ghxjbuczwqcgvllshjqt.supabase.co';
const TYPEN = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let server, base, browser;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (extra = {}) => `${b64({ alg: 'HS256' })}.${b64({ sub: 'u1', email: 'jan@verein.at', exp: Math.floor(Date.now() / 1000) + 3600, ...extra })}.s`;

const DATEN = {
  mannschaft: [{ id: 1, name: 'U7', x: 7 }, { id: 2, name: 'U8', x: 8 }],
  einstellung: [{ aktuelle_saison: 2026, max_hochspielen: 1 }],
  spieler: [
    { id: 1, name: 'Anna', geburtsjahr: 2020, aktiv: true },
    { id: 2, name: 'Ben', geburtsjahr: 2019, aktiv: true, spielposition: 'G' },
    { id: 3, name: '<img src=x onerror=window.__xss=1>', geburtsjahr: 2019, aktiv: true },
  ],
  spielernummer: [{ spieler_id: 1, nummer: 17 }, { spieler_id: 2, nummer: 5 }, { spieler_id: 3, nummer: 9 }],
  kader: [
    { spieler_id: 1, mannschaft_id: 2, saison: 2026, art: 'spielberechtigt' },
    { spieler_id: 2, mannschaft_id: 2, saison: 2026, art: 'spielberechtigt', funktion: 'C' },
    { spieler_id: 3, mannschaft_id: 2, saison: 2026, art: 'training' },
  ],
  reserve: [{ id: 1, mannschaft_id: 2, saison: 2026, nummer: 40, bemerkung: 'Leihtrikot' }],
};

before(async () => {
  server = http.createServer((req, res) => {
    const p = path.join(DOCS, req.url.split('?')[0] === '/' ? 'index.html' : req.url.split('?')[0]);
    if (!p.startsWith(DOCS) || !fs.existsSync(p)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': TYPEN[path.extname(p)] ?? 'text/plain' }).end(fs.readFileSync(p));
  }).listen(0);
  base = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); server?.close(); });

/** Seite mit gemocktem Supabase; sitzung: Hash-Login simulieren. */
async function seite({ rolle = 'office', hash = '', gespeichert = false, otp } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const anfragen = [];
  await page.route(`${SB}/**`, async (route) => {
    const u = new URL(route.request().url());
    anfragen.push(`${route.request().method()} ${u.pathname}${u.search}`);
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.pathname === '/auth/v1/otp') return otp ? json(otp.status, otp.body) : json(200, {});
    if (u.pathname === '/auth/v1/logout') return json(204, {});
    if (u.pathname === '/rest/v1/profil') return json(200, rolle ? [{ rolle }] : []);
    const t = u.pathname.replace('/rest/v1/', '');
    return json(200, DATEN[t] ?? []);
  });
  if (gespeichert) {
    await page.addInitScript((s) => localStorage.setItem('rn.session', s), JSON.stringify({
      access_token: jwt(), refresh_token: 'RT', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', email: 'jan@verein.at' },
    }));
  }
  await page.goto(base + hash);
  return { page, anfragen, ctx };
}

test('ohne Anmeldung: Login-Maske und keine Datenabfrage', async () => {
  const { page, anfragen, ctx } = await seite();
  await page.getByText('Anmeldelink senden').waitFor();
  assert.deepEqual(anfragen, []);
  await ctx.close();
});

test('Anmeldelink anfordern zeigt neutrale Meldung', async () => {
  const { page, anfragen, ctx } = await seite();
  await page.fill('#email', 'jan@verein.at');
  await page.click('text=Anmeldelink senden');
  await page.getByText('Falls die Adresse freigeschaltet ist').waitFor();
  assert.ok(anfragen.some((a) => a.startsWith('POST /auth/v1/otp')));
  await ctx.close();
});

test('Zu viele Links: verständliche Fehlermeldung', async () => {
  const { page, ctx } = await seite({ otp: { status: 429, body: { error_code: 'over_email_send_rate_limit' } } });
  await page.fill('#email', 'jan@verein.at');
  await page.click('text=Anmeldelink senden');
  await page.getByText(/zu viele Links/).waitFor();
  await ctx.close();
});

test('abgelaufener Link zeigt Hinweis', async () => {
  const { page, ctx } = await seite({ hash: '#error=access_denied&error_code=otp_expired' });
  await page.getByText(/abgelaufen/).waitFor();
  assert.equal(await page.evaluate(() => location.hash), '');
  await ctx.close();
});

test('Link-Login: Tokens verschwinden aus der Adresszeile, Raster wird angezeigt', async () => {
  const { page, ctx } = await seite({ hash: `#access_token=${jwt()}&refresh_token=RT&expires_in=3600` });
  await page.locator('[data-testid=raster]').waitFor();
  assert.equal(await page.evaluate(() => location.hash), '');
  assert.equal(await page.locator('.kachel').count(), 98);
  await ctx.close();
});

test('Rolle "keine": Hinweis und nur die Profil-Abfrage', async () => {
  const { page, anfragen, ctx } = await seite({ rolle: 'keine', gespeichert: true });
  await page.getByText('Noch nicht freigeschaltet').waitFor();
  assert.deepEqual(anfragen.filter((a) => a.includes('/rest/v1/') && !a.includes('/profil')), []);
  await ctx.close();
});

test('Mannschaftsraster: Zustände, Hochspielen, Training, Reserve', async () => {
  const { page, ctx } = await seite({ gespeichert: true });
  await page.locator('[data-testid=raster]').waitFor();
  await page.selectOption('select >> nth=1', '2'); // U8
  const art = (n) => page.locator(`.kachel[data-nummer="${n}"]`).getAttribute('data-art');
  assert.equal(await art(17), 'belegt');
  assert.equal(await art(5), 'belegt');
  assert.equal(await art(9), 'frei');      // Training blockiert nicht
  assert.equal(await art(40), 'reserve');
  assert.equal(await art(1), 'frei');
  await page.click('.kachel[data-nummer="17"]');
  await page.locator('[data-testid=detail]').getByText('Anna (Jg. 2020)').waitFor();
  await page.getByText('spielt hoch (U6)'.replace('U6', 'U7')).waitFor();
  await page.getByText('Nur Training (1)').waitFor();
  await page.getByText('Leihtrikot').first().waitFor();
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  await ctx.close();
});

test('Position und Kapitän werden im Kader angezeigt, Nummer 1 ist als Goalie-Nummer markiert', async () => {
  const { page, ctx } = await seite({ gespeichert: true });
  await page.locator('[data-testid=raster]').waitFor();
  await page.selectOption('select >> nth=1', '2');
  const ben = page.locator('ul.liste li', { hasText: 'Ben' });
  assert.equal(await ben.locator('.funktion.C').textContent(), 'C');
  assert.equal(await ben.locator('.pos.G').textContent(), 'G');
  assert.equal(await page.locator('.kachel[data-nummer="1"]').getAttribute('title'), 'Nummer 1: nur für Goalies');
  await page.click('.kachel[data-nummer="5"]');
  await page.locator('[data-testid=detail]').getByText('Ben (Jg. 2019) · G').waitFor();
  await ctx.close();
});

test('Jahrgangsansicht: Nachbarjahrgänge sperren, übernächste nicht', async () => {
  const { page, ctx } = await seite({ gespeichert: true });
  await page.locator('[data-testid=raster]').waitFor();
  await page.click('role=tab[name="Jahrgang"]');
  await page.selectOption('select', '2020');
  const art = (n) => page.locator(`.kachel[data-nummer="${n}"]`).getAttribute('class');
  assert.match(await art(17), /belegt/);  // 2020 selbst: rot
  assert.match(await art(5), /drueber/);  // 2019 ist ein Jahrgang drüber (älter): orange
  assert.match(await art(1), /frei/);
  await page.selectOption('select', '2018');
  assert.match(await art(5), /drunter/);  // 2019 ist ein Jahrgang drunter (jünger): gelb
  assert.match(await art(17), /frei/);    // 2020 ist zwei Jahre entfernt
  await ctx.close();
});

test('Mannschaftsraster mit Jahrgang: drüber orange, drunter gelb, Reserve blau', async () => {
  const { page, ctx } = await seite({ gespeichert: true });
  await page.locator('[data-testid=raster]').waitFor();
  await page.selectOption('select >> nth=1', '2');   // U8
  await page.selectOption('select >> nth=2', '2020');
  const art = (n) => page.locator(`.kachel[data-nummer="${n}"]`).getAttribute('data-art');
  assert.equal(await art(17), 'belegt');   // gleicher Jahrgang
  assert.equal(await art(5), 'drueber');   // Ben, Jg. 2019
  assert.equal(await art(9), 'drueber');   // 2019, nur Training: gilt für die Jahrgangsregel trotzdem
  assert.equal(await art(40), 'reserve');  // Reserve bleibt blau
  assert.equal(await art(2), 'frei');
  await page.click('.kachel[data-nummer="5"]');
  await page.locator('[data-testid=detail]').getByText('Für Jahrgang 2020 gesperrt durch:').waitFor();
  await page.locator('[data-testid=detail]').getByText('Ben (Jg. 2019) – ein Jahrgang drüber (älter)').waitFor();
  await page.selectOption('select >> nth=2', '2018');
  assert.equal(await art(5), 'drunter');   // Jg. 2019 ist für 2018 ein Jahrgang drunter
  assert.equal(await art(17), 'belegt');   // 2020 ist weit weg, aber U8-Kader: Mannschaftsregel
  const legende = await page.locator('.legende').textContent();
  assert.match(legende, /Jg\. 2017 \(älter, drüber\)/);
  assert.match(legende, /Jg\. 2019 \(jünger, drunter\)/);
  await page.selectOption('select >> nth=2', '');
  assert.equal(await art(5), 'belegt');     // ohne Jahrgang wie bisher
  await ctx.close();
});

test('Abmelden löscht die Sitzung', async () => {
  const { page, anfragen, ctx } = await seite({ gespeichert: true });
  await page.locator('[data-testid=raster]').waitFor();
  await page.click('text=Abmelden');
  await page.getByText('Anmeldelink senden').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('rn.session')), null);
  assert.ok(anfragen.some((a) => a.startsWith('POST /auth/v1/logout')));
  await ctx.close();
});

test('Handy-Ansicht: Bildschirmfoto', async () => {
  const { page, ctx } = await seite({ gespeichert: true });
  await page.locator('[data-testid=raster]').waitFor();
  await page.selectOption('select >> nth=1', '2');
  await page.click('.kachel[data-nummer="17"]');
  await page.screenshot({ path: '/tmp/ansicht.png', fullPage: false });
  await ctx.close();
});
