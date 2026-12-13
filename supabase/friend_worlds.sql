-- Arkadaş dünyaları: bir oyuncu Haku'da dünyasını "Open to LAN" ile açtığında e4mc'nin verdiği
-- internet adresi burada ilan edilir; yalnızca kabul edilmiş arkadaşlar görebilir.
-- Supabase SQL Editor'de bir kez çalıştırın (tekrar çalıştırmak güvenlidir).

create table if not exists public.friend_worlds (
  host_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  address text not null,
  mc_version text not null,
  loader text not null,
  profile_name text,
  updated_at timestamptz not null default now(),
  constraint friend_worlds_address check (
    length(address) <= 253 and address ~ '^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.e4mc\.link$'
  ),
  constraint friend_worlds_version check (length(mc_version) between 1 and 64 and mc_version ~ '^[A-Za-z0-9._+ -]+$'),
  constraint friend_worlds_loader check (loader in ('vanilla', 'fabric', 'quilt', 'forge', 'neoforge')),
  constraint friend_worlds_name check (profile_name is null or length(profile_name) <= 48)
);

alter table public.friend_worlds enable row level security;

-- Zaman damgasını sunucu belirler (istemci eski/ileri tarih yazamaz)
create or replace function public.friend_worlds_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists friend_worlds_touch on public.friend_worlds;
create trigger friend_worlds_touch
  before insert or update on public.friend_worlds
  for each row execute function public.friend_worlds_touch();

drop policy if exists "haku worlds: read own or friends" on public.friend_worlds;
drop policy if exists "haku worlds: insert own" on public.friend_worlds;
drop policy if exists "haku worlds: update own" on public.friend_worlds;
drop policy if exists "haku worlds: delete own" on public.friend_worlds;

create policy "haku worlds: read own or friends" on public.friend_worlds
  for select to authenticated
  using (
    host_id = auth.uid()
    or exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and ((f.requester_id = auth.uid() and f.addressee_id = host_id)
          or (f.requester_id = host_id and f.addressee_id = auth.uid()))
    )
  );

create policy "haku worlds: insert own" on public.friend_worlds
  for insert to authenticated with check (host_id = auth.uid());

create policy "haku worlds: update own" on public.friend_worlds
  for update to authenticated using (host_id = auth.uid()) with check (host_id = auth.uid());

create policy "haku worlds: delete own" on public.friend_worlds
  for delete to authenticated using (host_id = auth.uid());

-- Realtime: arkadaş dünyaları değiştiğinde (açılma/kapanma) istemcilere anlık bildirim
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'friend_worlds'
  ) then
    alter publication supabase_realtime add table public.friend_worlds;
  end if;
end $$;

-- Tek tıkla katılma (Haku 1.1.21+): ev sahibinin profil paketi (Minecraft sürümü, loader sürümü ve
-- Modrinth mod/shader/resource pack sürüm kimlikleri). Katılan Haku arkadaşa özel profili bununla
-- birebir eşitler. Dosya değil, yalnızca küçük bir kimlik listesi (en fazla 64 KB).
alter table public.friend_worlds add column if not exists pack jsonb;
alter table public.friend_worlds drop constraint if exists friend_worlds_pack;
alter table public.friend_worlds add constraint friend_worlds_pack check (
  pack is null or (jsonb_typeof(pack) = 'object' and pg_column_size(pack) <= 65536)
);
