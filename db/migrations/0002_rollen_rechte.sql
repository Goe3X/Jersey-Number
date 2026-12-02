-- Rückennummern-App – Rollen, Zugriffsregeln (RLS), Rechte, Änderungsprotokoll
-- Setzt Supabase voraus (Schema auth, Rollen anon/authenticated, auth.uid()).
--
-- Rollen (Tabelle profil):
--   keine  – angemeldet, aber ohne Zugriff (Standard für neue Nutzer)
--   lesen  – darf alles lesen
--   office – darf Spieler, Nummern, Kader und Reserven bearbeiten, Protokoll lesen
--   admin  – zusätzlich: Mannschaften, Einstellungen, Rollen, Löschen von Spielern/Nummern
-- Die Rolle "anon" (nicht angemeldet) hat keinerlei Rechte.

-- ---------------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------------

create type public.app_rolle as enum ('keine', 'lesen', 'office', 'admin');

create table public.profil (
  id       uuid primary key references auth.users (id) on delete cascade,
  email    text,
  rolle    public.app_rolle not null default 'keine',
  erstellt timestamptz not null default now()
);

-- Änderungsprotokoll: wird nur von Triggern geschrieben, kein Nutzer kann es verändern
create table public.protokoll (
  id           bigint generated always as identity primary key,
  zeit         timestamptz not null default now(),
  nutzer_id    uuid,                          -- bewusst ohne Fremdschlüssel
  tabelle      text not null,
  aktion       text not null,
  datensatz_id text,
  alt          jsonb,
  neu          jsonb
);
create index protokoll_zeit on public.protokoll (zeit desc);
create index protokoll_tabelle_datensatz on public.protokoll (tabelle, datensatz_id);

-- ---------------------------------------------------------------------------
-- Hilfsfunktionen für die Zugriffsregeln (private, SECURITY DEFINER)
-- ---------------------------------------------------------------------------

create function private.rolle() returns public.app_rolle
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.rolle from public.profil p where p.id = (select auth.uid())),
    'keine'::public.app_rolle)
$$;

create function private.darf_lesen() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.rolle() in ('lesen', 'office', 'admin')
$$;

create function private.darf_schreiben() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.rolle() in ('office', 'admin')
$$;

create function private.ist_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.rolle() = 'admin'
$$;

-- ---------------------------------------------------------------------------
-- Trigger: Protokoll und Profil für neue Nutzer
-- ---------------------------------------------------------------------------

create function private.protokollieren() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.protokoll (nutzer_id, tabelle, aktion, datensatz_id, alt, neu)
  values (
    (select auth.uid()),
    tg_table_name,
    tg_op,
    case when tg_op = 'DELETE' then to_jsonb(old) ->> 'id' else to_jsonb(new) ->> 'id' end,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end);
  return null;
end $$;

create trigger protokoll_mannschaft    after insert or update or delete on public.mannschaft
  for each row execute function private.protokollieren();
create trigger protokoll_einstellung   after insert or update or delete on public.einstellung
  for each row execute function private.protokollieren();
create trigger protokoll_spieler       after insert or update or delete on public.spieler
  for each row execute function private.protokollieren();
create trigger protokoll_spielernummer after insert or update or delete on public.spielernummer
  for each row execute function private.protokollieren();
create trigger protokoll_kader         after insert or update or delete on public.kader
  for each row execute function private.protokollieren();
create trigger protokoll_reserve       after insert or update or delete on public.reserve
  for each row execute function private.protokollieren();
create trigger protokoll_profil        after insert or update or delete on public.profil
  for each row execute function private.protokollieren();

create function private.neuer_nutzer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profil (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger neuer_nutzer after insert on auth.users
  for each row execute function private.neuer_nutzer();

-- bereits vorhandene Nutzer (falls es welche gibt) bekommen ein Profil ohne Rechte
insert into public.profil (id, email)
select id, email from auth.users
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.mannschaft    enable row level security;
alter table public.einstellung   enable row level security;
alter table public.spieler       enable row level security;
alter table public.spielernummer enable row level security;
alter table public.kader         enable row level security;
alter table public.reserve       enable row level security;
alter table public.profil        enable row level security;
alter table public.protokoll     enable row level security;

-- mannschaft: lesen ab "lesen", ändern nur Admin
create policy mannschaft_select on public.mannschaft for select to authenticated
  using ((select private.darf_lesen()));
create policy mannschaft_insert on public.mannschaft for insert to authenticated
  with check ((select private.ist_admin()));
create policy mannschaft_update on public.mannschaft for update to authenticated
  using ((select private.ist_admin())) with check ((select private.ist_admin()));
create policy mannschaft_delete on public.mannschaft for delete to authenticated
  using ((select private.ist_admin()));

-- einstellung: lesen ab "lesen", ändern nur Admin (Saisonwechsel, Hochspiel-Grenze)
create policy einstellung_select on public.einstellung for select to authenticated
  using ((select private.darf_lesen()));
create policy einstellung_update on public.einstellung for update to authenticated
  using ((select private.ist_admin())) with check ((select private.ist_admin()));

-- spieler und spielernummer: lesen ab "lesen", anlegen/ändern Office, löschen nur Admin
create policy spieler_select on public.spieler for select to authenticated
  using ((select private.darf_lesen()));
create policy spieler_insert on public.spieler for insert to authenticated
  with check ((select private.darf_schreiben()));
create policy spieler_update on public.spieler for update to authenticated
  using ((select private.darf_schreiben())) with check ((select private.darf_schreiben()));
create policy spieler_delete on public.spieler for delete to authenticated
  using ((select private.ist_admin()));

create policy spielernummer_select on public.spielernummer for select to authenticated
  using ((select private.darf_lesen()));
create policy spielernummer_insert on public.spielernummer for insert to authenticated
  with check ((select private.darf_schreiben()));
create policy spielernummer_update on public.spielernummer for update to authenticated
  using ((select private.darf_schreiben())) with check ((select private.darf_schreiben()));
create policy spielernummer_delete on public.spielernummer for delete to authenticated
  using ((select private.ist_admin()));

-- kader und reserve: lesen ab "lesen", alles andere Office
create policy kader_select on public.kader for select to authenticated
  using ((select private.darf_lesen()));
create policy kader_insert on public.kader for insert to authenticated
  with check ((select private.darf_schreiben()));
create policy kader_update on public.kader for update to authenticated
  using ((select private.darf_schreiben())) with check ((select private.darf_schreiben()));
create policy kader_delete on public.kader for delete to authenticated
  using ((select private.darf_schreiben()));

create policy reserve_select on public.reserve for select to authenticated
  using ((select private.darf_lesen()));
create policy reserve_insert on public.reserve for insert to authenticated
  with check ((select private.darf_schreiben()));
create policy reserve_update on public.reserve for update to authenticated
  using ((select private.darf_schreiben())) with check ((select private.darf_schreiben()));
create policy reserve_delete on public.reserve for delete to authenticated
  using ((select private.darf_schreiben()));

-- profil: jeder sieht sein eigenes Profil, Admin sieht alle und vergibt Rollen
create policy profil_select on public.profil for select to authenticated
  using (id = (select auth.uid()) or (select private.ist_admin()));
create policy profil_update on public.profil for update to authenticated
  using ((select private.ist_admin())) with check ((select private.ist_admin()));

-- protokoll: nur Office und Admin dürfen lesen, niemand schreibt direkt
create policy protokoll_select on public.protokoll for select to authenticated
  using ((select private.darf_schreiben()));

-- ---------------------------------------------------------------------------
-- Rechte: nichts ist von selbst offen
-- ---------------------------------------------------------------------------

-- Bestehende und künftige Standardrechte entziehen (Supabase vergibt sonst u. a. TRUNCATE)
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

-- Tabellen (die Zeilen-Rechte regeln die Policies oben)
grant select on public.mannschaft, public.einstellung, public.spieler, public.spielernummer,
                public.kader, public.reserve, public.profil, public.protokoll
  to authenticated;
grant insert, update, delete on public.mannschaft, public.spieler, public.spielernummer,
                                public.kader, public.reserve
  to authenticated;
grant update on public.einstellung to authenticated;
grant update (rolle) on public.profil to authenticated;      -- nur die Rolle ist änderbar

-- Interne Funktionen: erreichbar für angemeldete Nutzer (Trigger und Policies laufen mit deren
-- Rechten), aber das Schema private wird nicht über die Data API veröffentlicht.
revoke all on all functions in schema private from public, anon;
grant usage on schema private to authenticated;
grant execute on all functions in schema private to authenticated;

-- App-Funktionen (RPC)
grant execute on function public.nummer_vergeben(integer, integer) to authenticated;
grant execute on function public.freie_nummern(integer, integer, integer, integer) to authenticated;
