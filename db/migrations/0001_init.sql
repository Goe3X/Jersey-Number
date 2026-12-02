-- Rückennummern-App – Datenmodell und Prüflogik
-- PostgreSQL 15+ (Supabase-kompatibel)
--
-- Regeln
--   1. Nummernbereich 1–98 (0 und 99 gesperrt)
--   2. Jahrgangsregel:   Eine Spielernummer ist über Jahrgang J-1, J und J+1 eindeutig.
--   3. Mannschaftsregel: In einer Mannschaft und Saison ist jede Nummer nur einmal
--                        vergeben (spielberechtigte Spieler + Reserven).
--   4. Spielberechtigung: Jahrgang >= Saison - x + 1 (x aus "Ux") und höchstens
--                        `max_hochspielen` Mannschaftsstufen über der eigenen Altersklasse.
--   5. Art 'training':   keine Alters- und keine Nummernprüfung in dieser Mannschaft.
--
-- Saison = Startjahr (2026 für 2026/27). Die Mannschaftsregel wird nur für die
-- aktuelle und zukünftige Saisons geprüft; vergangene Saisons gelten als abgeschlossen.
--
-- Schemas
--   public  – Tabellen und die beiden App-Funktionen nummer_vergeben() / freie_nummern()
--   private – interne Prüffunktionen und Trigger (nicht über die Data API erreichbar)
-- Alle Funktionen haben einen festen, leeren search_path und verwenden qualifizierte Namen.

create schema if not exists private;

-- ---------------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------------

create table einstellung (
  id              boolean  primary key default true check (id),   -- genau eine Zeile
  aktuelle_saison smallint not null,                              -- Startjahr
  max_hochspielen smallint not null default 1 check (max_hochspielen >= 0)
);

insert into einstellung (aktuelle_saison)
values (case when extract(month from current_date) >= 7
             then extract(year from current_date)::smallint
             else (extract(year from current_date) - 1)::smallint end);

create table mannschaft (
  id   integer  generated always as identity primary key,
  name text     not null unique,                                  -- z. B. 'U8'
  x    smallint not null unique check (x between 1 and 30)        -- "unter x Jahre"
);

create table spieler (
  id          integer  generated always as identity primary key,
  name        text     not null check (length(btrim(name)) > 0),
  geburtsjahr smallint not null check (geburtsjahr between 1980 and 2100),
  aktiv       boolean  not null default true
);

create table spielernummer (
  id          integer  generated always as identity primary key,
  spieler_id  integer  not null references spieler (id) on delete cascade,
  nummer      smallint not null,
  gueltig_von date     not null default current_date,
  gueltig_bis date,                                               -- null = aktuell
  constraint spielernummer_bereich  check (nummer between 1 and 98),
  constraint spielernummer_zeitraum check (gueltig_bis is null or gueltig_bis >= gueltig_von)
);

create unique index spielernummer_eine_aktuelle
  on spielernummer (spieler_id) where gueltig_bis is null;
create index spielernummer_aktuell_nummer
  on spielernummer (nummer) where gueltig_bis is null;

create type kader_art as enum ('spielberechtigt', 'training');

create table kader (
  id            integer   generated always as identity primary key,
  spieler_id    integer   not null references spieler (id) on delete cascade,
  mannschaft_id integer   not null references mannschaft (id),
  saison        smallint  not null,
  art           kader_art not null default 'spielberechtigt',
  unique (spieler_id, mannschaft_id, saison)
);
create index kader_mannschaft_saison on kader (mannschaft_id, saison);

create table reserve (
  id            integer  generated always as identity primary key,
  mannschaft_id integer  not null references mannschaft (id),
  saison        smallint not null,
  nummer        smallint not null,
  bemerkung     text,
  constraint reserve_bereich check (nummer between 1 and 98)
);
create index reserve_mannschaft_saison on reserve (mannschaft_id, saison);

-- ---------------------------------------------------------------------------
-- Prüffunktionen (private)
-- ---------------------------------------------------------------------------

create function private.saison_aktuell() returns smallint
language sql stable set search_path = '' as $$
  select aktuelle_saison from public.einstellung
$$;

-- Regel 2
create function private.pruefe_jahrgangsregel(p_spieler integer, p_nummer integer, p_geburtsjahr integer)
returns void language plpgsql set search_path = '' as $$
declare
  v_name text;
  v_jahr integer;
begin
  -- Gleichzeitige Vergaben derselben Nummer nacheinander abarbeiten
  perform pg_advisory_xact_lock(1, p_nummer);

  select s.name, s.geburtsjahr into v_name, v_jahr
    from public.spielernummer sn
    join public.spieler s on s.id = sn.spieler_id
   where sn.gueltig_bis is null
     and sn.nummer = p_nummer
     and sn.spieler_id <> p_spieler
     and abs(s.geburtsjahr - p_geburtsjahr) <= 1
   limit 1;

  if found then
    raise exception 'Jahrgangsregel: Nummer % ist bereits an % (Jahrgang %) vergeben',
      p_nummer, v_name, v_jahr
      using errcode = 'NR101';
  end if;
end $$;

-- Regel 3 (für eine Mannschaft und Saison)
create function private.pruefe_mannschaft(p_mannschaft integer, p_saison integer)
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

-- Regel 4
create function private.pruefe_spielberechtigung(p_spieler integer, p_mannschaft integer, p_saison integer)
returns void language plpgsql set search_path = '' as $$
declare
  v_jahr      integer;
  v_name      text;
  v_x         integer;
  v_mname     text;
  v_aeltester integer;
  v_eigene_x  integer;
  v_eigene    text;
  v_stufen    integer;
  v_max       integer;
begin
  select geburtsjahr, name into v_jahr, v_name from public.spieler where id = p_spieler;
  select x, name into v_x, v_mname from public.mannschaft where id = p_mannschaft;

  v_aeltester := p_saison - v_x + 1;
  if v_jahr < v_aeltester then
    raise exception 'Spielberechtigung: % (Jahrgang %) ist für die % in Saison % zu alt (ältester erlaubter Jahrgang: %)',
      v_name, v_jahr, v_mname, p_saison, v_aeltester
      using errcode = 'NR103';
  end if;

  -- Eigene Altersklasse: kleinste Mannschaft, für die der Spieler alt genug (jung genug) ist
  select m.x, m.name into v_eigene_x, v_eigene
    from public.mannschaft m
   where v_jahr >= p_saison - m.x + 1
   order by m.x
   limit 1;

  select count(*) into v_stufen from public.mannschaft where x > v_eigene_x and x <= v_x;
  select max_hochspielen into v_max from public.einstellung;

  if v_stufen > v_max then
    raise exception 'Spielberechtigung: % (Jahrgang %) darf höchstens % Stufe(n) über der eigenen Altersklasse % spielen, nicht in der %',
      v_name, v_jahr, v_max, v_eigene, v_mname
      using errcode = 'NR103';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Trigger (private)
-- ---------------------------------------------------------------------------

create function private.trg_spielernummer_vor() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.gueltig_bis is null then
    perform private.pruefe_jahrgangsregel(
      new.spieler_id, new.nummer,
      (select geburtsjahr from public.spieler where id = new.spieler_id));
  end if;
  return new;
end $$;

create trigger spielernummer_vor
  before insert or update on spielernummer
  for each row execute function private.trg_spielernummer_vor();

create function private.trg_spielernummer_nach() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.gueltig_bis is null then
    perform private.pruefe_mannschaft(k.mannschaft_id, k.saison)
      from public.kader k
     where k.spieler_id = new.spieler_id
       and k.art = 'spielberechtigt'
       and k.saison >= private.saison_aktuell();
  end if;
  return null;
end $$;

create trigger spielernummer_nach
  after insert or update on spielernummer
  for each row execute function private.trg_spielernummer_nach();

create function private.trg_kader_vor() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.art = 'spielberechtigt' then
    perform private.pruefe_spielberechtigung(new.spieler_id, new.mannschaft_id, new.saison);
  end if;
  return new;
end $$;

create trigger kader_vor
  before insert or update on kader
  for each row execute function private.trg_kader_vor();

create function private.trg_kader_nach() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.art = 'spielberechtigt' then
    perform private.pruefe_mannschaft(new.mannschaft_id, new.saison);
  end if;
  return null;
end $$;

create trigger kader_nach
  after insert or update on kader
  for each row execute function private.trg_kader_nach();

create function private.trg_reserve_nach() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform private.pruefe_mannschaft(new.mannschaft_id, new.saison);
  return null;
end $$;

create trigger reserve_nach
  after insert or update on reserve
  for each row execute function private.trg_reserve_nach();

-- Austritt: aktuelle Nummer wird frei, die Historie bleibt erhalten
create function private.trg_spieler_austritt() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.aktiv and not new.aktiv then
    update public.spielernummer
       set gueltig_bis = greatest(current_date, gueltig_von)
     where spieler_id = new.id and gueltig_bis is null;
  end if;
  return null;
end $$;

create trigger spieler_austritt
  after update of aktiv on spieler
  for each row execute function private.trg_spieler_austritt();

-- Korrektur des Geburtsjahrs: Regeln 2 und 4 neu prüfen
create function private.trg_spieler_geburtsjahr() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_nummer integer;
begin
  if new.geburtsjahr is distinct from old.geburtsjahr then
    select nummer into v_nummer
      from public.spielernummer where spieler_id = new.id and gueltig_bis is null;
    if found then
      perform private.pruefe_jahrgangsregel(new.id, v_nummer, new.geburtsjahr);
    end if;

    perform private.pruefe_spielberechtigung(k.spieler_id, k.mannschaft_id, k.saison)
      from public.kader k
     where k.spieler_id = new.id
       and k.art = 'spielberechtigt'
       and k.saison >= private.saison_aktuell();
  end if;
  return null;
end $$;

create trigger spieler_geburtsjahr
  after update of geburtsjahr on spieler
  for each row execute function private.trg_spieler_geburtsjahr();

-- ---------------------------------------------------------------------------
-- App-Funktionen (public, SECURITY INVOKER)
-- ---------------------------------------------------------------------------

-- Nummer wechseln: alte Nummer wird beendet (Historie), neue wird vergeben.
-- Schlägt die neue Vergabe fehl, bleibt die alte Nummer unverändert.
create function public.nummer_vergeben(p_spieler integer, p_nummer integer)
returns void language plpgsql set search_path = '' as $$
begin
  update public.spielernummer
     set gueltig_bis = greatest(current_date, gueltig_von)
   where spieler_id = p_spieler and gueltig_bis is null;

  insert into public.spielernummer (spieler_id, nummer) values (p_spieler, p_nummer);
end $$;

-- Nummernvorschlag: alle Nummern, die nach Regel 2 (und bei Angabe einer Mannschaft
-- auch nach Regel 3) frei sind. p_spieler schließt einen bestehenden Spieler aus,
-- damit dessen eigene Nummer als frei gilt.
create function public.freie_nummern(
  p_geburtsjahr integer,
  p_mannschaft  integer default null,
  p_saison      integer default null,
  p_spieler     integer default null
) returns table (frei integer)
language sql stable set search_path = '' as $$
  select n
    from generate_series(1, 98) as n
   where not exists (
           select 1
             from public.spielernummer sn
             join public.spieler s on s.id = sn.spieler_id
            where sn.gueltig_bis is null
              and sn.nummer = n
              and sn.spieler_id is distinct from p_spieler
              and abs(s.geburtsjahr - p_geburtsjahr) <= 1)
     and (p_mannschaft is null or not (
           exists (
             select 1
               from public.kader k
               join public.spielernummer sn on sn.spieler_id = k.spieler_id and sn.gueltig_bis is null
              where k.mannschaft_id = p_mannschaft
                and k.saison = p_saison
                and k.art = 'spielberechtigt'
                and sn.nummer = n
                and k.spieler_id is distinct from p_spieler)
           or exists (
             select 1
               from public.reserve r
              where r.mannschaft_id = p_mannschaft
                and r.saison = p_saison
                and r.nummer = n)))
   order by n
$$;
