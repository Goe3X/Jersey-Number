# Rückennummern-App

Verwaltung der Rückennummern für Spieler:innen im Eishockeyverein.

**Stand: Schritt 1 – Datenmodell und Prüflogik** (PostgreSQL, Supabase-kompatibel)

## Regeln

| # | Regel |
|---|-------|
| 1 | Nummern 1–98. 0 und 99 sind gesperrt. |
| 2 | **Jahrgangsregel:** Eine Spielernummer ist über Jahrgang J-1, J und J+1 eindeutig. |
| 3 | **Mannschaftsregel:** In einer Mannschaft und Saison ist jede Nummer nur einmal vergeben (spielberechtigte Spieler und Reserven). |
| 4 | **Spielberechtigung:** Jahrgang >= Saison − x + 1 (bei „Ux“) und höchstens `max_hochspielen` (Standard 1) Mannschaftsstufen über der eigenen Altersklasse. |
| 5 | **Nur Training:** keine Alters- und keine Nummernprüfung in dieser Mannschaft. |

Saison = Startjahr (2026 für 2026/27). Die Mannschaftsregel gilt für die aktuelle (`einstellung.aktuelle_saison`)
und zukünftige Saisons, vergangene Saisons sind eingefroren.

## Rollen und Zugriff (Schritt 2)

Anmeldung über Supabase Auth (E-Mail-Link). Jeder neue Nutzer bekommt automatisch ein Profil mit der Rolle `keine`
(sieht nichts). Der Admin vergibt die Rolle in der Tabelle `profil`.

| Rolle | Rechte |
|-------|--------|
| keine | kein Zugriff (auch nicht bei offener Selbstregistrierung) |
| lesen | alles lesen |
| office | zusätzlich Spieler, Nummern, Kader und Reserven bearbeiten; Reserven/Kader löschen; Protokoll lesen |
| admin | zusätzlich Mannschaften, Einstellungen (Saison, Hochspiel-Grenze), Rollen, Spieler/Nummern löschen |
| anon (nicht angemeldet) | keinerlei Rechte |

- Alle Tabellen haben Row Level Security. Es gibt keine automatische Freigabe über die Data API, jedes Recht ist
  ausdrücklich vergeben.
- Interne Funktionen liegen im Schema `private` (nicht über die Data API erreichbar). In `public` sind nur
  `nummer_vergeben` und `freie_nummern` aufrufbar.
- `protokoll` hält jede Änderung mit Nutzer und Zeitpunkt fest und ist für niemanden direkt beschreibbar.

## Annahmen (noch mit dem Trainer zu klären)

- Das Saisonjahr für die Altersgrenze ist das Startjahr der Saison.
- Ein Spieler hat in allen Mannschaften dieselbe Nummer.
- Eine Reserve gehört nur zur Mannschaft und prüft nicht nach Jahrgang.

## Aufbau

- `db/migrations/0001_init.sql` – Tabellen, Prüffunktionen, Trigger, Hilfsfunktionen
- `db/migrations/0002_rollen_rechte.sql` – Rollen, Zugriffsregeln (RLS), Rechte, Änderungsprotokoll
- `db/seed.sql` – Standard-Mannschaften U7–U16
- `tests/` – pytest-Tests gegen eine echte, temporäre PostgreSQL-Instanz (mit Nachbau der Supabase-Umgebung
  in `tests/supabase_stub.sql`)

Im Supabase-Projekt „Jersey Numbers“ (eu-west-1) eingespielt als `0001_init_schema_und_pruefregeln`,
`0002_seed_mannschaften` und `0003_rollen_rechte` (Seed als eigene Migration).

Wichtige Funktionen für die App:

- `nummer_vergeben(spieler_id, nummer)` – Nummer wechseln, Historie bleibt, bei Konflikt bleibt die alte Nummer
- `freie_nummern(geburtsjahr, mannschaft_id, saison, spieler_id)` – Nummernvorschlag nach Regel 2 und 3

## Tests ausführen

Voraussetzung: PostgreSQL-Server-Binaries (`/usr/lib/postgresql/*/bin`) und `pytest`.

```
python3 -m pytest -q
```

Der Test startet einen temporären Cluster (als Benutzer `postgres`, falls als root ausgeführt), legt das Schema
einmal als Vorlage an und gibt jedem Test eine frische Datenbank.

## Oberfläche (Schritt 3a, nur lesend)

Statische Web-App ohne Build-Schritt und ohne Abhängigkeiten im Ordner `docs/`
(wird über GitHub Pages veröffentlicht). Anmeldung per E-Mail-Link, Ansichten
„Mannschaft“ (Raster 1–98 je Mannschaft und Saison) und „Jahrgang“ (gesperrte/freie Nummern).

- `docs/js/regeln.js` – Regeln und Belegung im Browser (gleiche Testmatrix wie die DB)
- `docs/js/supabase.js` – Mini-Client (Anmeldung, Datenabfrage)
- `docs/js/daten.js`, `ui.js`, `main.js` – Laden, Ansichten, Start
- `docs/js/config.js` – Projekt-URL und öffentlicher Key

Tests: `node --test "tests/js/*.test.js"`, `node --test "tests/ui/*.test.mjs"` (Chrome, Supabase gemockt),
`tsc -p tsconfig.json` (Typprüfung).

### Veröffentlichen
1. GitHub-Repository anlegen, Inhalt dieses Ordners hochladen.
2. Settings → Pages → „Deploy from a branch“ → `main` / `/docs`.
3. Supabase → Authentication → URL Configuration: Site URL und Redirect URL auf
   `https://<benutzer>.github.io/<repo>/` setzen.

## Bestandsschutz, Position und Kapitän (Migrationen 0003/0004)

- **Altfehler:** Bestehende Regelverstöße werden vom Admin über `bestand_nummer_setzen`, `bestand_kader`
  und `bestand_reserve` ohne Prüfung erfasst. Danach lehnt die Datenbank nur noch **neue** Konflikte ab;
  bestehende blockieren andere Änderungen nicht. Konflikte lösen sich durch eine neue Nummer.
- **Position** (`spieler.spielposition`: G/D/F). **Nummer 1 nur für Goalies**; Goalies dürfen auch andere Nummern tragen.
  `freie_nummern(…, position)` liefert die 1 nur für G.
- **Funktion** (`kader.funktion`: C/A) je Mannschaft und Saison: höchstens ein C und zwei A, nur spielberechtigte Spieler.
- Testdaten im Projekt: Namen enden auf `[TEST]`, Reserven haben die Bemerkung „Test-Reserve“.
