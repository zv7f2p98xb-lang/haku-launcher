-- ===========================================================================
-- Haku: Community (herkese açık sosyal akış)
-- SQL Editor'a yapıştırıp bir kez çalıştırın; tekrar çalıştırmak güvenlidir.
--
-- - Gönderi türleri: discussion (tartışma), question (soru; çözüldü işareti), showcase (görsel), mod (jar ya da Haku paketi)
-- - Gönderiyi giriş yapmış herkes görür; engellediğin kişilerin gönderi/yorumları sana gösterilmez
-- - Gizlenen (yönetici) gönderi/yorumu yalnızca yazarı ve yöneticiler görür
-- - Yasaklı kullanıcı gönderi, yorum, beğeni, şikâyet ve dosya yükleyemez
-- - Hız sınırları: 10 dk'da 5 gönderi (günde 30), 5 dk'da 20 yorum, saatte 10 şikâyet
-- - Görseller: "community-images" (herkese açık, JPEG, en fazla 2 MB), jar: "community-mods" (en fazla 25 MB)
--   Herkes yalnızca kendi klasörüne (<uid>/...) yazar; dosyalar üzerine yazılamaz
--
-- Kendini yönetici yapmak için (bir kez, Haku kullanıcı adınla):
--   insert into public.community_admins (user_id) select id from public.haku_users where username = 'KULLANICI_ADIN';
-- ===========================================================================

create table if not exists public.community_admins (
  user_id uuid primary key references public.haku_users (id) on delete cascade
);
alter table public.community_admins enable row level security;

create table if not exists public.community_bans (
  user_id uuid primary key references public.haku_users (id) on delete cascade,
  reason text,
  banned_by uuid references public.haku_users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint community_bans_reason check (reason is null or char_length(reason) <= 300)
);
alter table public.community_bans enable row level security;

create table if not exists public.user_blocks (
  blocker_id uuid not null references public.haku_users (id) on delete cascade default auth.uid(),
  blocked_id uuid not null references public.haku_users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  constraint user_blocks_not_self check (blocker_id <> blocked_id)
);
alter table public.user_blocks enable row level security;

create or replace function public.community_is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.community_admins a where a.user_id = auth.uid());
$$;
create or replace function public.community_is_banned()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.community_bans b where b.user_id = auth.uid());
$$;
create or replace function public.community_blocked(p_author uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_blocks b where b.blocker_id = auth.uid() and b.blocked_id = p_author);
$$;
revoke all on function public.community_is_admin() from public, anon;
revoke all on function public.community_is_banned() from public, anon;
revoke all on function public.community_blocked(uuid) from public, anon;
grant execute on function public.community_is_admin() to authenticated;
grant execute on function public.community_is_banned() to authenticated;
grant execute on function public.community_blocked(uuid) to authenticated;

-- --- Gönderiler ---
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.haku_users (id) on delete cascade default auth.uid(),
  kind text not null,
  title text not null,
  body text not null default '',
  tags text[] not null default '{}',
  images text[] not null default '{}',
  attachment jsonb,
  solved_comment_id uuid,
  like_count integer not null default 0,
  comment_count integer not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  constraint posts_kind check (kind in ('discussion', 'question', 'showcase', 'mod')),
  constraint posts_title check (char_length(title) between 3 and 120 and title ~ '\S'),
  constraint posts_body check (char_length(body) <= 5000),
  constraint posts_tags check (cardinality(tags) <= 5 and array_to_string(tags, ',') ~ '^[a-z0-9,-]*$' and char_length(array_to_string(tags, ',')) <= 130),
  constraint posts_images check (
    cardinality(images) <= 4
    and array_to_string(images, ',') ~ '^([0-9a-f-]{36}/[0-9a-f-]{36}\.jpg,?)*$'
  ),
  constraint posts_attachment check (
    attachment is null
    or (
      jsonb_typeof(attachment) = 'object'
      and pg_column_size(attachment) <= 65536
      and (
        (attachment ->> 'kind' = 'modpack'
          and jsonb_typeof(attachment -> 'items') = 'array'
          and jsonb_array_length(attachment -> 'items') between 1 and 300)
        or (attachment ->> 'kind' = 'jar'
          and attachment ->> 'path' ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jar$'
          and attachment ->> 'sha256' ~ '^[0-9a-f]{64}$'
          and (attachment ->> 'size')::bigint between 1 and 26214400)
      )
    )
  ),
  -- Mod gönderisinin eki olmalı; diğerlerinde jar olamaz
  constraint posts_mod_attachment check ((kind = 'mod') = (attachment is not null))
);
create index if not exists posts_created_idx on public.posts (created_at desc);
create index if not exists posts_kind_created_idx on public.posts (kind, created_at desc);
create index if not exists posts_author_idx on public.posts (author_id, created_at desc);
create index if not exists posts_tags_idx on public.posts using gin (tags);
alter table public.posts enable row level security;

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  author_id uuid not null references public.haku_users (id) on delete cascade default auth.uid(),
  body text not null,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  constraint post_comments_body check (char_length(body) between 1 and 2000 and body ~ '\S')
);
create index if not exists post_comments_post_idx on public.post_comments (post_id, created_at);
create index if not exists post_comments_author_idx on public.post_comments (author_id, created_at desc);
alter table public.post_comments enable row level security;

alter table public.posts drop constraint if exists posts_solved_fk;
alter table public.posts add constraint posts_solved_fk foreign key (solved_comment_id) references public.post_comments (id) on delete set null;

create table if not exists public.post_likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.haku_users (id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists post_likes_user_idx on public.post_likes (user_id);
alter table public.post_likes enable row level security;

create table if not exists public.post_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.haku_users (id) on delete cascade default auth.uid(),
  post_id uuid references public.posts (id) on delete cascade,
  comment_id uuid references public.post_comments (id) on delete cascade,
  reason text not null,
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  constraint post_reports_target check ((post_id is null) <> (comment_id is null)),
  constraint post_reports_reason check (char_length(reason) between 1 and 300)
);
create unique index if not exists post_reports_once_post on public.post_reports (reporter_id, post_id) where post_id is not null;
create unique index if not exists post_reports_once_comment on public.post_reports (reporter_id, comment_id) where comment_id is not null;
alter table public.post_reports enable row level security;

-- --- Tetikleyiciler: zaman damgaları, yazar klasörü, hız sınırları, sayaçlar ---
create or replace function public.posts_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  new.edited_at := null;
  new.like_count := 0;
  new.comment_count := 0;
  new.hidden := false;
  new.solved_comment_id := null;
  if exists (select 1 from unnest(new.images) p where split_part(p, '/', 1) <> new.author_id::text)
     or (new.attachment ->> 'kind' = 'jar' and split_part(new.attachment ->> 'path', '/', 1) <> new.author_id::text) then
    raise exception 'haku_foreign_file' using errcode = 'P0001';
  end if;
  if (select count(*) from public.posts p where p.author_id = new.author_id and p.created_at > now() - interval '10 minutes') >= 5
     or (select count(*) from public.posts p where p.author_id = new.author_id and p.created_at > now() - interval '1 day') >= 30 then
    raise exception 'haku_rate_limit' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists posts_before_insert on public.posts;
create trigger posts_before_insert before insert on public.posts for each row execute function public.posts_before_insert();

create or replace function public.post_comments_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  new.hidden := false;
  if (select count(*) from public.post_comments c where c.author_id = new.author_id and c.created_at > now() - interval '5 minutes') >= 20 then
    raise exception 'haku_rate_limit' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists post_comments_before_insert on public.post_comments;
create trigger post_comments_before_insert before insert on public.post_comments for each row execute function public.post_comments_before_insert();

create or replace function public.post_reports_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now();
  new.resolved := false;
  if (select count(*) from public.post_reports r where r.reporter_id = new.reporter_id and r.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'haku_rate_limit' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists post_reports_before_insert on public.post_reports;
create trigger post_reports_before_insert before insert on public.post_reports for each row execute function public.post_reports_before_insert();

create or replace function public.post_counts_sync()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pid uuid;
begin
  if tg_op = 'DELETE' then pid := old.post_id; else pid := new.post_id; end if;
  if tg_table_name = 'post_likes' then
    update public.posts set like_count = (select count(*) from public.post_likes l where l.post_id = pid) where id = pid;
  else
    update public.posts set comment_count = (select count(*) from public.post_comments c where c.post_id = pid and not c.hidden) where id = pid;
  end if;
  return null;
end;
$$;
drop trigger if exists post_likes_count on public.post_likes;
create trigger post_likes_count after insert or delete on public.post_likes for each row execute function public.post_counts_sync();
drop trigger if exists post_comments_count on public.post_comments;
create trigger post_comments_count after insert or delete or update of hidden on public.post_comments for each row execute function public.post_counts_sync();

-- --- RLS ---
drop policy if exists "haku posts: read" on public.posts;
drop policy if exists "haku posts: insert" on public.posts;
drop policy if exists "haku posts: delete" on public.posts;
create policy "haku posts: read" on public.posts for select to authenticated
  using ((not hidden or author_id = auth.uid() or public.community_is_admin()) and not public.community_blocked(author_id));
create policy "haku posts: insert" on public.posts for insert to authenticated
  with check (author_id = auth.uid() and not public.community_is_banned());
create policy "haku posts: delete" on public.posts for delete to authenticated
  using (author_id = auth.uid() or public.community_is_admin());
-- (UPDATE yok: düzenleme, çözüldü işareti ve gizleme fonksiyonlarla)

drop policy if exists "haku comments: read" on public.post_comments;
drop policy if exists "haku comments: insert" on public.post_comments;
drop policy if exists "haku comments: delete" on public.post_comments;
create policy "haku comments: read" on public.post_comments for select to authenticated
  using (
    (not hidden or author_id = auth.uid() or public.community_is_admin())
    and not public.community_blocked(author_id)
    and exists (select 1 from public.posts p where p.id = post_id)
  );
create policy "haku comments: insert" on public.post_comments for insert to authenticated
  with check (
    author_id = auth.uid() and not public.community_is_banned()
    and exists (select 1 from public.posts p where p.id = post_id and not p.hidden)
  );
create policy "haku comments: delete" on public.post_comments for delete to authenticated
  using (author_id = auth.uid() or public.community_is_admin());

drop policy if exists "haku likes: read" on public.post_likes;
drop policy if exists "haku likes: insert" on public.post_likes;
drop policy if exists "haku likes: delete" on public.post_likes;
create policy "haku likes: read" on public.post_likes for select to authenticated using (user_id = auth.uid());
create policy "haku likes: insert" on public.post_likes for insert to authenticated
  with check (user_id = auth.uid() and not public.community_is_banned() and exists (select 1 from public.posts p where p.id = post_id));
create policy "haku likes: delete" on public.post_likes for delete to authenticated using (user_id = auth.uid());

drop policy if exists "haku reports: insert" on public.post_reports;
drop policy if exists "haku reports: admin read" on public.post_reports;
create policy "haku reports: insert" on public.post_reports for insert to authenticated
  with check (reporter_id = auth.uid() and not public.community_is_banned());
create policy "haku reports: admin read" on public.post_reports for select to authenticated
  using (public.community_is_admin() or reporter_id = auth.uid());

drop policy if exists "haku blocks: own" on public.user_blocks;
create policy "haku blocks: own" on public.user_blocks for all to authenticated
  using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());

drop policy if exists "haku bans: read own or admin" on public.community_bans;
create policy "haku bans: read own or admin" on public.community_bans for select to authenticated
  using (user_id = auth.uid() or public.community_is_admin());

drop policy if exists "haku admins: read own" on public.community_admins;
create policy "haku admins: read own" on public.community_admins for select to authenticated using (user_id = auth.uid());

-- --- Fonksiyonlar ---
create or replace function public.edit_post(p_post uuid, p_title text, p_body text, p_tags text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.community_is_banned() then raise exception 'haku_banned' using errcode = 'P0001'; end if;
  update public.posts set title = p_title, body = coalesce(p_body, ''), tags = coalesce(p_tags, '{}'), edited_at = now()
   where id = p_post and author_id = auth.uid();
  if not found then raise exception 'haku_not_author' using errcode = 'P0001'; end if;
end;
$$;

-- Soru sahibi bir yorumu "çözüm" olarak işaretler (null: kaldır)
create or replace function public.set_post_solution(p_post uuid, p_comment uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_comment is not null and not exists (select 1 from public.post_comments c where c.id = p_comment and c.post_id = p_post and not c.hidden) then
    raise exception 'haku_not_found' using errcode = 'P0001';
  end if;
  update public.posts set solved_comment_id = p_comment where id = p_post and author_id = auth.uid() and kind = 'question';
  if not found then raise exception 'haku_not_author' using errcode = 'P0001'; end if;
end;
$$;

-- Yönetici: gönderi / yorum gizle-göster, şikâyet kapat, yasakla
create or replace function public.admin_set_hidden(p_post uuid, p_comment uuid, p_hidden boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.community_is_admin() then raise exception 'haku_not_admin' using errcode = 'P0001'; end if;
  if p_post is not null then update public.posts set hidden = p_hidden where id = p_post; end if;
  if p_comment is not null then update public.post_comments set hidden = p_hidden where id = p_comment; end if;
  update public.post_reports set resolved = true where (post_id = p_post or comment_id = p_comment);
end;
$$;

create or replace function public.admin_resolve_report(p_report uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.community_is_admin() then raise exception 'haku_not_admin' using errcode = 'P0001'; end if;
  update public.post_reports set resolved = true where id = p_report;
end;
$$;

create or replace function public.admin_ban(p_user uuid, p_reason text, p_ban boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.community_is_admin() then raise exception 'haku_not_admin' using errcode = 'P0001'; end if;
  if exists (select 1 from public.community_admins a where a.user_id = p_user) then raise exception 'haku_not_admin' using errcode = 'P0001'; end if;
  if p_ban then
    insert into public.community_bans (user_id, reason, banned_by) values (p_user, left(p_reason, 300), auth.uid())
    on conflict (user_id) do update set reason = excluded.reason, banned_by = excluded.banned_by, created_at = now();
    -- Yasaklananın gönderi ve yorumları gizlenir
    update public.posts set hidden = true where author_id = p_user;
    update public.post_comments set hidden = true where author_id = p_user;
  else
    delete from public.community_bans where user_id = p_user;
  end if;
end;
$$;

-- Açık şikâyetler (yönetici): hedefin özetiyle
create or replace function public.admin_open_reports()
returns table (id uuid, reporter_id uuid, post_id uuid, comment_id uuid, reason text, created_at timestamptz,
               target_author uuid, target_title text, target_body text, target_hidden boolean, report_count integer)
language sql stable security definer set search_path = public as $$
  select r.id, r.reporter_id, r.post_id, r.comment_id, r.reason, r.created_at,
         coalesce(p.author_id, c.author_id),
         coalesce(p.title, cp.title),
         left(coalesce(c.body, p.body), 400),
         coalesce(p.hidden, c.hidden),
         (select count(*)::integer from public.post_reports r2
           where not r2.resolved and (r2.post_id = r.post_id or r2.comment_id = r.comment_id))
  from public.post_reports r
  left join public.posts p on p.id = r.post_id
  left join public.post_comments c on c.id = r.comment_id
  left join public.posts cp on cp.id = c.post_id
  where not r.resolved and public.community_is_admin()
  order by r.created_at desc
  limit 100;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'edit_post(uuid, text, text, text[])', 'set_post_solution(uuid, uuid)', 'admin_set_hidden(uuid, uuid, boolean)',
    'admin_resolve_report(uuid)', 'admin_ban(uuid, text, boolean)', 'admin_open_reports()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end;
$$;

-- --- Depolama ---
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('community-images', 'community-images', true, 2097152, array['image/jpeg']),
       ('community-mods', 'community-mods', true, 26214400, array['application/java-archive'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "haku community files: read own" on storage.objects;
drop policy if exists "haku community files: insert own" on storage.objects;
drop policy if exists "haku community files: delete own or admin" on storage.objects;
create policy "haku community files: read own" on storage.objects for select to authenticated
  using (bucket_id in ('community-images', 'community-mods') and ((storage.foldername(name))[1] = auth.uid()::text or public.community_is_admin()));
create policy "haku community files: insert own" on storage.objects for insert to authenticated
  with check (
    bucket_id in ('community-images', 'community-mods')
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.community_is_banned()
  );
create policy "haku community files: delete own or admin" on storage.objects for delete to authenticated
  using (bucket_id in ('community-images', 'community-mods') and ((storage.foldername(name))[1] = auth.uid()::text or public.community_is_admin()));
-- (UPDATE kuralı yok: yüklenen dosya sonradan değiştirilemez)
