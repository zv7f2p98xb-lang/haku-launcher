const { dialog, ipcMain } = require('electron');
const fsp = require('node:fs/promises');
const path = require('node:path');
const store = require('./settings-store');
const { MEDIA_SCHEME, ALLOWED_EXTENSIONS, backgroundsDir, galleryDir } = require('./media-protocol');

const MAX_BYTES = 1024 * 1024 * 1024; // 1 GB
const STORE_KEY = 'background';

/** Kayıtlı arka planı renderer'ın kullanacağı biçime çevirir. */
// Kayıt: { file, originalName } (kendi videon) ya da { kind: 'gallery', id, file, originalName } (Haku Galerisi)
const isGallery = (entry) => entry?.kind === 'gallery';
const dirFor = (entry) => (isGallery(entry) ? galleryDir() : backgroundsDir());

function toDto(entry) {
  if (!entry) return null;
  return {
    url: `${MEDIA_SCHEME}://${isGallery(entry) ? 'gallery' : 'background'}/${encodeURIComponent(entry.file)}`,
    name: entry.originalName,
    kind: isGallery(entry) ? 'gallery' : 'custom',
    galleryId: isGallery(entry) ? entry.id : null,
  };
}

/** Kayıtlı arka planı döndürür; dosya silinmişse kaydı temizler. */
async function currentEntry() {
  const entry = store.get(STORE_KEY);
  if (!entry?.file) return null;
  try {
    await fsp.access(path.join(dirFor(entry), path.basename(entry.file)));
    return entry;
  } catch {
    store.set(STORE_KEY, null);
    return null;
  }
}

/** backgrounds klasöründe `keep` dışındaki her şeyi siler. */
async function cleanBackgrounds(keep = null) {
  const dir = backgroundsDir();
  const files = await fsp.readdir(dir).catch(() => []);
  await Promise.all(
    files.filter((f) => f !== keep).map((f) => fsp.rm(path.join(dir, f), { force: true })),
  );
}

/** Renderer'dan gelen (çevrilmiş) diyalog metinlerini güvenli hale getirir. */
function dialogLabels(raw) {
  const clean = (v) => (typeof v === 'string' ? v.slice(0, 80) : undefined);
  return { title: clean(raw?.title), button: clean(raw?.button), filter: clean(raw?.filter) ?? 'Video' };
}

// Hatalar metin olarak değil kod olarak döner; renderer bunları seçili dile çevirir.
async function chooseBackground(win, rawLabels) {
  const labels = dialogLabels(rawLabels);
  const result = await dialog.showOpenDialog(win, {
    title: labels.title,
    buttonLabel: labels.button,
    properties: ['openFile'],
    filters: [{ name: labels.filter, extensions: ['mp4', 'webm'] }],
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };

  const source = result.filePaths[0];
  const ext = path.extname(source).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { error: 'unsupportedType' };
  }

  const stat = await fsp.stat(source);
  if (!stat.isFile()) return { error: 'notAFile' };
  if (stat.size > MAX_BYTES) return { error: 'tooLarge' };

  // Kopyayı userData'ya al: orijinal dosya taşınsa/silinse bile arka plan çalışmaya devam eder
  const dir = backgroundsDir();
  await fsp.mkdir(dir, { recursive: true });
  const file = `custom-${Date.now()}${ext}`;
  await fsp.copyFile(source, path.join(dir, file));
  await cleanBackgrounds(file);

  const entry = { file, originalName: path.basename(source) };
  store.set(STORE_KEY, entry);
  return { background: toDto(entry) };
}

async function resetBackground() {
  store.set(STORE_KEY, null);
  await cleanBackgrounds();
  return { background: null };
}

/**
 * @param {(event: Electron.IpcMainInvokeEvent) => Electron.BrowserWindow | null} trustedWindow
 *   Mesaj ana penceremizden geldiyse o pencereyi, değilse null döndürür.
 */
function registerBackgroundIpc(trustedWindow) {
  const guard = (handler) => async (event, ...args) => {
    const win = trustedWindow(event);
    if (!win) return { error: 'unauthorized' };
    try {
      return await handler(win, ...args);
    } catch (err) {
      console.error('[background]', err);
      return { error: 'unknown' };
    }
  };

  ipcMain.handle('background:get', guard(async () => ({ background: toDto(await currentEntry()) })));
  ipcMain.handle('background:choose', guard(chooseBackground));
  ipcMain.handle('background:reset', guard(resetBackground));
}

/** Galeriden indirilmiş bir videoyu arka plan yapar (dosya galeri klasöründe kalır) */
function applyGalleryBackground({ id, file, name }) {
  const entry = { kind: 'gallery', id, file, originalName: name };
  store.set(STORE_KEY, entry);
  // Önceki kendi videon artık kullanılmıyor
  cleanBackgrounds().catch(() => {});
  return toDto(entry);
}

/** Kayıtlı arka plan (dosya kontrolü yapmadan): { kind, id, file } | null */
function currentBackground() {
  const entry = store.get(STORE_KEY);
  if (!entry?.file) return null;
  return { kind: isGallery(entry) ? 'gallery' : 'custom', id: entry.id ?? null, file: entry.file };
}

/** Galeri öğesi siliniyorsa ve etkin arka plansa varsayılana dön. Değiştiyse null, değilse undefined döner. */
function resetIfGallery(id) {
  const entry = store.get(STORE_KEY);
  if (!isGallery(entry) || entry.id !== id) return undefined;
  store.set(STORE_KEY, null);
  return null;
}

module.exports = { registerBackgroundIpc, applyGalleryBackground, currentBackground, resetIfGallery };
