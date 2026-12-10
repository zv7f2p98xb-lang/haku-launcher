-- ===========================================================================
-- Haku: profil fotoğrafları (Faz 2.1)
-- Supabase panelinde SQL Editor'a yapıştırıp bir kez çalıştırın. Tekrar çalıştırmak güvenlidir.
--
-- - haku_users'a avatar_path sütunu (Storage'daki dosya yolu, ör. "<uid>/avatar-1733842000000.png")
-- - set_my_avatar(p_path): kullanıcı yalnızca KENDİ satırını, yalnızca KENDİ klasöründeki bir yolla günceller
-- - "avatars" Storage bucket'ı: herkese açık okuma, en fazla 512 KB, yalnızca PNG/JPEG
-- - Storage kuralları: herkes yalnızca kendi klasörüne (<uid>/...) yazar ve oradan siler
-- ===========================================================================

-- 1) Sütun
alter table public.haku_users
  add column if not exists avatar_path text;

alter table public.haku_users
  drop constraint if exists haku_users_avatar_path_format;
alter table public.haku_users
  add constraint haku_users_avatar_path_format
  check (avatar_path is null or avatar_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(png|jpg)$');

-- 2) Güncelleme RPC'si (tabloya doğrudan UPDATE izni vermeden)
create or replace function public.set_my_avatar(p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_path is not null and split_part(p_path, '/', 1) <> auth.uid()::text then
    raise exception 'avatar path must be inside your own folder' using errcode = '42501';
  end if;
  update public.haku_users set avatar_path = p_path where id = auth.uid();
end;
$$;

revoke all on function public.set_my_avatar(text) from public, anon;
grant execute on function public.set_my_avatar(text) to authenticated;

-- 3) Bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/png', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 4) Storage kuralları: yalnızca kendi klasörün
drop policy if exists "haku avatars: read own" on storage.objects;
drop policy if exists "haku avatars: insert own" on storage.objects;
drop policy if exists "haku avatars: delete own" on storage.objects;

-- (Herkese açık bucket'ta resimler public URL ile zaten okunur; bu kural yalnızca kendi dosyanı silebilmek için)
create policy "haku avatars: read own" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "haku avatars: insert own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "haku avatars: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
