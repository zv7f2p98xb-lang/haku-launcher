-- ===========================================================================
-- Haku: mesajla mod paketi paylaşımı (Faz 2.3)
-- Önce messages.sql çalıştırılmış olmalı. SQL Editor'a yapıştırıp bir kez çalıştırın; tekrar çalıştırmak güvenlidir.
--
-- Mesaja dosya değil, küçük bir JSON liste eklenir: Minecraft sürümü, loader ve modların Modrinth
-- proje/sürüm kimlikleri. Alıcı "Install" deyince dosyalar Modrinth'ten, hash doğrulamalı indirilir.
-- İçerik ayrıca uygulamada (gönderirken ve okurken) sıkı doğrulanır; burada yalnızca biçim ve boyut sınırı var.
-- Okuma / gönderme kuralları (yalnızca arkadaşlar, hız sınırı) messages.sql'deki RLS ile aynen geçerli.
-- ===========================================================================

alter table public.messages add column if not exists attachment jsonb;

alter table public.messages drop constraint if exists messages_attachment_shape;
alter table public.messages add constraint messages_attachment_shape check (
  attachment is null
  or (
    jsonb_typeof(attachment) = 'object'
    and attachment ->> 'kind' = 'modpack'
    and jsonb_typeof(attachment -> 'items') = 'array'
    and jsonb_array_length(attachment -> 'items') between 1 and 300
    and pg_column_size(attachment) <= 65536
  )
);
