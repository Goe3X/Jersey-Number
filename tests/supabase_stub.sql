-- Minimaler Nachbau der Supabase-Umgebung für lokale Tests:
-- Rollen werden im Cluster angelegt (conftest), hier das Schema auth mit auth.uid().

create schema auth;

create table auth.users (
  id    uuid primary key default gen_random_uuid(),
  email text
);

-- wie bei Supabase: Nutzer-ID aus den JWT-Claims der Sitzung
create function auth.uid() returns uuid
language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
