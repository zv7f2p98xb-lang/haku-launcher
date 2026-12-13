-- Tek tıkla katılma, dosya aktarımı: ev sahibinin Modrinth'te olmayan mod / paket dosyaları ve
-- config paketi. Özel bucket; yol "<ev sahibi uid>/<sha1>". Yalnızca sahibi yazar, yalnızca sahibi ve
-- kabul edilmiş arkadaşları okur. Supabase SQL Editor'de bir kez çalıştırın (tekrar çalıştırmak güvenlidir).

insert into storage.buckets (id, name, public, file_size_limit)
values ('world-files', 'world-files', false, 52428800)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit;

-- Kişi başı sunucu tarafı tavanı (istemci 160 MB ile sınırlar; bu, değiştirilmiş istemciye karşı).
-- security definer: storage.objects kuralı kendi tablosunu sorgulayınca özyineleme olmasın.
create or replace function public.world_files_quota_ok()
returns boolean
language sql
stable
security definer
set search_path = public, storage
as $$
  select count(*) < 250 and coalesce(sum((metadata ->> 'size')::bigint), 0) < 268435456
  from storage.objects
  where bucket_id = 'world-files' and (storage.foldername(name))[1] = auth.uid()::text;
$$;

revoke all on function public.world_files_quota_ok() from public, anon;
grant execute on function public.world_files_quota_ok() to authenticated;

drop policy if exists "haku world files: read own or friends" on storage.objects;
drop policy if exists "haku world files: insert own" on storage.objects;
drop policy if exists "haku world files: delete own" on storage.objects;

create policy "haku world files: read own or friends" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'world-files'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1 from public.friendships f
        where f.status = 'accepted'
          and ((f.requester_id = auth.uid() and f.addressee_id::text = (storage.foldername(name))[1])
            or (f.addressee_id = auth.uid() and f.requester_id::text = (storage.foldername(name))[1]))
      )
    )
  );

create policy "haku world files: insert own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'world-files'
    and (storage.foldername(name))[1] = auth.uid()::text
    and storage.filename(name) ~ '^[0-9a-f]{40}$'
    and public.world_files_quota_ok()
  );

create policy "haku world files: delete own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'world-files' and (storage.foldername(name))[1] = auth.uid()::text);
