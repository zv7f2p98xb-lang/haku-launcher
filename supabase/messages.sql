-- ===========================================================================
-- Haku: arkadaşlar arası mesajlaşma (Faz 2.2)
-- Supabase panelinde SQL Editor'a yapıştırıp bir kez çalıştırın. Tekrar çalıştırmak güvenlidir.
--
-- Kurallar (RLS ile sunucuda zorlanır, uygulamaya güvenilmez):
-- - Mesajı yalnızca gönderen ve alıcı okuyabilir.
-- - Yalnızca KABUL EDİLMİŞ arkadaşa mesaj gönderilebilir; gönderen her zaman giriş yapan kullanıcıdır.
-- - Mesajlar 1–1000 karakter; gönderen başına dakikada en fazla 30 mesaj.
-- - Mesajlar düzenlenemez / silinemez; "okundu" bilgisini yalnızca alıcı, RPC ile işaretler.
-- ===========================================================================

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.haku_users (id) on delete cascade,
  recipient_id uuid not null references public.haku_users (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint messages_not_self check (sender_id <> recipient_id),
  constraint messages_body_length check (char_length(body) between 1 and 1000 and body ~ '\S')
);

-- Bir konuşmanın mesajları (iki yön) ve okunmamışlar için
create index if not exists messages_sender_recipient_idx on public.messages (sender_id, recipient_id, created_at desc);
create index if not exists messages_recipient_sender_idx on public.messages (recipient_id, sender_id, created_at desc);
create index if not exists messages_unread_idx on public.messages (recipient_id) where read_at is null;

alter table public.messages enable row level security;

-- Önceki bir taslaktan kalmışsa kaldır (herkese "X ile Y arkadaş mı" sorgulatıyordu)
drop function if exists public.are_friends(uuid, uuid);

-- Eklemede zaman ve okundu bilgisini sunucu belirler; hız sınırı
create or replace function public.messages_before_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.created_at := now();
  new.read_at := null;
  if (select count(*) from public.messages m
      where m.sender_id = new.sender_id and m.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'haku_rate_limit' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_before_insert on public.messages;
create trigger messages_before_insert
  before insert on public.messages
  for each row execute function public.messages_before_insert();

-- RLS kuralları
drop policy if exists "haku messages: read own" on public.messages;
drop policy if exists "haku messages: send to friends" on public.messages;

create policy "haku messages: read own" on public.messages
  for select to authenticated
  using (auth.uid() = sender_id or auth.uid() = recipient_id);

create policy "haku messages: send to friends" on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1 from public.friendships f
      where f.status = 'accepted'
        and ((f.requester_id = auth.uid() and f.addressee_id = recipient_id)
          or (f.requester_id = recipient_id and f.addressee_id = auth.uid()))
    )
  );

-- (UPDATE / DELETE kuralı yok: mesajlar değiştirilemez)

-- Bir arkadaştan gelen okunmamış mesajları okundu yap; kaç tane işaretlendiğini döner
create or replace function public.mark_conversation_read(p_friend uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  changed integer;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.messages
     set read_at = now()
   where recipient_id = auth.uid() and sender_id = p_friend and read_at is null;
  get diagnostics changed = row_count;
  return changed;
end;
$$;
revoke all on function public.mark_conversation_read(uuid) from public, anon;
grant execute on function public.mark_conversation_read(uuid) to authenticated;

-- Konuşma özeti: her karşı taraf için son mesaj ve okunmamış sayısı (RLS'e tabi: yalnızca kendi mesajların)
create or replace function public.my_conversations()
returns table (friend_id uuid, last_body text, last_at timestamptz, last_from_me boolean, unread integer)
language sql
stable
security invoker
set search_path = public
as $$
  with mine as (
    select m.*, case when m.sender_id = auth.uid() then m.recipient_id else m.sender_id end as other_id
    from public.messages m
    where m.sender_id = auth.uid() or m.recipient_id = auth.uid()
  ),
  last_per as (
    select distinct on (other_id) other_id, body, created_at, sender_id
    from mine
    order by other_id, created_at desc
  )
  select l.other_id,
         l.body,
         l.created_at,
         l.sender_id = auth.uid(),
         (select count(*)::integer from public.messages u
           where u.recipient_id = auth.uid() and u.sender_id = l.other_id and u.read_at is null)
  from last_per l;
$$;
revoke all on function public.my_conversations() from public, anon;
grant execute on function public.my_conversations() to authenticated;
