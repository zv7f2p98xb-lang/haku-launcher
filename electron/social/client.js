const { getConfig } = require('./config');
const sessionStore = require('./session-store');

// ---------------------------------------------------------------------------
// Ana süreçteki tek Supabase istemcisi. Oturum Supabase'in kendi deposunda değil,
// session-store.js'de (safeStorage) tutulur; token yenilemeyi de burada elle yaparız.
// ---------------------------------------------------------------------------

// Electron 33'ün Node'unda (20.x) yerleşik WebSocket yok; realtime (yalnızca sesli sohbet kanalları) için `ws`.
// Bağlantı yalnızca bir kanala abone olunca açılır.
const WebSocketTransport = require('ws');

// Bitmesine 60 sn kala access token yenilenir
const REFRESH_MARGIN_S = 60;

let client = null;
let restored = null; // başlangıçtaki oturum yüklemesi (bir kez)

function getClient() {
  const { url, anonKey, configured } = getConfig();
  if (!configured) return null;
  if (!client) {
    const { createClient } = require('@supabase/supabase-js');
    client = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      realtime: { transport: WebSocketTransport },
    });
    // Giriş ve token yenilemede yeni anahtarları şifreli dosyaya yaz
    client.auth.onAuthStateChange((event, session) => {
      if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session) {
        sessionStore.saveSession(session).catch((err) => console.error('[social] session save', err));
        if (session.access_token) client.realtime?.setAuth?.(session.access_token).catch?.(() => {});
      }
    });
  }
  return client;
}

/** Kayıtlı oturumu bir kez yükler; geçersizse dosyayı siler. */
async function restoreSession() {
  const c = getClient();
  if (!c) return null;
  if (!restored) {
    restored = (async () => {
      const saved = sessionStore.loadSession();
      if (!saved) return null;
      const { data, error } = await c.auth.setSession(saved);
      if (error) {
        // Ağ yoksa oturumu silme; sonra tekrar denenir
        if (isNetworkError(error)) {
          restored = null;
          throw error;
        }
        await sessionStore.clearSession();
        return null;
      }
      return data.session;
    })();
  }
  return restored;
}

/** Geçerli (gerekirse yenilenmiş) oturum ya da null */
async function currentSession() {
  const c = getClient();
  if (!c) return null;
  await restoreSession();
  const { data } = await c.auth.getSession();
  const session = data.session;
  if (!session) return null;
  const now = Math.floor(Date.now() / 1000);
  if (session.expires_at && session.expires_at - now > REFRESH_MARGIN_S) return session;
  const { data: refreshed, error } = await c.auth.refreshSession();
  if (error) {
    if (isNetworkError(error)) throw error;
    await sessionStore.clearSession();
    return null;
  }
  return refreshed.session;
}

/** Çıkışta/oturum düşünce bellekteki durumu sıfırla */
function resetRestore() {
  restored = Promise.resolve(null);
}

function isNetworkError(err) {
  const msg = String(err?.message ?? err);
  return err?.name === 'AuthRetryableFetchError' || /fetch failed|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|network/i.test(msg);
}

module.exports = { getClient, currentSession, resetRestore, isNetworkError };
