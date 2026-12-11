const { app, net } = require('electron');
const AdmZip = require('adm-zip');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');

const store = require('../settings-store');
const { gameRoot } = require('./game-settings');
const { GameError, readJson } = require('./versions');
const { getSession } = require('./accounts');

const API = 'https://api.minecraftservices.com/minecraft/profile';
const TEXTURE_HOST = 'textures.minecraft.net';
const MAX_SKIN_BYTES = 256 * 1024;
const VARIANTS = new Set(['classic', 'slim']);
const skinsDir = () => path.join(app.getPath('userData'), 'skins');

// ---------------------------------------------------------------------------
// PNG doğrulama: Minecraft skinleri 64x64 (ya da eski 64x32) PNG olmalı
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function checkSkinPng(buf) {
  if (buf.length > MAX_SKIN_BYTES) throw new GameError('skinTooLarge');
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE) || buf.toString('ascii', 12, 16) !== 'IHDR') {
    throw new GameError('skinNotPng');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width !== 64 || (height !== 64 && height !== 32)) throw new GameError('skinBadSize', `${width}x${height}`);
  return { width, height };
}

const toDataUrl = (buf) => `data:image/png;base64,${buf.toString('base64')}`;

// Seçilen dosyalar renderer'a yol olarak değil, rastgele bir kimlikle verilir
const picked = new Map(); // id → { buf, name }

/** Diskteki .png'yi okur, doğrular ve önizleme için döndürür. */
async function loadSkinFile(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !/\.png$/i.test(filePath)) throw new GameError('skinNotPng');
  let buf;
  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile() || stat.size > MAX_SKIN_BYTES) throw new GameError('skinTooLarge');
    buf = await fsp.readFile(filePath);
  } catch (err) {
    throw err instanceof GameError ? err : new GameError('skinNotPng');
  }
  const { height } = checkSkinPng(buf);
  const id = crypto.randomBytes(12).toString('hex');
  picked.set(id, { buf, name: path.basename(filePath) });
  if (picked.size > 20) picked.delete(picked.keys().next().value);
  return { fileId: id, name: path.basename(filePath), dataUrl: toDataUrl(buf), legacy: height === 32 };
}

function takePicked(fileId) {
  const file = typeof fileId === 'string' ? picked.get(fileId) : null;
  if (!file) throw new GameError('skinNotPng');
  return file;
}

// ---------------------------------------------------------------------------
// Mojang (Minecraft Services) API
// ---------------------------------------------------------------------------

async function mcApi(uuid, { method = 'GET', url = API, body, headers } = {}) {
  const session = await getSession(uuid);
  let res;
  try {
    res = await net.fetch(url, {
      method,
      body,
      headers: { Authorization: `Bearer ${session.access_token}`, Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new GameError('offline', err.message);
  }
  if (res.status === 401) throw new GameError('accountExpired');
  if (res.status === 429) throw new GameError('rateLimited');
  if (res.status === 400) {
    const detail = await res.text().catch(() => '');
    throw new GameError('skinRejected', detail.slice(0, 300));
  }
  if (!res.ok) throw new GameError('network', `HTTP ${res.status}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

/** textures.minecraft.net görselini data: URL olarak getirir (renderer dış adrese bağlanmaz). */
async function fetchTexture(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.hostname !== TEXTURE_HOST) return null;
  u.protocol = 'https:';
  try {
    const res = await net.fetch(u.toString(), { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length <= 1024 * 1024 && buf.subarray(0, 8).equals(PNG_SIGNATURE) ? toDataUrl(buf) : null;
  } catch {
    return null;
  }
}

/** Mojang'ın döndürdüğü profili arayüz biçimine çevirir (dokular data: URL olarak). */
async function shapeProfile(profile) {
  const activeSkin = profile?.skins?.find((s) => s.state === 'ACTIVE') ?? null;
  const capes = profile?.capes ?? [];
  const [skin, ...capeTextures] = await Promise.all([
    activeSkin ? fetchTexture(activeSkin.url) : null,
    ...capes.map((c) => fetchTexture(c.url)),
  ]);
  return {
    uuid: profile.id,
    name: profile.name,
    skin: skin ? { dataUrl: skin, variant: activeSkin.variant?.toLowerCase() === 'slim' ? 'slim' : 'classic' } : null,
    capes: capes.map((c, i) => ({ id: c.id, alias: c.alias, active: c.state === 'ACTIVE', dataUrl: capeTextures[i] })),
  };
}

async function getMicrosoftSkin(uuid) {
  return shapeProfile(await mcApi(uuid));
}

/** PNG'yi hesabın skini yapar; Mojang'ın ham profil yanıtını döndürür */
async function uploadSkinBuffer(uuid, buf, name, variant) {
  if (!VARIANTS.has(variant)) throw new GameError('invalidVariant');
  checkSkinPng(buf);
  const form = new FormData();
  form.append('variant', variant);
  form.append('file', new Blob([buf], { type: 'image/png' }), name || 'skin.png');
  return mcApi(uuid, { method: 'POST', url: `${API}/skins`, body: form });
}

async function uploadSkin(uuid, fileId, variant) {
  const { buf, name } = takePicked(fileId);
  return shapeProfile(await uploadSkinBuffer(uuid, buf, name, variant));
}

/** Hesabın ham profili (etkin skin adresi karşılaştırması için) */
const getRawProfile = (uuid) => mcApi(uuid);

/** Etkin skinin PNG baytları ve modeli (dolaba kaydetmek için) */
async function fetchActiveSkin(uuid) {
  const profile = await mcApi(uuid);
  const active = profile?.skins?.find((s) => s.state === 'ACTIVE');
  const dataUrl = active ? await fetchTexture(active.url) : null;
  if (!dataUrl) throw new GameError('skinNotFound');
  return { buf: Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'), variant: active.variant?.toLowerCase() === 'slim' ? 'slim' : 'classic' };
}

async function resetSkin(uuid) {
  await mcApi(uuid, { method: 'DELETE', url: `${API}/skins/active` });
  return getMicrosoftSkin(uuid);
}

/** capeId null ise pelerin gizlenir */
async function setCape(uuid, capeId) {
  if (capeId === null) {
    await mcApi(uuid, { method: 'DELETE', url: `${API}/capes/active` });
  } else {
    if (typeof capeId !== 'string' || !/^[0-9a-f-]{32,36}$/i.test(capeId)) throw new GameError('invalidCape');
    await mcApi(uuid, {
      method: 'PUT',
      url: `${API}/capes/active`,
      body: JSON.stringify({ capeId }),
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return getMicrosoftSkin(uuid);
}

// ---------------------------------------------------------------------------
// Offline hesap skini (yalnızca launcher önizlemesi; offline oyunda sunucular göstermez)
// ---------------------------------------------------------------------------

const OFFLINE_KEY = 'offlineSkin';

async function getOfflineSkin() {
  const saved = store.get(OFFLINE_KEY, null);
  if (saved?.file && /^[0-9a-f]{40}\.png$/.test(saved.file)) {
    try {
      const buf = await fsp.readFile(path.join(skinsDir(), saved.file));
      return { custom: true, variant: VARIANTS.has(saved.variant) ? saved.variant : 'classic', dataUrl: toDataUrl(buf) };
    } catch {
      /* dosya silinmiş: varsayılana dön */
    }
  }
  const variant = VARIANTS.has(saved?.variant) ? saved.variant : 'classic';
  const defaults = await getDefaultSkins();
  return { custom: false, variant, dataUrl: defaults[variant === 'slim' ? 'alex' : 'steve'] };
}

async function setOfflineSkin(fileId, variant) {
  if (!VARIANTS.has(variant)) throw new GameError('invalidVariant');
  if (fileId === null) {
    // Varsayılan Steve/Alex'e dön; seçilen model kalır
    store.set(OFFLINE_KEY, { file: null, variant });
    return getOfflineSkin();
  }
  if (fileId === undefined) {
    const saved = store.get(OFFLINE_KEY, null) ?? {};
    store.set(OFFLINE_KEY, { ...saved, variant });
    return getOfflineSkin();
  }
  const { buf } = takePicked(fileId);
  const file = `${crypto.createHash('sha1').update(buf).digest('hex')}.png`;
  await fsp.mkdir(skinsDir(), { recursive: true });
  await fsp.writeFile(path.join(skinsDir(), file), buf);
  const previous = store.get(OFFLINE_KEY, null)?.file;
  store.set(OFFLINE_KEY, { file, variant });
  if (previous && previous !== file && /^[0-9a-f]{40}\.png$/.test(previous)) {
    await fsp.rm(path.join(skinsDir(), previous), { force: true }).catch(() => {});
  }
  return getOfflineSkin();
}

// ---------------------------------------------------------------------------
// Varsayılan Steve / Alex: Mojang dokuları uygulamaya gömülmez, kullanıcının indirdiği
// oyun jar'ından okunur ve önbelleğe alınır.
// ---------------------------------------------------------------------------

const DEFAULT_PATHS = {
  steve: ['assets/minecraft/textures/entity/player/wide/steve.png', 'assets/minecraft/textures/entity/steve.png'],
  alex: ['assets/minecraft/textures/entity/player/slim/alex.png', 'assets/minecraft/textures/entity/alex.png'],
};
let defaultsCache = null;

async function getDefaultSkins() {
  if (defaultsCache?.steve && defaultsCache?.alex) return defaultsCache;
  const result = {};
  for (const name of ['steve', 'alex']) {
    try {
      result[name] = toDataUrl(await fsp.readFile(path.join(skinsDir(), `default-${name}.png`)));
    } catch {
      /* henüz çıkarılmadı */
    }
  }
  if (!result.steve || !result.alex) {
    const versionsDir = path.join(gameRoot(), 'versions');
    const dirs = await fsp.readdir(versionsDir).catch(() => []);
    for (const id of dirs.sort().reverse()) {
      if (result.steve && result.alex) break;
      const json = await readJson(path.join(versionsDir, id, `${id}.json`));
      if (!json || json.inheritsFrom) continue; // yalnızca vanilla jar'lar
      let zip;
      try {
        zip = new AdmZip(path.join(versionsDir, id, `${id}.jar`));
      } catch {
        continue;
      }
      for (const name of ['steve', 'alex']) {
        if (result[name]) continue;
        const entry = DEFAULT_PATHS[name].map((p) => zip.getEntry(p)).find(Boolean);
        if (!entry) continue;
        const buf = entry.getData();
        await fsp.mkdir(skinsDir(), { recursive: true });
        await fsp.writeFile(path.join(skinsDir(), `default-${name}.png`), buf);
        result[name] = toDataUrl(buf);
      }
    }
  }
  // Hiç oyun indirilmemişse null: arayüz düz renkli bir model gösterir
  defaultsCache = { steve: result.steve ?? null, alex: result.alex ?? result.steve ?? null };
  return defaultsCache;
}

module.exports = {
  loadSkinFile,
  getMicrosoftSkin,
  uploadSkin,
  resetSkin,
  setCape,
  getOfflineSkin,
  setOfflineSkin,
  getDefaultSkins,
  checkSkinPng,
  takePicked,
  uploadSkinBuffer,
  getRawProfile,
  fetchActiveSkin,
  toDataUrl,
  VARIANTS,
};
