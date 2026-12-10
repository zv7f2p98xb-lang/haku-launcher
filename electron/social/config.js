// ---------------------------------------------------------------------------
// Haku hesabı / arkadaşlar için Supabase bağlantı bilgileri.
// Ortam değişkenleri önceliklidir; yoksa aşağıdaki sabitler kullanılır.
// Anon (publishable) anahtar herkese açık olacak şekilde tasarlanmıştır; erişimi RLS kuralları korur.
// UYARI: sb_secret_ / service_role anahtarı ASLA buraya ya da uygulamaya konmaz (RLS'i atlar).
// ---------------------------------------------------------------------------

const SUPABASE_URL = 'https://mtjrdlityjtvbkrbcqvn.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_S3bgyRN3nX9HiUlR97cSFw_Dv980Gzv';

const isPlaceholder = (v) => !v || /^BURAYA_/.test(v);

function getConfig() {
  const url = (process.env.HAKU_SUPABASE_URL || SUPABASE_URL || '').trim().replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  const anonKey = (process.env.HAKU_SUPABASE_ANON_KEY || SUPABASE_ANON_KEY || '').trim();
  let validUrl = false;
  try {
    validUrl = new URL(url).protocol === 'https:';
  } catch {
    validUrl = false;
  }
  // Gizli anahtar istemciye asla verilmez
  const secret = /^sb_secret_/.test(anonKey);
  if (secret) console.error('[social] secret key refused; use the publishable key');
  const configured = !isPlaceholder(url) && !isPlaceholder(anonKey) && validUrl && !secret;
  return { url, anonKey, configured };
}

module.exports = { getConfig };
