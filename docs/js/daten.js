// @ts-check
// Lädt die Vereinsdaten für die Anzeige. Die Datenmenge ist klein (ein Verein), deshalb werden
// die Tabellen vollständig geladen und im Browser zusammengesetzt.

/** @typedef {import('./regeln.js').Daten} Daten */
/** @typedef {'keine' | 'lesen' | 'office' | 'admin'} Rolle */

export const ROLLEN_TEXT = /** @type {const} */ ({
  keine: 'Kein Zugriff',
  lesen: 'Lesen',
  office: 'Office',
  admin: 'Admin',
});

/**
 * @param {ReturnType<typeof import('./supabase.js').createClient>} client
 * @param {string} userId
 * @returns {Promise<Rolle>}
 */
export async function ladeRolle(client, userId) {
  const zeilen = await client.getAlle('profil', `select=rolle&id=eq.${encodeURIComponent(userId)}`);
  const rolle = zeilen[0]?.rolle;
  return rolle === 'lesen' || rolle === 'office' || rolle === 'admin' ? rolle : 'keine';
}

/**
 * @param {ReturnType<typeof import('./supabase.js').createClient>} client
 * @returns {Promise<Daten>}
 */
export async function ladeDaten(client) {
  const [mannschaften, einstellung, spieler, nummern, kader, reserve] = await Promise.all([
    client.getAlle('mannschaft', 'select=id,name,x&order=x'),
    client.getAlle('einstellung', 'select=aktuelle_saison,max_hochspielen'),
    client.getAlle('spieler', 'select=id,name,geburtsjahr,aktiv,spielposition&order=name'),
    client.getAlle('spielernummer', 'select=spieler_id,nummer&gueltig_bis=is.null'),
    client.getAlle('kader', 'select=spieler_id,mannschaft_id,saison,art,funktion'),
    client.getAlle('reserve', 'select=id,mannschaft_id,saison,nummer,bemerkung&order=nummer'),
  ]);
  if (!einstellung[0]) throw new Error('Einstellungen fehlen in der Datenbank');
  return { mannschaften, einstellung: einstellung[0], spieler, nummern, kader, reserve };
}
