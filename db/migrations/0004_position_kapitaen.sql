-- Position (G/D/F) und Kapitänsfunktion (C/A)
--
--  * Position gehört zum Spieler (änderbar, Änderungen stehen im Protokoll).
--  * Die Nummer 1 ist Goalies vorbehalten (Goalies dürfen auch andere Nummern tragen).
--  * Funktion (C = Kapitän, A = Assistent) gehört zum Kaderplatz, also zu Mannschaft und Saison:
--    höchstens ein C und zwei A, nur für spielberechtigte Spieler.
--  * Wie bei den übrigen Regeln gilt Bestandsschutz: Ein bestehender Feldspieler mit der 1 wird
--    nicht beanstandet; abgelehnt wird nur, was neu in Konflikt gerät.

create type public.spielposition as enum ('G', 'D', 'F');   -- Goalie, Verteidiger, Stürmer
create type public.kader_funktion as enum ('C', 'A');       -- Captain, Assistant

alter table public.spieler add column spielposition public.spielposition;
alter table public.kader   add column funktion public.kader_funktion;

alter table public.kader add constraint kader_funktion_nur_spielberechtigt
  check (funktion is null or art = 'spielberechtigt');

-- höchstens ein Kapitän je Mannschaft und Saison
create unique index kader_ein_kapitaen on public.kader (mannschaft_id, saison) where funktion = 'C';

-- höchstens zwei Assistenten je Mannschaft und Saison
create function private.trg_kader_assistenten() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.funktion = 'A' and (tg_op = 'INSERT' or old.funktion is distinct from 'A'
                             or old.mannschaft_id <> new.mannschaft_id or old.saison <> new.saison) then
    perform pg_advisory_xact_lock(3, new.mannschaft_id);
    if (select count(*) from public.kader k
         where k.mannschaft_id = new.mannschaft_id and k.saison = new.saison
           and k.funktion = 'A' and k.spieler_id <> new.spieler_id) >= 2 then
      raise exception 'Funktion: In dieser Mannschaft und Saison gibt es bereits zwei Assistenten (A)'
        using errcode = 'NR105';
    end if;
  end if;
  return new;
end $$;

create trigger kader_assistenten
  before insert or update on public.kader
  for each row execute function private.trg_kader_assistenten();

-- Nummer 1 nur für Goalies: bei neuer Vergabe
create or replace function private.trg_spielernummer_vor() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_pos public.spielposition;
begin
  if new.gueltig_bis is not null or private.bestand_modus() then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.gueltig_bis is null
     and old.nummer = new.nummer and old.spieler_id = new.spieler_id then
    return new;
  end if;
  if new.nummer = 1 then
    select spielposition into v_pos from public.spieler where id = new.spieler_id;
    if v_pos is distinct from 'G' then
      raise exception 'Goalie-Regel: Die Nummer 1 ist Goalies vorbehalten (Position G erforderlich)'
        using errcode = 'NR104';
    end if;
  end if;
  perform private.pruefe_jahrgangsregel(
    new.spieler_id, new.nummer,
    (select geburtsjahr from public.spieler where id = new.spieler_id));
  return new;
end $$;

-- Ein Goalie mit der 1 darf nicht zum Feldspieler werden (neuer Konflikt)
create function private.trg_spieler_position() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.spielposition is distinct from old.spielposition
     and old.spielposition = 'G'
     and new.spielposition is distinct from 'G'
     and not private.bestand_modus()
     and exists (select 1 from public.spielernummer
                  where spieler_id = new.id and gueltig_bis is null and nummer = 1) then
    raise exception 'Goalie-Regel: % trägt die Nummer 1 und kann nicht Feldspieler werden, solange er sie hat', new.name
      using errcode = 'NR104';
  end if;
  return null;
end $$;

create trigger spieler_position
  after update of spielposition on public.spieler
  for each row execute function private.trg_spieler_position();

-- Grundlage für beide Varianten von freie_nummern (ohne Rücksicht auf die Position).
create function private.freie_nummern_basis(
  p_geburtsjahr integer, p_mannschaft integer, p_saison integer, p_spieler integer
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

-- Nummernvorschlag mit Position: Nummer 1 nur für Goalies.
create function public.freie_nummern(
  p_geburtsjahr integer,
  p_mannschaft  integer,
  p_saison      integer,
  p_spieler     integer,
  p_position    public.spielposition
) returns table (frei integer)
language sql stable set search_path = '' as $$
  select f.frei
    from private.freie_nummern_basis(p_geburtsjahr, p_mannschaft, p_saison, p_spieler) f
   where f.frei <> 1 or p_position = 'G'
   order by f.frei
$$;

create or replace function public.freie_nummern(
  p_geburtsjahr integer,
  p_mannschaft  integer default null,
  p_saison      integer default null,
  p_spieler     integer default null
) returns table (frei integer)
language sql stable set search_path = '' as $$
  select f.frei
    from private.freie_nummern_basis(p_geburtsjahr, p_mannschaft, p_saison, p_spieler) f
   where f.frei <> 1
   order by f.frei
$$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
grant execute on function public.freie_nummern(integer, integer, integer, integer, public.spielposition) to authenticated;
