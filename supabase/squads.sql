-- ===========================================================================
-- Haku: arkadaş grupları / Squads
-- Önce messages.sql ve message_packs.sql çalıştırılmış olmalı. SQL Editor'a yapıştırıp bir kez çalıştırın;
-- tekrar çalıştırmak güvenlidir.
--
-- Kurallar (RLS ve fonksiyonlarla sunucuda zorlanır, uygulamaya güvenilmez):
-- - Grup 3–10 kişidir. Kurucu kurarken en az 2 arkadaşını seçer; yalnızca KABUL EDİLMİŞ arkadaşlar eklenebilir.
-- - Grubu, üyeleri ve mesajları yalnızca üyeler görür. Mesajı yalnızca üye, kendi adına gönderir.
-- - Üye ekleme/çıkarma, yeniden adlandırma ve silme yalnızca kurucuya açıktır; herkes gruptan ayrılabilir.
--   Kurucu ayrılırsa en eski üye kurucu olur; son üye ayrılınca grup silinir.
-- - Mesajlar 1–1000 karakter; ek olarak mod paketi ya da dünya/sunucu duyurusu taşıyabilir.
-- - Hız sınırı: gönderen başına dakikada 30 grup mesajı; kişi başına en fazla 10 kurulmuş, 30 üye olunan grup.
-- Tablolara doğrudan yazma kapalıdır: değişiklikler aşağıdaki fonksiyonlarla yapılır.
-- ===========================================================================

create table if not exists public.squads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references public.haku_users (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint squads_name check (char_length(name) between 1 and 32 and name ~ '\S')
);

create table if not exists public.squad_members (
  squad_id uuid not null references public.squads (id) on delete cascade,
  user_id uuid not null references public.haku_users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key (squad_id, user_id)
);
create index if not exists squad_members_user_idx on public.squad_members (user_id);

create table if not exists public.squad_messages (
  id uuid primary key default gen_random_uuid(),
  squad_id uuid not null references public.squads (id) on delete cascade,
  sender_id uuid not null references public.haku_users (id) on delete cascade,
  body text not null,
  attachment jsonb,
  created_at timestamptz not null default now(),
  constraint squad_messages_body check (char_length(body) between 1 and 1000 and body ~ '\S'),
  constraint squad_messages_attachment check (
    attachment is null
    or (
      jsonb_typeof(attachment) = 'object'
      and pg_column_size(attachment) <= 65536
      and (
        (attachment ->> 'kind' = 'modpack'
          and jsonb_typeof(attachment -> 'items') = 'array'
          and jsonb_array_length(attachment -> 'items') between 1 and 300)
        or (attachment ->> 'kind' = 'world'
          and attachment ->> 'type' in ('lan', 'server')
          and char_length(coalesce(attachment ->> 'address', '')) between 1 and 261)
      )
    )
  )
);
create index if not exists squad_messages_squad_idx on public.squad_messages (squad_id, created_at desc);
create index if not exists squad_messages_sender_idx on public.squad_messages (sender_id, created_at desc);

alter table public.squads enable row level security;
alter table public.squad_members enable row level security;
alter table public.squad_messages enable row level security;

-- Üyelik kontrolü (RLS içinde kendi tablosuna tekrar sorgu atmamak için security definer)
create or replace function public.is_squad_member(p_squad uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.squad_members m where m.squad_id = p_squad and m.user_id = auth.uid());
$$;
revoke all on function public.is_squad_member(uuid) from public, anon;
grant execute on function public.is_squad_member(uuid) to authenticated;

create or replace function public.squad_is_friend(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_id = p_a and f.addressee_id = p_b) or (f.requester_id = p_b and f.addressee_id = p_a))
  );
$$;
revoke all on function public.squad_is_friend(uuid, uuid) from public, anon, authenticated;

-- RLS: okuma yalnızca üyelere; yazma yalnızca mesaj gönderme (diğer her şey fonksiyonlarla)
drop policy if exists "haku squads: members read" on public.squads;
drop policy if exists "haku squad members: members read" on public.squad_members;
drop policy if exists "haku squad messages: members read" on public.squad_messages;
drop policy if exists "haku squad messages: members send" on public.squad_messages;

create policy "haku squads: members read" on public.squads
  for select to authenticated using (public.is_squad_member(id));
create policy "haku squad members: members read" on public.squad_members
  for select to authenticated using (public.is_squad_member(squad_id));
create policy "haku squad messages: members read" on public.squad_messages
  for select to authenticated using (public.is_squad_member(squad_id));
create policy "haku squad messages: members send" on public.squad_messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.is_squad_member(squad_id));

-- Eklemede zamanı sunucu belirler; hız sınırı
create or replace function public.squad_messages_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.created_at := now();
  if (select count(*) from public.squad_messages m
      where m.sender_id = new.sender_id and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'haku_rate_limit' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists squad_messages_before_insert on public.squad_messages;
create trigger squad_messages_before_insert
  before insert on public.squad_messages
  for each row execute function public.squad_messages_before_insert();

-- --- Yardımcılar ---
create or replace function public.squad_require_user()
returns uuid
language plpgsql
stable
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  return auth.uid();
end;
$$;

create or replace function public.squad_clean_name(p_name text)
returns text
language plpgsql
immutable
as $$
declare
  v text := btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g'));
begin
  if char_length(v) < 1 or char_length(v) > 32 then
    raise exception 'haku_squad_name' using errcode = 'P0001';
  end if;
  return v;
end;
$$;

-- Eklenecek kişiler: kendisi hariç, tekrarsız, hepsi çağıranın kabul edilmiş arkadaşı
create or replace function public.squad_check_friends(p_me uuid, p_users uuid[])
returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  ids uuid[] := array(select distinct u from unnest(coalesce(p_users, '{}')) u where u is not null and u <> p_me);
  u uuid;
begin
  foreach u in array ids loop
    if not public.squad_is_friend(p_me, u) then
      raise exception 'haku_squad_not_friends' using errcode = 'P0001';
    end if;
    if (select count(*) from public.squad_members m where m.user_id = u) >= 30 then
      raise exception 'haku_squad_member_limit' using errcode = 'P0001';
    end if;
  end loop;
  return ids;
end;
$$;
revoke all on function public.squad_check_friends(uuid, uuid[]) from public, anon, authenticated;

-- --- İşlemler ---

-- Grup kurar; döner: yeni grubun id'si
create or replace function public.create_squad(p_name text, p_members uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.squad_require_user();
  v_name text := public.squad_clean_name(p_name);
  ids uuid[];
  new_id uuid;
begin
  ids := public.squad_check_friends(me, p_members);
  if coalesce(array_length(ids, 1), 0) < 2 or array_length(ids, 1) > 9 then
    raise exception 'haku_squad_size' using errcode = 'P0001';
  end if;
  if (select count(*) from public.squads s where s.owner_id = me) >= 10
     or (select count(*) from public.squad_members m where m.user_id = me) >= 30 then
    raise exception 'haku_squad_limit' using errcode = 'P0001';
  end if;
  insert into public.squads (name, owner_id) values (v_name, me) returning id into new_id;
  insert into public.squad_members (squad_id, user_id) select new_id, x from unnest(array_append(ids, me)) x;
  return new_id;
end;
$$;

-- Kurucu, kendi arkadaşlarını ekler (toplam 10'u geçemez)
create or replace function public.add_squad_members(p_squad uuid, p_members uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.squad_require_user();
  ids uuid[];
  added integer;
begin
  if not exists (select 1 from public.squads s where s.id = p_squad and s.owner_id = me) then
    raise exception 'haku_squad_not_owner' using errcode = 'P0001';
  end if;
  ids := array(
    select x from unnest(public.squad_check_friends(me, p_members)) x
    where not exists (select 1 from public.squad_members m where m.squad_id = p_squad and m.user_id = x)
  );
  if (select count(*) from public.squad_members m where m.squad_id = p_squad) + coalesce(array_length(ids, 1), 0) > 10 then
    raise exception 'haku_squad_size' using errcode = 'P0001';
  end if;
  insert into public.squad_members (squad_id, user_id) select p_squad, x from unnest(ids) x;
  get diagnostics added = row_count;
  return added;
end;
$$;

-- Kurucu bir üyeyi çıkarır
create or replace function public.remove_squad_member(p_squad uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.squad_require_user();
begin
  if not exists (select 1 from public.squads s where s.id = p_squad and s.owner_id = me) then
    raise exception 'haku_squad_not_owner' using errcode = 'P0001';
  end if;
  if p_user = me then
    raise exception 'haku_squad_use_leave' using errcode = 'P0001';
  end if;
  delete from public.squad_members m where m.squad_id = p_squad and m.user_id = p_user;
end;
$$;

-- Gruptan ayrıl: kurucuysan en eski üye kurucu olur; son kişiysen grup silinir
create or replace function public.leave_squad(p_squad uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.squad_require_user();
  heir uuid;
begin
  delete from public.squad_members m where m.squad_id = p_squad and m.user_id = me;
  if not found then
    raise exception 'haku_squad_not_member' using errcode = 'P0001';
  end if;
  select m.user_id into heir from public.squad_members m where m.squad_id = p_squad order by m.joined_at, m.user_id limit 1;
  if heir is null then
    delete from public.squads s where s.id = p_squad;
  else
    update public.squads s set owner_id = heir where s.id = p_squad and s.owner_id = me;
  end if;
end;
$$;

create or replace function public.rename_squad(p_squad uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.squad_require_user();
begin
  update public.squads s set name = public.squad_clean_name(p_name) where s.id = p_squad and s.owner_id = me;
  if not found then
    raise exception 'haku_squad_not_owner' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.delete_squad(p_squad uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.squad_require_user();
begin
  delete from public.squads s where s.id = p_squad and s.owner_id = me;
  if not found then
    raise exception 'haku_squad_not_owner' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.mark_squad_read(p_squad uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.squad_members m set last_read_at = now()
   where m.squad_id = p_squad and m.user_id = public.squad_require_user();
end;
$$;

-- Gruplarım: son mesaj ve okunmamış sayısıyla (RLS'e tabi)
create or replace function public.my_squads()
returns table (
  squad_id uuid, name text, owner_id uuid, created_at timestamptz, member_ids uuid[],
  last_body text, last_at timestamptz, last_sender uuid, unread integer
)
language sql
stable
security invoker
set search_path = public
as $$
  select s.id,
         s.name,
         s.owner_id,
         s.created_at,
         array(select m2.user_id from public.squad_members m2 where m2.squad_id = s.id order by m2.joined_at, m2.user_id),
         l.body,
         l.created_at,
         l.sender_id,
         (select count(*)::integer from public.squad_messages u
           where u.squad_id = s.id and u.sender_id <> auth.uid() and u.created_at > me.last_read_at)
  from public.squad_members me
  join public.squads s on s.id = me.squad_id
  left join lateral (
    select x.body, x.created_at, x.sender_id from public.squad_messages x
    where x.squad_id = s.id order by x.created_at desc limit 1
  ) l on true
  where me.user_id = auth.uid();
$$;

-- Yalnızca giriş yapmış kullanıcılar çağırabilir
do $$
declare f text;
begin
  foreach f in array array[
    'create_squad(text, uuid[])', 'add_squad_members(uuid, uuid[])', 'remove_squad_member(uuid, uuid)',
    'leave_squad(uuid)', 'rename_squad(uuid, text)', 'delete_squad(uuid)', 'mark_squad_read(uuid)', 'my_squads()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;
