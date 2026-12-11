// Skin dolabı: birden fazla skini Haku'da saklar, profillere bağlar ve profil başlatılırken
// Microsoft hesabının skinini otomatik değiştirir.
const { app } = require('electron');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');

const store = require('../settings-store');
const skins = require('./skins');
const { GameError } = require('./versions');

const KEY = 'wardrobe';
const MAX_ITEMS = 40;
const DEFAULT_BINDING = '*'; // bağlı skini olmayan profiller ve profilsiz sürümler
const ID_RE = /^[0-9a-f]{16}$/;
const FILE_RE = /^[0-9a-f]{40}\.png$/;
const PROFILE_RE = /^[a-z0-9]{12}$/;
const UUID_RE = /^[0-9a-f]{32}$/;
const dir = () => path.join(app.getPath('userData'), 'skins', 'wardrobe');

const cleanName = (v) =>
  typeof v === 'string'
    ? v.replace(/[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32)
    : '';

function load() {
  const raw = store.get(KEY, null) ?? {};
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .filter((i) => i && ID_RE.test(i.id) && FILE_RE.test(i.file))
    .map((i) => ({
      id: i.id,
      file: i.file,
      name: cleanName(i.name) || 'Skin',
      variant: skins.VARIANTS.has(i.variant) ? i.variant : 'classic',
      addedAt: Number.isFinite(i.addedAt) ? i.addedAt : 0,
    }))
    .slice(0, MAX_ITEMS);
  const ids = new Set(items.map((i) => i.id));
  const bindings = {};
  for (const [profileId, itemId] of Object.entries(raw.bindings ?? {})) {
    if ((profileId === DEFAULT_BINDING || PROFILE_RE.test(profileId)) && ids.has(itemId)) bindings[profileId] = itemId;
  }
  const applied = {};
  for (const [uuid, a] of Object.entries(raw.applied ?? {})) {
    if (UUID_RE.test(uuid) && a && FILE_RE.test(a.file) && typeof a.url === 'string') applied[uuid] = { file: a.file, variant: a.variant, url: a.url };
  }
  return { items, bindings, applied };
}

const save = (data) => store.set(KEY, data);

async function readItem(item) {
  return fsp.readFile(path.join(dir(), item.file));
}

/** Arayüz için: dokular data: URL, her skinin bağlı olduğu profiller */
async function listWardrobe() {
  const { items, bindings } = load();
  const out = [];
  for (const item of items) {
    let dataUrl = null;
    try {
      dataUrl = skins.toDataUrl(await readItem(item));
    } catch {
      continue; // dosya silinmiş
    }
    out.push({ id: item.id, name: item.name, variant: item.variant, addedAt: item.addedAt, dataUrl });
  }
  return { items: out, bindings };
}

async function storeBuffer(buf, name, variant) {
  skins.checkSkinPng(buf);
  if (!skins.VARIANTS.has(variant)) throw new GameError('invalidVariant');
  const data = load();
  if (data.items.length >= MAX_ITEMS) throw new GameError('wardrobeFull');
  const file = `${crypto.createHash('sha1').update(buf).digest('hex')}.png`;
  await fsp.mkdir(dir(), { recursive: true });
  await fsp.writeFile(path.join(dir(), file), buf);
  const item = { id: crypto.randomBytes(8).toString('hex'), file, name: cleanName(name) || 'Skin', variant, addedAt: Date.now() };
  data.items.push(item);
  save(data);
  return { ok: true, id: item.id, ...(await listWardrobe()) };
}

/** Seçilmiş (skins.loadSkinFile) dosyayı dolaba ekler */
async function addSkin(fileId, name, variant) {
  const { buf, name: fileName } = skins.takePicked(fileId);
  return storeBuffer(buf, cleanName(name) || cleanName(fileName.replace(/\.png$/i, '')), variant);
}

/** Microsoft hesabının şu anki skinini dolaba kaydeder */
async function saveCurrent(uuid, name) {
  const { buf, variant } = await skins.fetchActiveSkin(uuid);
  return storeBuffer(buf, name, variant);
}

async function updateSkin(id, patch) {
  const data = load();
  const item = data.items.find((i) => i.id === id);
  if (!item) throw new GameError('skinNotFound');
  if (patch?.name !== undefined) item.name = cleanName(patch.name) || item.name;
  if (patch?.variant !== undefined) {
    if (!skins.VARIANTS.has(patch.variant)) throw new GameError('invalidVariant');
    item.variant = patch.variant;
  }
  save(data);
  return listWardrobe();
}

async function removeSkin(id) {
  const data = load();
  const item = data.items.find((i) => i.id === id);
  if (!item) throw new GameError('skinNotFound');
  data.items = data.items.filter((i) => i.id !== id);
  for (const [profileId, itemId] of Object.entries(data.bindings)) if (itemId === id) delete data.bindings[profileId];
  save(data);
  // Aynı PNG başka bir kayıtta da kullanılıyorsa dosya kalır
  if (!data.items.some((i) => i.file === item.file)) await fsp.rm(path.join(dir(), item.file), { force: true }).catch(() => {});
  return listWardrobe();
}

/** profileId: profil kimliği ya da '*' (diğer tüm profiller); itemId null ise bağ kaldırılır */
async function bindSkin(profileId, itemId) {
  if (profileId !== DEFAULT_BINDING && !PROFILE_RE.test(String(profileId))) throw new GameError('invalidProfile');
  const data = load();
  if (itemId === null) delete data.bindings[profileId];
  else {
    if (!data.items.some((i) => i.id === itemId)) throw new GameError('skinNotFound');
    data.bindings[profileId] = itemId;
  }
  save(data);
  return listWardrobe();
}

/** Skini hesaba yükler ve neyin yüklendiğini hatırlar (tekrar tekrar yüklememek için) */
async function wear(uuid, item) {
  const buf = await readItem(item);
  const profile = await skins.uploadSkinBuffer(uuid, buf, `${item.name}.png`, item.variant);
  const active = profile?.skins?.find((s) => s.state === 'ACTIVE');
  const data = load();
  if (active?.url) data.applied[uuid] = { file: item.file, variant: item.variant, url: active.url };
  else delete data.applied[uuid];
  save(data);
  return profile;
}

async function wearSkin(uuid, id) {
  const item = load().items.find((i) => i.id === id);
  if (!item) throw new GameError('skinNotFound');
  await wear(uuid, item);
  return skins.getMicrosoftSkin(uuid);
}

/** Başlatılacak profil için hangi skin? (bağ yoksa varsayılan; o da yoksa null) */
function skinFor(profileId) {
  const { items, bindings } = load();
  const id = (profileId && bindings[profileId]) || bindings[DEFAULT_BINDING];
  return items.find((i) => i.id === id) ?? null;
}

/**
 * Oyun başlarken çağrılır. Hesap zaten bu skini giyiyorsa (son yüklemenin adresi hâlâ etkinse)
 * yükleme atlanır. Sonuç: { applied | unchanged | none, name }.
 */
async function applyForLaunch(profileId, uuid) {
  const item = skinFor(profileId);
  if (!item) return { status: 'none' };
  const last = load().applied[uuid];
  if (last && last.file === item.file && last.variant === item.variant) {
    const profile = await skins.getRawProfile(uuid);
    const active = profile?.skins?.find((s) => s.state === 'ACTIVE');
    if (active?.url === last.url) return { status: 'unchanged', name: item.name };
  }
  await wear(uuid, item);
  return { status: 'applied', name: item.name };
}

module.exports = {
  DEFAULT_BINDING,
  listWardrobe,
  addSkin,
  saveCurrent,
  updateSkin,
  removeSkin,
  bindSkin,
  wearSkin,
  skinFor,
  applyForLaunch,
};
