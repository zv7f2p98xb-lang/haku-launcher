-- ===========================================================================
-- Haku: sesli sohbet (arkadaşlarla birebir arama + Squad sesli odaları)
-- SQL Editor'a yapıştırıp bir kez çalıştırın; tekrar çalıştırmak güvenlidir. squads.sql'den SONRA çalıştırın.
--
-- Ses doğrudan kullanıcılar arasında (WebRTC, şifreli) gider; sunucudan yalnızca bağlantı kurulumu mesajları geçer.
-- Oda adları:
--   voice:sq:<squad uuid>            → yalnızca o Squad'ın üyeleri
--   voice:dm:<uuid küçük>:<uuid büyük> → yalnızca bu iki kişi ve yalnızca arkadaşlarsa
-- - voice_sessions: kim hangi odada (20 sn'de bir yenilenir; 60 sn yenilenmeyen satır yok sayılır)
-- - realtime.messages kuralları: Realtime "private" kanallarına yalnızca odaya girme hakkı olanlar bağlanır
-- ===========================================================================

create or replace function public.voice_room_allowed(p_room text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  parts text[];
  a uuid;
  b uuid;
begin
  if auth.uid() is null or p_room is null or char_length(p_room) > 100 then
    return false;
  end if;
  parts := string_to_array(p_room, ':');
  if parts[1] <> 'voice' then
    return false;
  end if;
  if parts[2] = 'sq' and array_length(parts, 1) = 3 and parts[3] ~ '^[0-9a-f-]{36}$' then
    return public.is_squad_member(parts[3]::uuid);
  end if;
  if parts[2] = 'dm' and array_length(parts, 1) = 4
     and parts[3] ~ '^[0-9a-f-]{36}$' and parts[4] ~ '^[0-9a-f-]{36}$' and parts[3] < parts[4] then
    a := parts[3]::uuid;
    b := parts[4]::uuid;
    return auth.uid() in (a, b) and public.squad_is_friend(a, b);
  end if;
  return false;
end;
$$;
revoke all on function public.voice_room_allowed(text) from public, anon;
grant execute on function public.voice_room_allowed(text) to authenticated;

-- --- Kim hangi odada ---
create table if not exists public.voice_sessions (
  user_id uuid primary key references public.haku_users (id) on delete cascade default auth.uid(),
  room text not null,
  muted boolean not null default false,
  joined_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now(),
  constraint voice_sessions_room check (room ~ '^voice:(sq:[0-9a-f-]{36}|dm:[0-9a-f-]{36}:[0-9a-f-]{36})$')
);
create index if not exists voice_sessions_room_idx on public.voice_sessions (room);
alter table public.voice_sessions enable row level security;

-- Zaman damgaları sunucuda; oda değişince katılma zamanı sıfırlanır
create or replace function public.voice_sessions_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.heartbeat_at := now();
  if tg_op = 'INSERT' or new.room is distinct from old.room then
    new.joined_at := now();
  else
    new.joined_at := old.joined_at;
  end if;
  return new;
end;
$$;
drop trigger if exists voice_sessions_stamp on public.voice_sessions;
create trigger voice_sessions_stamp before insert or update on public.voice_sessions
  for each row execute function public.voice_sessions_stamp();

drop policy if exists "haku voice: read rooms I can join" on public.voice_sessions;
drop policy if exists "haku voice: insert own" on public.voice_sessions;
drop policy if exists "haku voice: update own" on public.voice_sessions;
drop policy if exists "haku voice: delete own" on public.voice_sessions;
create policy "haku voice: read rooms I can join" on public.voice_sessions for select to authenticated
  using (user_id = auth.uid() or public.voice_room_allowed(room));
create policy "haku voice: insert own" on public.voice_sessions for insert to authenticated
  with check (user_id = auth.uid() and public.voice_room_allowed(room));
create policy "haku voice: update own" on public.voice_sessions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.voice_room_allowed(room));
create policy "haku voice: delete own" on public.voice_sessions for delete to authenticated
  using (user_id = auth.uid());

-- --- Realtime özel kanalları: bağlantı kurulumu mesajları ve odadakiler listesi ---
drop policy if exists "haku voice: realtime receive" on realtime.messages;
drop policy if exists "haku voice: realtime send" on realtime.messages;
create policy "haku voice: realtime receive" on realtime.messages for select to authenticated
  using (realtime.messages.extension in ('broadcast', 'presence') and public.voice_room_allowed((select realtime.topic())));
create policy "haku voice: realtime send" on realtime.messages for insert to authenticated
  with check (realtime.messages.extension in ('broadcast', 'presence') and public.voice_room_allowed((select realtime.topic())));
