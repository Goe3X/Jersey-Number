// @ts-check
// Schlanker Client für Supabase (Auth per E-Mail-Link + Daten über die REST-API),
// ohne Abhängigkeiten. Der Schlüssel ist der öffentliche "publishable" Key; geschützt sind die
// Daten durch Anmeldung und Row Level Security in der Datenbank.

const SESSION_KEY = 'rn.session';
const SEITENGROESSE = 1000;

export class ApiFehler extends Error {
  /**
   * @param {string} message
   * @param {number} [status]
   * @param {string} [code]
   */
  constructor(message, status = 0, code = '') {
    super(message);
    this.name = 'ApiFehler';
    this.status = status;
    this.code = code;
  }
}

/**
 * Liest die Nutzdaten eines JWT (ohne Signaturprüfung – die macht der Server).
 * @param {string} token
 * @returns {{ sub?: string, email?: string, exp?: number }}
 */
export function jwtPayload(token) {
  const teil = token.split('.')[1];
  if (!teil) throw new Error('Kein gültiges Token');
  const b64 = teil.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(teil.length / 4) * 4, '=');
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

/**
 * Wertet das URL-Fragment nach dem Klick auf den E-Mail-Link aus.
 * @param {string} hash
 * @returns {{ tokens?: { access_token: string, refresh_token: string, expires_in: number },
 *             fehler?: { code: string, text: string } }}
 */
export function hashAuswerten(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  if (p.get('error') || p.get('error_code')) {
    return {
      fehler: {
        code: p.get('error_code') ?? p.get('error') ?? '',
        text: p.get('error_description') ?? '',
      },
    };
  }
  const access = p.get('access_token');
  const refresh = p.get('refresh_token');
  if (access && refresh) {
    return {
      tokens: { access_token: access, refresh_token: refresh, expires_in: Number(p.get('expires_in') ?? 3600) },
    };
  }
  return {};
}

/**
 * Verständliche Meldung zu einem Fehlercode aus dem E-Mail-Link.
 * @param {string} code
 */
export function linkFehlerText(code) {
  if (code === 'otp_expired') return 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte fordere einen neuen an.';
  if (code === 'access_denied') return 'Der Link ist ungültig. Bitte fordere einen neuen an.';
  return 'Die Anmeldung über den Link hat nicht geklappt. Bitte fordere einen neuen an.';
}

/**
 * @typedef {object} Session
 * @property {string} access_token
 * @property {string} refresh_token
 * @property {number} expires_at   Unix-Sekunden
 * @property {{ id: string, email: string }} user
 */

/**
 * @param {object} optionen
 * @param {string} optionen.url         z. B. https://xyz.supabase.co
 * @param {string} optionen.key         publishable Key
 * @param {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} optionen.storage
 * @param {typeof fetch} [optionen.fetchImpl]
 * @param {() => number} [optionen.jetzt]  Millisekunden, für Tests
 */
export function createClient({ url, key, storage, fetchImpl = (u, i) => fetch(u, i), jetzt = () => Date.now() }) {
  /** @type {Session | null} */
  let session = laden();
  /** @type {Promise<void> | null} */
  let refreshLaeuft = null;
  /** @type {Set<() => void>} */
  const abmeldeHorcher = new Set();

  function laden() {
    try {
      const roh = storage.getItem(SESSION_KEY);
      return roh ? /** @type {Session} */ (JSON.parse(roh)) : null;
    } catch {
      return null;
    }
  }

  /** @param {Session | null} s */
  function speichern(s) {
    session = s;
    try {
      if (s) storage.setItem(SESSION_KEY, JSON.stringify(s));
      else storage.removeItem(SESSION_KEY);
    } catch {
      /* Speicher nicht verfügbar: Sitzung gilt nur bis zum Schließen */
    }
  }

  function lokalAbmelden() {
    speichern(null);
    for (const h of abmeldeHorcher) h();
  }

  /** @param {{ access_token: string, refresh_token: string, expires_in?: number }} t @returns {Session} */
  function ausTokens(t) {
    const p = jwtPayload(t.access_token);
    return {
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      expires_at: p.exp ?? Math.floor(jetzt() / 1000) + (t.expires_in ?? 3600),
      user: { id: p.sub ?? '', email: p.email ?? '' },
    };
  }

  async function erneuern() {
    if (!session) throw new ApiFehler('Nicht angemeldet', 401);
    if (!refreshLaeuft) {
      const rt = session.refresh_token;
      refreshLaeuft = (async () => {
        const res = await fetchImpl(`${url}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: { apikey: key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        });
        if (!res.ok) {
          lokalAbmelden();
          throw new ApiFehler('Die Sitzung ist abgelaufen. Bitte melde dich neu an.', 401);
        }
        speichern(ausTokens(await res.json()));
      })().finally(() => {
        refreshLaeuft = null;
      });
    }
    return refreshLaeuft;
  }

  async function tokenHolen() {
    if (!session) throw new ApiFehler('Nicht angemeldet', 401);
    if (session.expires_at - 60 < jetzt() / 1000) await erneuern();
    if (!session) throw new ApiFehler('Nicht angemeldet', 401);
    return session.access_token;
  }

  /**
   * @param {string} pfad
   * @param {{ method?: string, headers?: Record<string, string>, body?: unknown, wiederholt?: boolean }} [opt]
   * @returns {Promise<Response>}
   */
  async function anfrage(pfad, opt = {}) {
    const { method = 'GET', headers = {}, body, wiederholt = false } = opt;
    const token = await tokenHolen();
    const res = await fetchImpl(url + pfad, {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      if (wiederholt) {
        lokalAbmelden();
        throw new ApiFehler('Die Sitzung ist abgelaufen. Bitte melde dich neu an.', 401);
      }
      await erneuern();
      return anfrage(pfad, { method, headers, body, wiederholt: true });
    }
    if (!res.ok) {
      /** @type {{ message?: string, code?: string }} */
      const fehler = await res.json().catch(() => ({}));
      throw new ApiFehler(fehler.message ?? `Fehler ${res.status}`, res.status, fehler.code ?? '');
    }
    return res;
  }

  return {
    /** Aktuelle Sitzung oder null. */
    get session() {
      return session;
    },

    /**
     * Beim Start aufrufen: übernimmt Tokens aus dem URL-Fragment (Klick auf den E-Mail-Link).
     * @param {string} hash location.hash
     * @returns {{ fehler?: string }}
     */
    init(hash) {
      const r = hashAuswerten(hash);
      if (r.fehler) return { fehler: linkFehlerText(r.fehler.code) };
      if (r.tokens) {
        try {
          speichern(ausTokens(r.tokens));
        } catch {
          return { fehler: linkFehlerText('') };
        }
      }
      return {};
    },

    /**
     * Schickt den Anmeldelink. Nur bereits eingeladene Adressen bekommen einen (create_user: false).
     * Ob die Adresse bekannt ist, wird bewusst nicht verraten.
     * @param {string} email
     * @param {string} zielUrl Seite, auf die der Link zurückführt (muss in Supabase erlaubt sein)
     */
    async anmeldelinkSenden(email, zielUrl) {
      const res = await fetchImpl(`${url}/auth/v1/otp?redirect_to=${encodeURIComponent(zielUrl)}`, {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, create_user: false }),
      });
      if (res.ok) return;
      /** @type {{ error_code?: string, msg?: string, message?: string }} */
      const f = await res.json().catch(() => ({}));
      if (res.status === 422 || f.error_code === 'otp_disabled' || f.error_code === 'signup_disabled') return;
      if (res.status === 429 || f.error_code === 'over_email_send_rate_limit') {
        throw new ApiFehler('Es wurden zu viele Links angefordert. Bitte warte eine Weile und versuche es dann erneut.', 429, f.error_code ?? '');
      }
      throw new ApiFehler(f.msg ?? f.message ?? `Fehler ${res.status}`, res.status, f.error_code ?? '');
    },

    async abmelden() {
      const token = session?.access_token;
      lokalAbmelden();
      if (!token) return;
      try {
        await fetchImpl(`${url}/auth/v1/logout`, {
          method: 'POST',
          headers: { apikey: key, Authorization: `Bearer ${token}` },
        });
      } catch {
        /* Offline: lokal ist man bereits abgemeldet */
      }
    },

    /** @param {() => void} f Wird aufgerufen, wenn die Sitzung endet. */
    beiAbmeldung(f) {
      abmeldeHorcher.add(f);
    },

    /**
     * Liest alle Zeilen einer Tabelle (blättert über mehrere Seiten).
     * @param {string} tabelle
     * @param {string} [query] PostgREST-Filter, z. B. "select=id,name&order=name"
     * @returns {Promise<any[]>}
     */
    async getAlle(tabelle, query = '') {
      /** @type {any[]} */
      const alle = [];
      for (let von = 0; ; von += SEITENGROESSE) {
        const res = await anfrage(`/rest/v1/${tabelle}${query ? `?${query}` : ''}`, {
          headers: { 'Range-Unit': 'items', Range: `${von}-${von + SEITENGROESSE - 1}` },
        });
        const seite = /** @type {any[]} */ (await res.json());
        alle.push(...seite);
        if (seite.length < SEITENGROESSE) return alle;
      }
    },

    /**
     * Ruft eine Datenbankfunktion auf.
     * @param {string} name
     * @param {Record<string, unknown>} [args]
     * @returns {Promise<any>}
     */
    async rpc(name, args = {}) {
      const res = await anfrage(`/rest/v1/rpc/${name}`, { method: 'POST', body: args });
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    },
  };
}
