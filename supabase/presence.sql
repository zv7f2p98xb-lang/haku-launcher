-- Canlı Haku durumu: kim çevrimiçi, hangi sürümde/profilde, isterse hangi sunucuda.
-- Neyin paylaşılacağına kullanıcı karar verir (Haku yalnızca izin verilen alanları yazar);
-- satırı yalnızca kabul edilmiş arkadaşlar okuyabilir. Supabase SQL Editor'de bir kez çalıştırın.

create table if not exists public.presence (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  status text not null,
  mc_version text,
  loader text,
  profile_name text,
  server text,
  hosting boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint presence_status check (status in ('online', 'playing')),
  constraint presence_version check (mc_version is null or (length(mc_version) between 1 and 64 and mc_version ~ '^[A-Za-z0-9._+ -]+$')),
  constraint presence_loader check (loader is null or loader in ('vanilla', 'fabric', 'quilt', 'forge', 'neoforge')),
  constraint presence_name check (profile_name is null or length(profile_name) <= 48),
  constraint presence_server check (server is null or (length(server) <= 261 and server ~ '^[A-Za-z0-9.-]{1,255}(:[0-9]{1,5})?$')),
  constraint presence_playing check (status = 'playing' or (mc_version is null and loader is null and profile_name is null and server is null and not hosting))
);

alter table public.presence enable row level security;

-- Zamanı sunucu belirler
create or replace function public.presence_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists presence_touch on public.presence;
create trigger presence_touch
  before insert or update on public.presence
  for each row execute function public.presence_touch();

drop policy if exists "haku presence: read own or friends" on public.presence;
drop policy if exists "haku presence: insert own" on public.presence;
drop policy if exists "haku presence: update own" on public.presence;
drop policy if exists "haku presence: delete own" on public.presence;

create policy "haku presence: read own or friends" on public.presence
  for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and ((f.requester_id = auth.uid() and f.addressee_id = user_id)
          or (f.requester_id = user_id and f.addressee_id = auth.uid()))
    )
  );

create policy "haku presence: insert own" on public.presence
  for insert to authenticated with check (user_id = auth.uid());

create policy "haku presence: update own" on public.presence
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "haku presence: delete own" on public.presence
  for delete to authenticated using (user_id = auth.uid());
