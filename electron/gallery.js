const { app, ipcMain, net } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const store = require('./settings-store');
const { galleryDir } = require('./media-protocol');
const { applyGalleryBackground, currentBackground, resetIfGallery } = require('./background');

/**
 * Haku Galerisi: küratörlü canlı duvar kağıtları.
 * Liste GitHub'daki haku-wallpapers deposunun wallpapers.json dosyasından okunur; videolar ve önizlemeler
 * aynı deponun Releases dosyalarıdır. Her dosya SHA-256 ile doğrulanır; doğrulanmayan dosya kullanılmaz.
 * İndirilenler userData/wallpapers klasöründe tutulur ve haku-media://gallery/<dosya> ile oynatılır.
 */
const REPO = 'zv7f2p98xb-lang/haku-wallpapers';
const MANIFEST_URL = `https://raw.githubusercontent.com/${REPO}/main/wallpapers.json`;
const ASSET_PREFIX = `https://github.com/${REPO}/releases/download/`;

const MANIFEST_MAX_BYTES = 512 * 1024;
const THUMB_MAX_BYTES = 2 * 1024 * 1024;
const VIDEO_MAX_BYTES = 300 * 1024 * 1024;
const MAX_ITEMS = 200;
const FETCH_TIMEOUT_MS = 15000;
const CACHE_KEY = 'gallery';
const INSTALLED_KEY = 'galleryInstalled';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const VIDEO_EXT = new Set(['.mp4', '.webm']);
const THUMB_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

class GalleryError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = (code) => {
  throw new GalleryError(code);
};

// Geliştirme ve test: paketlenmemiş uygulamada HAKU_GALLERY_URL ile yerel bir liste kullanılabilir.
// Kurulu uygulama yalnızca GitHub'daki resmi listeyi okur.
function source() {
  const dev = !app.isPackaged && process.env.HAKU_GALLERY_URL;
  if (dev) {
    const base = new URL(dev);
    return { manifest: base.href, assetPrefix: `${base.origin}/` };
  }
  return { manifest: MANIFEST_URL, assetPrefix: ASSET_PREFIX };
}

const clean = (v, max) => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim();
  return s ? s.slice(0, max) : null;
};

function assetUrl(raw, prefix, exts) {
  if (typeof raw !== 'string' || raw.length > 400 || !raw.startsWith(prefix)) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.search || url.hash || url.username || url.password) return null;
  const ext = path.extname(url.pathname).toLowerCase();
  const ok = exts instanceof Set ? exts.has(ext) : Object.hasOwn(exts, ext);
  return ok ? { href: url.href, ext } : null;
}

/** Listedeki bir öğeyi doğrular; geçersizse null */
function sanitizeItem(raw, prefix) {
  if (!raw || typeof raw !== 'object' || !ID_RE.test(raw.id ?? '')) return null;
  const name = clean(raw.name, 40);
  const video = assetUrl(raw.video?.url, prefix, VIDEO_EXT);
  const thumb = assetUrl(raw.thumbnail?.url, prefix, THUMB_MIME);
  const size = Number(raw.video?.size);
  if (!name || !video || !thumb) return null;
  if (!SHA_RE.test(raw.video?.sha256 ?? '') || !SHA_RE.test(raw.thumbnail?.sha256 ?? '')) return null;
  if (!Number.isSafeInteger(size) || size < 1 || size > VIDEO_MAX_BYTES) return null;
  const tags = Array.isArray(raw.tags) ? raw.tags.map((x) => clean(x, 20)).filter(Boolean).slice(0, 6) : [];
  return {
    id: raw.id,
    name,
    description: clean(raw.description, 160),
    author: clean(raw.author, 40) ?? 'Haku',
    license: clean(raw.license, 40),
    tags,
    duration: Number.isFinite(raw.duration) && raw.duration > 0 && raw.duration < 3600 ? Math.round(raw.duration) : null,
    width: Number.isSafeInteger(raw.width) ? raw.width : null,
    height: Number.isSafeInteger(raw.height) ? raw.height : null,
    video: { url: video.href, ext: video.ext, sha256: raw.video.sha256, size },
    thumbnail: { url: thumb.href, ext: thumb.ext, sha256: raw.thumbnail.sha256 },
  };
}

function sanitizeManifest(raw, prefix) {
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || !Array.isArray(raw.wallpapers)) return null;
  const seen = new Set();
  const items = [];
  for (const it of raw.wallpapers.slice(0, MAX_ITEMS)) {
    const item = sanitizeItem(it, prefix);
    if (item && !seen.has(item.id)) {
      seen.add(item.id);
      items.push(item);
    }
  }
  return items;
}

/** Boyut sınırlı indirme (Buffer). Sınır aşılırsa iptal. */
async function fetchBuffer(url, maxBytes, signal) {
  const res = await net.fetch(url, { signal, cache: 'no-store', redirect: 'follow' });
  if (!res.ok) fail(res.status === 404 ? 'notFound' : 'network');
  const declared = Number(res.headers.get('content-length'));
  if (declared > maxBytes) fail('tooLarge');
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > maxBytes) fail('tooLarge');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

const withTimeout = async (fn, ms = FETCH_TIMEOUT_MS) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } catch (err) {
    if (err instanceof GalleryError) throw err;
    throw new GalleryError('network');
  } finally {
    clearTimeout(timer);
  }
};

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const fileFor = (item) => `${item.id}-${item.video.sha256.slice(0, 12)}${item.video.ext}`;
const thumbFile = (item) => `${item.id}-${item.thumbnail.sha256.slice(0, 12)}${item.thumbnail.ext}`;
const thumbsDir = () => path.join(galleryDir(), 'thumbs');

async function exists(p) {
  try {
    return (await fsp.stat(p)).isFile();
  } catch {
    return false;
  }
}

/** Önizleme resmi: diskte yoksa indirilir ve doğrulanır → data URL (hata olursa null) */
async function thumbnailFor(item) {
  const file = path.join(thumbsDir(), thumbFile(item));
  try {
    let buf = (await exists(file)) ? await fsp.readFile(file) : null;
    if (!buf || sha256(buf) !== item.thumbnail.sha256) {
      buf = await withTimeout((signal) => fetchBuffer(item.thumbnail.url, THUMB_MAX_BYTES, signal));
      if (sha256(buf) !== item.thumbnail.sha256) return null;
      await fsp.mkdir(thumbsDir(), { recursive: true });
      await fsp.writeFile(file, buf);
    }
    return `data:${THUMB_MIME[item.thumbnail.ext]};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

const installedMap = () => {
  const v = store.get(INSTALLED_KEY, {});
  return v && typeof v === 'object' ? v : {};
};

/** İndirilmiş öğeler (liste değişse ya da çevrimdışı olsa da kullanılabilir) */
async function installedItems() {
  const map = installedMap();
  const out = {};
  let changed = false;
  for (const [id, entry] of Object.entries(map)) {
    if (ID_RE.test(id) && typeof entry?.file === 'string' && (await exists(path.join(galleryDir(), path.basename(entry.file))))) out[id] = entry;
    else changed = true;
  }
  if (changed) store.set(INSTALLED_KEY, out);
  return out;
}

/** Galeri listesi → { items: [...], stale, error? } */
async function listGallery() {
  const { manifest, assetPrefix } = source();
  let items = null;
  let stale = false;
  let error = null;
  try {
    const buf = await withTimeout((signal) => fetchBuffer(manifest, MANIFEST_MAX_BYTES, signal));
    items = sanitizeManifest(JSON.parse(buf.toString('utf8')), assetPrefix);
    if (!items) error = 'badManifest';
    else store.set(CACHE_KEY, { items, fetchedAt: Date.now(), manifest });
  } catch (err) {
    error = err instanceof GalleryError ? err.code : 'badManifest';
  }
  if (!items) {
    const cache = store.get(CACHE_KEY);
    // Önbellek yeniden doğrulanır (elle değiştirilmiş olabilir)
    if (cache?.manifest === manifest && Array.isArray(cache.items)) {
      items = sanitizeManifest({ version: 1, wallpapers: cache.items.map((i) => ({ ...i, video: { ...i.video }, thumbnail: { ...i.thumbnail } })) }, assetPrefix) ?? [];
      stale = true;
    } else items = [];
  }

  const installed = await installedItems();
  const active = currentBackground();
  const result = await Promise.all(
    items.map(async (item) => ({
      id: item.id,
      name: item.name,
      description: item.description,
      author: item.author,
      license: item.license,
      tags: item.tags,
      duration: item.duration,
      width: item.width,
      height: item.height,
      size: item.video.size,
      thumbnail: await thumbnailFor(item),
      installed: installed[item.id]?.sha256 === item.video.sha256,
      updateAvailable: Boolean(installed[item.id]) && installed[item.id].sha256 !== item.video.sha256,
      active: active?.kind === 'gallery' && active.id === item.id,
    })),
  );
  // Listeden kaldırılmış ama indirilmiş olanlar da görünsün
  for (const [id, entry] of Object.entries(installed)) {
    if (result.some((r) => r.id === id)) continue;
    result.push({ id, name: clean(entry.name, 40) ?? id, description: null, author: clean(entry.author, 40) ?? 'Haku', license: null, tags: [], duration: null, width: null, height: null, size: entry.size ?? null, thumbnail: null, installed: true, updateAvailable: false, retired: true, active: active?.kind === 'gallery' && active.id === id });
  }
  return { items: result, stale, error: stale || !items.length ? error : null };
}

function itemById(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) fail('invalidInput');
  const { manifest, assetPrefix } = source();
  const cache = store.get(CACHE_KEY);
  const items = cache?.manifest === manifest && Array.isArray(cache.items) ? (sanitizeManifest({ version: 1, wallpapers: cache.items }, assetPrefix) ?? []) : [];
  return items.find((i) => i.id === id) ?? null;
}

const downloads = new Map(); // id → AbortController

/** Videoyu indirir, boyut ve SHA-256 doğrular, sonra kaydeder. send: ilerleme bildirimi */
async function downloadWallpaper(id, send) {
  const item = itemById(id) ?? fail('notFound');
  if (downloads.has(id)) fail('busy');
  const dir = galleryDir();
  await fsp.mkdir(dir, { recursive: true });
  const final = path.join(dir, fileFor(item));
  const part = `${final}.part`;
  const ctrl = new AbortController();
  downloads.set(id, ctrl);
  let lastSent = 0;
  try {
    const res = await net.fetch(item.video.url, { signal: ctrl.signal, cache: 'no-store', redirect: 'follow' }).catch(() => fail(ctrl.signal.aborted ? 'canceled' : 'network'));
    if (!res.ok) fail(res.status === 404 ? 'notFound' : 'network');
    const hash = crypto.createHash('sha256');
    const out = fs.createWriteStream(part);
    let received = 0;
    try {
      for await (const chunk of res.body) {
        received += chunk.length;
        if (received > item.video.size) fail('verifyFailed');
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
        const now = Date.now();
        if (now - lastSent > 150) {
          lastSent = now;
          send({ id, received, total: item.video.size });
        }
      }
    } catch (err) {
      if (err instanceof GalleryError) throw err;
      fail(ctrl.signal.aborted ? 'canceled' : 'network');
    } finally {
      await new Promise((r) => out.end(r));
    }
    if (received !== item.video.size || hash.digest('hex') !== item.video.sha256) fail('verifyFailed');
    let saved = path.basename(final);
    try {
      await fsp.rename(part, final);
    } catch {
      // Windows: aynı adlı dosya silinmiş ama oynatıcı hâlâ tutuyorsa (silinme bekliyor) farklı adla kaydet
      saved = `${item.id}-${item.video.sha256.slice(0, 12)}-${Date.now().toString(36)}${item.video.ext}`;
      await fsp.rename(part, path.join(dir, saved));
    }
    // Aynı duvar kağıdının eski sürümünü sil (etkin olan dışında)
    const prev = installedMap()[id];
    if (prev?.file && prev.file !== saved && currentBackground()?.file !== prev.file) await fsp.rm(path.join(dir, path.basename(prev.file)), { force: true });
    store.set(INSTALLED_KEY, { ...installedMap(), [id]: { file: saved, sha256: item.video.sha256, name: item.name, author: item.author, size: item.video.size } });
    send({ id, received, total: item.video.size, done: true });
    return { ok: true };
  } catch (err) {
    await fsp.rm(part, { force: true }).catch(() => {});
    send({ id, error: err.code ?? 'network' });
    throw err;
  } finally {
    downloads.delete(id);
  }
}

function cancelDownload(id) {
  downloads.get(id)?.abort();
  return { ok: true };
}

/** İndirilmiş duvar kağıdını canlı arka plan yapar */
async function applyWallpaper(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) fail('invalidInput');
  const entry = (await installedItems())[id] ?? fail('notInstalled');
  return { background: applyGalleryBackground({ id, file: path.basename(entry.file), name: entry.name }) };
}

/** Diskten siler; etkin arka plansa varsayılana döner */
async function removeWallpaper(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) fail('invalidInput');
  const map = installedMap();
  const entry = map[id];
  const background = resetIfGallery(id);
  if (entry?.file) await fsp.rm(path.join(galleryDir(), path.basename(entry.file)), { force: true });
  delete map[id];
  store.set(INSTALLED_KEY, map);
  return { ok: true, ...(background !== undefined ? { background } : {}) };
}

function registerGalleryIpc(trustedWindow) {
  const guard = (handler) => async (event, ...args) => {
    const win = trustedWindow(event);
    if (!win) return { error: 'unauthorized' };
    try {
      return await handler(win, ...args);
    } catch (err) {
      if (!(err instanceof GalleryError)) console.error('[gallery]', err);
      return { error: err instanceof GalleryError ? err.code : 'unknown' };
    }
  };
  ipcMain.handle('gallery:list', guard(() => listGallery()));
  ipcMain.handle(
    'gallery:download',
    guard((win, id) =>
      downloadWallpaper(id, (p) => {
        if (!win.isDestroyed()) win.webContents.send('gallery:progress', p);
      }),
    ),
  );
  ipcMain.handle('gallery:cancel', guard((win, id) => cancelDownload(id)));
  ipcMain.handle('gallery:apply', guard((win, id) => applyWallpaper(id)));
  ipcMain.handle('gallery:remove', guard((win, id) => removeWallpaper(id)));
}

module.exports = { registerGalleryIpc, sanitizeManifest, listGallery, downloadWallpaper, applyWallpaper, removeWallpaper, MANIFEST_URL };
