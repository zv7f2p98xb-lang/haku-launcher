const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');

const store = require('../settings-store');
const { gameRoot } = require('./game-settings');
const { GameError, isValidVersionId } = require('./versions');

// Profiller haku-settings.json içinde "profiles" anahtarında tutulur.
// Her profilin oyun klasörü ayrıdır: <gameRoot>/profiles/<profil id>
const STORE_KEY = 'profiles';
const LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
const MAX_PROFILES = 200;

/**
 * @typedef {{
 *   id: string, name: string, mcVersion: string,
 *   loader: 'vanilla'|'fabric'|'quilt'|'forge'|'neoforge', loaderVersion: string | null,
 *   versionId: string | null,  // fabric/quilt: versions/ altındaki özel sürüm adı
 *   source: { type: 'mrpack', name: string, version: string | null }
 *         | { type: 'share', name: string, from: string | null }
 *         | { type: 'friend', hostId: string, from: string | null }   // arkadaş dünyasına katılma profili
 *         | null,
 *   createdAt: number, lastPlayed: number | null,
 * }} Profile
 */

const isProfileId = (id) => typeof id === 'string' && /^[a-z0-9]{12}$/.test(id);
const isLoaderVersion = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9.+_\-]{0,63}$/.test(v) && !v.includes('..');

function cleanName(name, fallback) {
  const text = typeof name === 'string' ? name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 48) : '';
  return text || fallback;
}

/** Profilin nereden geldiği: .mrpack dosyası ya da arkadaştan gelen paket */
function sanitizeSource(src) {
  if (src?.type === 'mrpack') {
    return { type: 'mrpack', name: cleanName(src.name, 'Modpack'), version: typeof src.version === 'string' ? src.version.slice(0, 64) : null };
  }
  if (src?.type === 'friend' && typeof src.hostId === 'string' && /^[0-9a-f-]{36}$/i.test(src.hostId)) {
    const from = typeof src.from === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(src.from) ? src.from : null;
    return { type: 'friend', hostId: src.hostId.toLowerCase(), from };
  }
  if (src?.type === 'share') {
    const from = typeof src.from === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(src.from) ? src.from : null;
    return { type: 'share', name: cleanName(src.name, 'Modpack'), from };
  }
  return null;
}

/** Diskten okunan kaydı doğrular; bozuk kayıtlar atlanır. */
function sanitize(raw) {
  if (!raw || !isProfileId(raw.id) || !isValidVersionId(raw.mcVersion) || !LOADERS.includes(raw.loader)) return null;
  const vanilla = raw.loader === 'vanilla';
  return {
    id: raw.id,
    name: cleanName(raw.name, raw.mcVersion),
    mcVersion: raw.mcVersion,
    loader: raw.loader,
    loaderVersion: !vanilla && isLoaderVersion(raw.loaderVersion) ? raw.loaderVersion : null,
    versionId: !vanilla && isValidVersionId(raw.versionId) ? raw.versionId : null,
    source: sanitizeSource(raw.source),
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    lastPlayed: Number.isFinite(raw.lastPlayed) ? raw.lastPlayed : null,
  };
}

function load() {
  const list = store.get(STORE_KEY, []);
  return Array.isArray(list) ? list.map(sanitize).filter(Boolean) : [];
}

function save(list) {
  store.set(STORE_KEY, list);
}

const profileDir = (id) => path.join(gameRoot(), 'profiles', id);

function listProfiles() {
  return load().map((p) => ({ ...p, gameDir: profileDir(p.id) }));
}

/** @returns {Profile} */
function getProfile(id) {
  if (!isProfileId(id)) throw new GameError('invalidProfile');
  const profile = load().find((p) => p.id === id);
  if (!profile) throw new GameError('profileNotFound');
  return profile;
}

function newId() {
  return crypto.randomBytes(9).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '0').slice(0, 12);
}

/** Yeni profil kaydı oluşturur ve klasörünü hazırlar. Loader kurulumu ayrı yapılır. */
async function createProfileRecord({ name, mcVersion, loader, loaderVersion = null, versionId = null, source = null }) {
  if (!isValidVersionId(mcVersion)) throw new GameError('invalidVersion');
  if (!LOADERS.includes(loader)) throw new GameError('invalidLoader');
  if (loader !== 'vanilla' && !isLoaderVersion(loaderVersion)) throw new GameError('invalidLoaderVersion');

  const list = load();
  if (list.length >= MAX_PROFILES) throw new GameError('tooManyProfiles');

  const profile = sanitize({
    id: newId(),
    name: cleanName(name, loader === 'vanilla' ? `Minecraft ${mcVersion}` : `${mcVersion} ${loader}`),
    mcVersion,
    loader,
    loaderVersion,
    versionId,
    source,
    createdAt: Date.now(),
    lastPlayed: null,
  });
  await fsp.mkdir(profileDir(profile.id), { recursive: true });
  save([...list, profile]);
  return profile;
}

function updateProfile(id, patch) {
  const list = load();
  const index = list.findIndex((p) => p.id === id);
  if (index < 0) throw new GameError('profileNotFound');
  const next = { ...list[index] };
  if (patch && 'name' in patch) next.name = cleanName(patch.name, next.name);
  // Aşağıdakiler yalnızca main süreç içinden (kurulum/başlatma) güncellenir
  if (patch && 'lastPlayed' in patch) next.lastPlayed = patch.lastPlayed;
  if (patch && 'versionId' in patch) next.versionId = patch.versionId;
  // Arkadaş profili ev sahibinin sürümüne eşitlenirken (yalnızca main süreç)
  if (patch && 'mcVersion' in patch) next.mcVersion = patch.mcVersion;
  if (patch && 'loader' in patch) next.loader = patch.loader;
  if (patch && 'loaderVersion' in patch) next.loaderVersion = patch.loaderVersion;
  if (patch && 'source' in patch) next.source = patch.source;
  list[index] = sanitize(next);
  save(list);
  return list[index];
}

/** Profili siler; deleteFiles ise oyun klasörünü (dünyalar dahil) Geri Dönüşüm Kutusu'na taşır. */
async function deleteProfile(id, { deleteFiles = false, trash } = {}) {
  getProfile(id);
  save(load().filter((p) => p.id !== id));
  if (deleteFiles) {
    const dir = profileDir(id);
    try {
      if (trash) await trash(dir);
      else await fsp.rm(dir, { recursive: true, force: true });
    } catch (err) {
      if (err.code !== 'ENOENT') throw new GameError('deleteFailed', err.message);
    }
  }
  return { ok: true };
}

// Kurulum/içe aktarma süren profiller: bu sırada başlatılamaz ve silinemez
const busy = new Set();
const isProfileBusy = (id) => busy.has(id);
async function withProfileBusy(id, fn) {
  if (busy.has(id)) throw new GameError('profileBusy');
  busy.add(id);
  try {
    return await fn();
  } finally {
    busy.delete(id);
  }
}

module.exports = {
  LOADERS,
  isProfileBusy,
  withProfileBusy,
  isProfileId,
  isLoaderVersion,
  profileDir,
  listProfiles,
  getProfile,
  createProfileRecord,
  updateProfile,
  deleteProfile,
};
