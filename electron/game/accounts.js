const { app, BrowserWindow, safeStorage, session } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Auth } = require('msmc');

const store = require('../settings-store');
const { GameError } = require('./versions');

// ---------------------------------------------------------------------------
// Hesaplar
//
// - Offline hesap: mevcut sistem aynen kalır (haku-settings.json → game.username).
// - Microsoft hesapları: herkese açık bilgiler (UUID, oyuncu adı) haku-settings.json'da
//   "accounts" anahtarında; yenileme ve oturum anahtarları (token) ise Windows'un kullanıcıya
//   özel şifrelemesiyle (Electron safeStorage / DPAPI) ayrı bir dosyada tutulur.
// ---------------------------------------------------------------------------

const STORE_KEY = 'accounts';
const SECRETS_FILE = () => path.join(app.getPath('userData'), 'haku-accounts.dat');
const MAX_ACCOUNTS = 10;
// Minecraft oturum anahtarı ~24 saat geçerli; bitmesine 10 dakika kala yenilenir
const TOKEN_MARGIN_MS = 10 * 60 * 1000;
const isUuid = (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

/** @returns {{ active: 'offline' | string, microsoft: { uuid: string, name: string, addedAt: number }[] }} */
function loadMeta() {
  const raw = store.get(STORE_KEY, null);
  const microsoft = Array.isArray(raw?.microsoft)
    ? raw.microsoft
        .filter((a) => isUuid(a?.uuid) && typeof a.name === 'string')
        .map((a) => ({ uuid: a.uuid, name: a.name.slice(0, 16), addedAt: Number(a.addedAt) || Date.now() }))
    : [];
  const active = microsoft.some((a) => a.uuid === raw?.active) ? raw.active : 'offline';
  return { active, microsoft };
}

function saveMeta(meta) {
  store.set(STORE_KEY, meta);
}

// --- Şifreli anahtar dosyası ---
const canEncrypt = () => safeStorage.isEncryptionAvailable();
let secretsCache = null;
/** Şifreleme yoksa anahtarlar yalnızca bu oturum boyunca bellekte tutulur */
const memorySecrets = {};

function loadSecrets() {
  if (secretsCache) return secretsCache;
  if (!canEncrypt()) return (secretsCache = memorySecrets);
  try {
    secretsCache = JSON.parse(safeStorage.decryptString(fs.readFileSync(SECRETS_FILE())));
  } catch {
    secretsCache = {};
  }
  return secretsCache;
}

async function saveSecrets() {
  if (!canEncrypt()) return;
  const file = SECRETS_FILE();
  await fsp.writeFile(`${file}.tmp`, safeStorage.encryptString(JSON.stringify(secretsCache ?? {})));
  await fsp.rename(`${file}.tmp`, file);
}

// --- msmc hata kodları → arayüz kodları ---
function mapMsmcError(err) {
  const code = typeof err === 'string' ? err : (err?.ts ?? err?.message ?? '');
  if (code === 'error.gui.closed') return new GameError('loginCanceled');
  if (code.startsWith('error.auth.xsts.userNotFound')) return new GameError('noXboxAccount');
  if (code.startsWith('error.auth.xsts.child')) return new GameError('childAccount');
  if (code.startsWith('error.auth.xsts.bannedCountry')) return new GameError('xboxUnavailable');
  if (code.startsWith('error.auth.minecraft.profile') || code.startsWith('error.auth.minecraft.entitlements')) {
    return new GameError('noMinecraft');
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed|network/i.test(String(err?.message ?? err))) return new GameError('offline');
  if (code.startsWith('error.auth')) return new GameError('loginFailed', code);
  return err instanceof GameError ? err : new GameError('loginFailed', String(err?.message ?? err));
}

// ---------------------------------------------------------------------------
// Microsoft giriş penceresi
// ---------------------------------------------------------------------------

/** Giriş penceresinin gezinebileceği alan adları (main.js'teki gezinme kısıtı bunlar için gevşetilir) */
const LOGIN_HOST_SUFFIXES = ['live.com', 'microsoft.com', 'microsoftonline.com', 'xboxlive.com', 'xbox.com', 'msauth.net', 'msftauth.net', 'aka.ms'];
const loginContents = new WeakSet();

/** main.js çağırır: bu webContents bir Microsoft giriş penceresi mi, URL izinli mi? */
function isAllowedLoginNavigation(contents, url) {
  if (!loginContents.has(contents)) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && LOGIN_HOST_SUFFIXES.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`));
  } catch {
    return false;
  }
}

/** Microsoft girişini kendi penceremizde açar ve yetki kodunu döndürür. */
function promptLoginCode(auth, parent) {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      parent: parent ?? undefined,
      modal: Boolean(parent),
      width: 520,
      height: 680,
      resizable: false,
      minimizable: false,
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      title: 'Microsoft',
      webPreferences: {
        // Giriş çerezleri uygulamadan ayrı, kalıcı bir oturumda
        session: session.fromPartition('persist:haku-microsoft'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.setMenu(null);
    loginContents.add(win.webContents);

    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
      if (!win.isDestroyed()) win.close();
    };
    const check = (url) => {
      if (!url.startsWith(auth.token.redirect)) return;
      const params = new URL(url).searchParams;
      if (params.get('code')) finish(resolve, params.get('code'));
      else finish(reject, new GameError(params.get('error') === 'access_denied' ? 'loginCanceled' : 'loginFailed', params.get('error_description') ?? ''));
    };
    win.webContents.on('will-redirect', (_e, url) => check(url));
    win.webContents.on('did-navigate', (_e, url) => check(url));
    win.on('closed', () => finish(reject, new GameError('loginCanceled')));
    win.loadURL(auth.createLink()).catch(() => {}); // yönlendirme sayfası yüklenemese de kod yakalanır
  });
}

// ---------------------------------------------------------------------------
// Oturum anahtarları
// ---------------------------------------------------------------------------

/** msmc Minecraft nesnesinden saklanacak bilgiler */
function serialize(xbox, mc) {
  const user = mc.mclc();
  return {
    refresh: xbox.save(),
    mclc: {
      access_token: user.access_token,
      uuid: user.uuid,
      name: user.name,
      xuid: user.meta.xuid,
      demo: Boolean(user.meta.demo),
    },
    exp: mc.exp,
  };
}

async function loginWithMicrosoft(parentWindow) {
  const auth = new Auth('select_account');
  let secret;
  try {
    const code = await promptLoginCode(auth, parentWindow);
    const xbox = await auth.login(code);
    const mc = await xbox.getMinecraft();
    // Oyunu satın almamış hesaplar için msmc hata yerine sahte bir "demo" profil döndürüyor
    if (!mc.profile?.id || mc.isDemo() || !isUuid(mc.profile.id)) throw new GameError('noMinecraft');
    secret = serialize(xbox, mc);
  } catch (err) {
    throw mapMsmcError(err);
  }

  const meta = loadMeta();
  const existing = meta.microsoft.find((a) => a.uuid === secret.mclc.uuid);
  if (!existing && meta.microsoft.length >= MAX_ACCOUNTS) throw new GameError('tooManyAccounts');
  if (existing) existing.name = secret.mclc.name;
  else meta.microsoft.push({ uuid: secret.mclc.uuid, name: secret.mclc.name, addedAt: Date.now() });
  meta.active = secret.mclc.uuid;
  saveMeta(meta);

  loadSecrets()[secret.mclc.uuid] = secret;
  await saveSecrets();
  return { account: { uuid: secret.mclc.uuid, name: secret.mclc.name, demo: secret.mclc.demo } };
}

const refreshing = new Map();

/** Geçerli bir Minecraft oturumu döndürür; süresi dolmak üzereyse sessizce yeniler. */
async function getSession(uuid) {
  if (!isUuid(uuid) || !loadMeta().microsoft.some((a) => a.uuid === uuid)) throw new GameError('accountNotFound');
  const secret = loadSecrets()[uuid];
  if (!secret?.refresh) throw new GameError('accountExpired');
  if (secret.exp - TOKEN_MARGIN_MS > Date.now()) return secret.mclc;

  if (!refreshing.has(uuid)) {
    const job = (async () => {
      try {
        const xbox = await new Auth('none').refresh(secret.refresh);
        const mc = await xbox.getMinecraft();
        const next = serialize(xbox, mc);
        loadSecrets()[uuid] = next;
        await saveSecrets();
        // Oyuncu adı değişmiş olabilir
        const meta = loadMeta();
        const acc = meta.microsoft.find((a) => a.uuid === uuid);
        if (acc && acc.name !== next.mclc.name) {
          acc.name = next.mclc.name;
          saveMeta(meta);
        }
        return next.mclc;
      } catch (err) {
        const mapped = mapMsmcError(err);
        // Yenileme anahtarı geçersizleşmiş (şifre değişti, 90 gün kullanılmadı…): tekrar giriş gerekir
        if (mapped.code === 'loginFailed') throw new GameError('accountExpired', mapped.message);
        throw mapped;
      } finally {
        refreshing.delete(uuid);
      }
    })();
    refreshing.set(uuid, job);
  }
  return refreshing.get(uuid);
}

/** Etkin Microsoft hesabının MCLC yetki nesnesi; offline hesap etkinse null. */
async function getLaunchAuth() {
  const { active } = loadMeta();
  if (active === 'offline') return null;
  const s = await getSession(active);
  return {
    access_token: s.access_token,
    client_token: s.access_token,
    uuid: s.uuid,
    name: s.name,
    // MCLC bunu doğrudan argümana yazar; nesne olursa eski sürümlerde argüman sırası kayar
    user_properties: '{}',
    meta: { type: 'msa', xuid: s.xuid, demo: s.demo },
  };
}

function listAccounts() {
  const meta = loadMeta();
  return {
    active: meta.active,
    microsoft: meta.microsoft,
    // false ise anahtarlar diske yazılamıyor: uygulama kapanınca yeniden giriş gerekir
    secureStorage: canEncrypt(),
  };
}

function setActiveAccount(id) {
  const meta = loadMeta();
  if (id !== 'offline' && !meta.microsoft.some((a) => a.uuid === id)) throw new GameError('accountNotFound');
  meta.active = id;
  saveMeta(meta);
  return listAccounts();
}

async function removeAccount(uuid) {
  const meta = loadMeta();
  if (!meta.microsoft.some((a) => a.uuid === uuid)) throw new GameError('accountNotFound');
  meta.microsoft = meta.microsoft.filter((a) => a.uuid !== uuid);
  if (meta.active === uuid) meta.active = 'offline';
  saveMeta(meta);
  delete loadSecrets()[uuid];
  await saveSecrets();
  return listAccounts();
}

module.exports = {
  isUuid,
  isAllowedLoginNavigation,
  loginWithMicrosoft,
  getSession,
  getLaunchAuth,
  listAccounts,
  setActiveAccount,
  removeAccount,
};
