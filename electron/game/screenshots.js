const { clipboard, nativeImage, shell } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');

const { GameError } = require('./versions');
const { resolveScope, childPath } = require('./instances');

// ---------------------------------------------------------------------------
// Ekran görüntüsü galerisi: <oyun klasörü>/screenshots
//
// Görseller renderer'a dosya yolu olarak verilmez; mevcut haku-media:// protokolü üzerinden:
//   haku-media://screenshot/<kapsam>/<dosya>          → tam boy
//   haku-media://screenshot/<kapsam>/<dosya>?thumb=1  → ızgara için küçük JPEG
// ---------------------------------------------------------------------------

const EXTENSIONS = ['.png', '.jpg', '.jpeg'];
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
const MAX_LIST = 2000;
const THUMB_SIZE = { width: 384, height: 216 };
const THUMB_CACHE_LIMIT = 300;
const thumbCache = new Map(); // "yol|mtime" → Buffer

const screenshotsDir = (scope) => path.join(resolveScope(scope), 'screenshots');
const fileFor = (scope, name) => childPath(screenshotsDir(scope), name, { extensions: EXTENSIONS });
const mediaUrl = (scope, name) => `haku-media://screenshot/${encodeURIComponent(scope)}/${encodeURIComponent(name)}`;

async function listScreenshots(scope) {
  const dir = screenshotsDir(scope);
  const names = await fsp.readdir(dir).catch(() => []);
  const items = [];
  for (const name of names) {
    if (!EXTENSIONS.includes(path.extname(name).toLowerCase()) || name.startsWith('.')) continue;
    const stat = await fsp.stat(path.join(dir, name)).catch(() => null);
    if (!stat?.isFile()) continue;
    const url = mediaUrl(scope, name);
    items.push({ name, size: stat.size, mtime: stat.mtimeMs, url, thumbUrl: `${url}?thumb=1&v=${Math.round(stat.mtimeMs)}` });
  }
  items.sort((a, b) => b.mtime - a.mtime);
  return { scope, screenshots: items.slice(0, MAX_LIST), total: items.length };
}

async function existingFile(scope, name) {
  const file = fileFor(scope, name);
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new GameError('notFound');
  return { file, stat };
}

async function copyScreenshot(scope, name) {
  const { file } = await existingFile(scope, name);
  const image = nativeImage.createFromPath(file);
  if (image.isEmpty()) throw new GameError('invalidImage');
  clipboard.writeImage(image);
  return { ok: true };
}

async function revealScreenshot(scope, name) {
  const { file } = await existingFile(scope, name);
  shell.showItemInFolder(file);
  return { ok: true };
}

/** Kalıcı silme yok: Geri Dönüşüm Kutusu'na taşınır */
async function deleteScreenshot(scope, name) {
  const { file } = await existingFile(scope, name);
  try {
    await shell.trashItem(file);
  } catch (err) {
    throw new GameError('fileInUse', err.message);
  }
  for (const key of thumbCache.keys()) if (key.startsWith(`${file}|`)) thumbCache.delete(key);
  return listScreenshots(scope);
}

async function openScreenshotsFolder(scope) {
  const dir = screenshotsDir(scope);
  await fsp.mkdir(dir, { recursive: true });
  const error = await shell.openPath(dir);
  return error ? { error: 'openFailed', detail: error } : { ok: true };
}

async function thumbnail(file, mtimeMs) {
  const key = `${file}|${mtimeMs}`;
  if (thumbCache.has(key)) {
    const hit = thumbCache.get(key);
    thumbCache.delete(key); // LRU: en sona taşı
    thumbCache.set(key, hit);
    return hit;
  }
  let image;
  try {
    // Windows/macOS'ta sistemin küçük resim üreticisi (ana süreci bloklamaz)
    image = await nativeImage.createThumbnailFromPath(file, THUMB_SIZE);
  } catch {
    image = nativeImage.createFromPath(file);
    if (!image.isEmpty()) image = image.resize({ width: THUMB_SIZE.width, quality: 'good' });
  }
  if (!image || image.isEmpty()) return null;
  const buf = image.toJPEG(82);
  thumbCache.set(key, buf);
  if (thumbCache.size > THUMB_CACHE_LIMIT) thumbCache.delete(thumbCache.keys().next().value);
  return buf;
}

/** media-protocol.js çağırır: haku-media://screenshot/<kapsam>/<dosya> */
async function serveScreenshot(url) {
  const [scopePart, namePart, ...rest] = url.pathname.replace(/^\/+/, '').split('/');
  if (!scopePart || !namePart || rest.length) return null;
  let file;
  let stat;
  try {
    ({ file, stat } = await existingFile(decodeURIComponent(scopePart), decodeURIComponent(namePart)));
  } catch {
    return null;
  }
  const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
  if (url.searchParams.get('thumb') === '1') {
    const buf = await thumbnail(file, stat.mtimeMs);
    if (!buf) return null;
    return new Response(buf, { status: 200, headers: { ...headers, 'Content-Type': 'image/jpeg', 'Content-Length': String(buf.length) } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), {
    status: 200,
    headers: { ...headers, 'Content-Type': MIME[path.extname(file).toLowerCase()], 'Content-Length': String(stat.size) },
  });
}

module.exports = { listScreenshots, copyScreenshot, revealScreenshot, deleteScreenshot, openScreenshotsFolder, serveScreenshot };
