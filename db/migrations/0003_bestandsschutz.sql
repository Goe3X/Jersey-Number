-- Bestandsschutz für Altfehler
--
-- Im Bestand gibt es Nummern, die gegen die Regeln verstoßen (Fehler aus der Vergangenheit).
-- Diese sollen erfasst werden können und weitere Arbeit nicht blockieren:
--
--  1. Erfassen: Nur der Admin darf über die Funktionen bestand_* Daten ohne Regelprüfung anlegen.
--  2. Weiterarbeiten: Die Prüfungen lehnen nur noch ab, wenn eine Änderung einen NEUEN Konflikt
--     erzeugt. Bestehende Konflikte anderer Nummern, unveränderte Zeilen und die Korrektur eines
--     falschen Geburtsjahrs werden nicht mehr beanstandet.
--  3. Auflösen: Wer einen Konflikt beseitigt (z. B. durch eine neue Nummer), wird normal geprüft.

-- Bestandsmodus: nur wirksam für den Admin und nur innerhalb der bestand_*-Funktionen.
create function private.bestand_modus() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(current_setting('rn.bestand', true), '') = 'on' and private.ist_admin()
$$;

-- ---------------------------------------------------------------------------
-- Prüffunktionen: nur noch neue Konflikte
-- ---------------------------------------------------------------------------

-- Regel 2. p_altes_jahr: bei Korrektur des Geburtsjahrs bleiben Spieler außer Acht, die schon
-- vorher im Konflikt standen.
drop function private.pruefe_jahrgangsregel(integer, integer, integer);
create function private.pruefe_jahrgangsregel(
  p_spieler integer, p_nummer integer, p_geburtsjahr integer, p_altes_jahr integer default null
) returns void language plpgsql set search_path = '' as $$
declare
  v_name text;
  v_jahr integer;
begin
  perform pg_advisory_xact_lock(1, p_nummer);

  select s.name, s.geburtsjahr into v_name, v_jahr
    from public.spielernummer sn
    join public.spieler s on s.id = sn.spieler_id
   where sn.gueltig_bis is null
     and sn.nummer = p_nummer
     and sn.spieler_id <> p_spieler
     and abs(s.geburtsjahr - p_geburtsjahr) <= 1
     and (p_altes_jahr is null or abs(s.geburtsjahr - p_altes_jahr) > 1)
   limit 1;

  if found then
    raise exception 'Jahrgangsregel: Nummer % ist bereits an % (Jahrgang %) vergeben',
      p_nummer, v_name, v_jahr
      using errcode = 'NR101';
  end if;
end $$;

-- Regel 3. p_nummern: nur diese Nummern prüfen (die gerade geänderten); null = alle.
drop function private.pruefe_mannschaft(integer, integer);
create function private.pruefe_mannschaft(p_mannschaft integer, p_saison integer, p_nummern integer[] default null)
returns void language plpgsql set search_path = '' as $$
declare
  v_nummer   integer;
  v_besitzer text;
  v_name     text;
begin
  if p_saison < private.saison_aktuell() then
    return;
  end if;

  perform pg_advisory_xact_lock(2, p_mannschaft);

  select t.nummer into v_nummer
    from (
      select sn.nummer
        from public.kader k
        join public.spielernummer sn on sn.spieler_id = k.spieler_id and sn.gueltig_bis is null
       where k.mannschaft_id = p_mannschaft and k.saison = p_saison and k.art = 'spielberechtigt'
      union all
      select r.nummer
        from public.reserve r
       where r.mannschaft_id = p_mannschaft and r.saison = p_saison
    ) t
   where p_nummern is null or t.nummer = any (p_nummern)
   group by t.nummer
  having count(*) > 1
   order by t.nummer
   limit 1;

  if found then
    select name into v_name from public.mannschaft where id = p_mannschaft;

    select string_agg(o.bezeichnung, ', ' order by o.bezeichnung) into v_besitzer
      from (
        select s.name as bezeichnung
          from public.kader k
          join public.spielernummer sn on sn.spieler_id = k.spieler_id and sn.gueltig_bis is null
          join public.spieler s on s.id = k.spieler_id
         where k.mannschaft_id = p_mannschaft and k.saison = p_saison
           and k.art = 'spielberechtigt' and sn.nummer = v_nummer
        union all
        select 'Reserve'
          from public.reserve r
         where r.mannschaft_id = p_mannschaft and r.saison = p_saison and r.nummer = v_nummer
      ) o;

    raise exception 'Mannschaftsregel: Nummer % ist in der % (Saison %/%) mehrfach vergeben (%)',
      v_nummer, v_name, p_saison, lpad(((p_saison + 1) % 100)::text, 2, '0'), v_besitzer
      using errcode = 'NR102';
  end if;
end $$;

-- Regel 4: Fehlertext oder null, wenn der Spieler spielberechtigt ist.
create function private.spielberechtigung_fehler(p_name text, p_jahr integer, p_mannschaft integer, p_saison integer)
returns text language plpgsql stable set search_path = '' as $$
declare
  v_x         integer;
  v_mname     text;
  v_aeltester integer;
  v_eigene_x  integer;
  v_eigene    text;
  v_stufen    integer;
  v_max       integer;
begin
  select x, name into v_x, v_mname from public.mannschaft where id = p_mannschaft;

  v_aeltester := p_saison - v_x + 1;
  if p_jahr < v_aeltester then
    return format('Spielberechtigung: %s (Jahrgang %s) ist für die %s in Saison %s zu alt (ältester erlaubter Jahrgang: %s)',
      p_name, p_jahr, v_mname, p_saison, v_aeltester);
  end if;

  select m.x, m.name into v_eigene_x, v_eigene
    from public.mannschaft m
   where p_jahr >= p_saison - m.x + 1
   order by m.x
   limit 1;

  select count(*) into v_stufen from public.mannschaft where x > v_eigene_x and x <= v_x;
  select max_hochspielen into v_max from public.einstellung;

  if v_stufen > v_max then
    return format('Spielberechtigung: %s (Jahrgang %s) darf höchstens %s Stufe(n) über der eigenen Altersklasse %s spielen, nicht in der %s',
      p_name, p_jahr, v_max, v_eigene, v_mname);
  end if;
  return null;
end $$;

create or replace function private.pruefe_spielberechtigung(p_spieler integer, p_mannschaft integer, p_saison integer)
returns void language plpgsql set search_path = '' as $$
declare
  s      public.spieler;
  v_text text;
begin
  select * into s from public.spieler where id = p_spieler;
  v_text := private.spielberechtigung_fehler(s.name, s.geburtsjahr, p_mannschaft, p_saison);
  if v_text is not null then
    raise exception '%', v_text using errcode = 'NR103';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Trigger: unveränderte Zeilen und Bestandsmodus überspringen
-- ---------------------------------------------------------------------------

create or replace function private.trg_spielernummer_vor() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.gueltig_bis is not null or private.bestand_modus() then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.gueltig_bis is null
     and old.nummer = new.nummer and old.spieler_id = new.spieler_id then
    return new;   -- nichts an der Vergabe geändert
  end if;
  perform private.pruefe_jahrgangsregel(
    new.spieler_id, new.nummer,
    (select geburtsjahr from public.spieler where id = new.spieler_id));
  return new;
end $$;

create or replace function private.trg_spielernummer_nach() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.gueltig_bis is not null or private.bestand_modus() then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.gueltig_bis is null
     and old.nummer = new.nummer and old.spieler_id = new.spieler_id then
    return null;
  end if;
  perform private.pruefe_mannschaft(k.mannschaft_id, k.saison, array[new.nummer])
    from public.kader k
   where k.spieler_id = new.spieler_id
     and k.art = 'spielberechtigt'
     and k.saison >= private.saison_aktuell();
  return null;
end $$;

create or replace function private.trg_kader_vor() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.art <> 'spielberechtigt' or private.bestand_modus() then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.art = 'spielberechtigt' and old.spieler_id = new.spieler_id
     and old.mannschaft_id = new.mannschaft_id and old.saison = new.saison then
    return new;
  end if;
  perform private.pruefe_spielberechtigung(new.spieler_id, new.mannschaft_id, new.saison);
  return new;
end $$;

create or replace function private.trg_kader_nach() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.art <> 'spielberechtigt' or private.bestand_modus() then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.art = 'spielberechtigt' and old.spieler_id = new.spieler_id
     and old.mannschaft_id = new.mannschaft_id and old.saison = new.saison then
    return null;
  end if;
  perform private.pruefe_mannschaft(
    new.mannschaft_id, new.saison,
    array(select nummer from public.spielernummer where spieler_id = new.spieler_id and gueltig_bis is null));
  return null;
end $$;

create or replace function private.trg_reserve_nach() returns trigger
language plpgsql set search_path = '' as $$
begin
  if private.bestand_modus() then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.mannschaft_id = new.mannschaft_id
     and old.saison = new.saison and old.nummer = new.nummer then
    return null;
  end if;
  perform private.pruefe_mannschaft(new.mannschaft_id, new.saison, array[new.nummer]);
  return null;
end $$;

-- Korrektur des Geburtsjahrs: nur ablehnen, was dadurch NEU in Konflikt gerät.
-- (Die Korrektur eines Fehlers im Bestand darf nie an diesem Fehler scheitern.)
create or replace function private.trg_spieler_geburtsjahr() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_nummer integer;
  k        record;
  v_neu    text;
  v_alt    text;
begin
  if new.geburtsjahr is not distinct from old.geburtsjahr or private.bestand_modus() then
    return null;
  end if;

  select nummer into v_nummer
    from public.spielernummer where spieler_id = new.id and gueltig_bis is null;
  if found then
    perform private.pruefe_jahrgangsregel(new.id, v_nummer, new.geburtsjahr, old.geburtsjahr);
  end if;

  for k in
    select mannschaft_id, saison from public.kader
     where spieler_id = new.id and art = 'spielberechtigt' and saison >= private.saison_aktuell()
  loop
    v_neu := private.spielberechtigung_fehler(new.name, new.geburtsjahr, k.mannschaft_id, k.saison);
    if v_neu is not null then
      v_alt := private.spielberechtigung_fehler(old.name, old.geburtsjahr, k.mannschaft_id, k.saison);
      if v_alt is null then
        raise exception '%', v_neu using errcode = 'NR103';
      end if;
    end if;
  end loop;
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- Bestand erfassen (nur Admin, ohne Regelprüfung)
-- ---------------------------------------------------------------------------

create function public.bestand_nummer_setzen(p_spieler integer, p_nummer integer)
returns void language plpgsql set search_path = '' as $$
begin
  if not private.ist_admin() then
    raise exception 'Bestandsdaten darf nur der Admin erfassen' using errcode = '42501';
  end if;
  perform set_config('rn.bestand', 'on', true);
  update public.spielernummer
     set gueltig_bis = greatest(current_date, gueltig_von)
   where spieler_id = p_spieler and gueltig_bis is null;
  insert into public.spielernummer (spieler_id, nummer) values (p_spieler, p_nummer);
  perform set_config('rn.bestand', 'off', true);
end $$;

create function public.bestand_kader(
  p_spieler integer, p_mannschaft integer, p_saison integer, p_art public.kader_art default 'spielberechtigt'
) returns void language plpgsql set search_path = '' as $$
begin
  if not private.ist_admin() then
    raise exception 'Bestandsdaten darf nur der Admin erfassen' using errcode = '42501';
  end if;
  perform set_config('rn.bestand', 'on', true);
  insert into public.kader (spieler_id, mannschaft_id, saison, art)
  values (p_spieler, p_mannschaft, p_saison, p_art);
  perform set_config('rn.bestand', 'off', true);
end $$;

create function public.bestand_reserve(
  p_mannschaft integer, p_saison integer, p_nummer integer, p_bemerkung text default null
) returns void language plpgsql set search_path = '' as $$
begin
  if not private.ist_admin() then
    raise exception 'Bestandsdaten darf nur der Admin erfassen' using errcode = '42501';
  end if;
  perform set_config('rn.bestand', 'on', true);
  insert into public.reserve (mannschaft_id, saison, nummer, bemerkung)
  values (p_mannschaft, p_saison, p_nummer, p_bemerkung);
  perform set_config('rn.bestand', 'off', true);
end $$;

-- ---------------------------------------------------------------------------
-- Rechte
-- ---------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
grant execute on function public.bestand_nummer_setzen(integer, integer) to authenticated;
grant execute on function public.bestand_kader(integer, integer, integer, public.kader_art) to authenticated;
grant execute on function public.bestand_reserve(integer, integer, integer, text) to authenticated;
