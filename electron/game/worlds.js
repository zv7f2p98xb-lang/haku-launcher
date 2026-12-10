const { shell } = require('electron');
const archiver = require('archiver');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');

const { GameError } = require('./versions');
const { resolveScope, childPath } = require('./instances');

// ---------------------------------------------------------------------------
// Dünyalar (<oyun klasörü>/saves) ve tek tıkla yedekleme (<oyun klasörü>/backups/*.zip)
// ---------------------------------------------------------------------------

const MAX_ICON_BYTES = 256 * 1024;
const GAME_MODES = ['survival', 'creative', 'adventure', 'spectator'];

const savesDir = (scope) => path.join(resolveScope(scope), 'saves');
const backupsDir = (scope) => path.join(resolveScope(scope), 'backups');

// --- level.dat (gzip'li NBT) içinden yalnızca birkaç alan ---
function readNbtSummary(buf) {
  const data = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
  let off = 0;
  const u8 = () => data.readUInt8(off++);
  const i16 = () => {
    const v = data.readInt16BE(off);
    off += 2;
    return v;
  };
  const i32 = () => {
    const v = data.readInt32BE(off);
    off += 4;
    return v;
  };
  const str = () => {
    const len = data.readUInt16BE(off);
    off += 2;
    const v = data.toString('utf8', off, off + len);
    off += len;
    return v;
  };
  const out = {};
  let depth = 0;

  // tagPath: etiketin tam yolu, ör. "Data/LevelName"
  const payload = (type, tagPath) => {
    switch (type) {
      case 1: off += 1; return;
      case 2: off += 2; return;
      case 3: {
        const v = i32();
        if (tagPath === 'Data/GameType') out.gameType = v;
        return;
      }
      case 4: {
        const v = data.readBigInt64BE(off);
        off += 8;
        if (tagPath === 'Data/LastPlayed') out.lastPlayed = Number(v);
        return;
      }
      case 5: off += 4; return;
      case 6: off += 8; return;
      case 7: {
        // Not: "off += i32()" yazılamaz; off, i32() onu ilerletmeden önce okunur
        const n = i32();
        off += n;
        return;
      }
      case 8: {
        const v = str();
        if (tagPath === 'Data/LevelName') out.levelName = v;
        if (tagPath === 'Data/Version/Name') out.version = v;
        return;
      }
      case 9: {
        const itemType = u8();
        const len = i32();
        for (let i = 0; i < len; i++) payload(itemType, `${tagPath}/[]`);
        return;
      }
      case 10: {
        if (++depth > 64) throw new Error('nbt too deep');
        for (;;) {
          const t = u8();
          if (t === 0) break;
          payload(t, `${tagPath}/${str()}`);
        }
        depth--;
        return;
      }
      case 11: {
        const n = i32();
        off += n * 4;
        return;
      }
      case 12: {
        const n = i32();
        off += n * 8;
        return;
      }
      default:
        throw new Error(`bad nbt tag ${type}`);
    }
  };
  // Kök: isimsiz compound; "Data" doğrudan çocuk
  if (u8() !== 10) throw new Error('not nbt');
  str();
  for (;;) {
    const t = u8();
    if (t === 0) break;
    payload(t, str());
    if (out.levelName !== undefined && out.lastPlayed !== undefined && out.gameType !== undefined && out.version !== undefined) break;
  }
  return out;
}

async function dirSize(dir, budget = { files: 200000 }) {
  let total = 0;
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (--budget.files < 0) break;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(full, budget);
    else if (e.isFile()) total += (await fsp.stat(full).catch(() => ({ size: 0 }))).size;
  }
  return total;
}

async function worldInfo(dir, folder) {
  const full = path.join(dir, folder);
  const levelDat = path.join(full, 'level.dat');
  const stat = await fsp.stat(levelDat).catch(() => null);
  if (!stat?.isFile()) return null;
  let summary = {};
  try {
    summary = readNbtSummary(await fsp.readFile(levelDat));
  } catch {
    /* bozuk level.dat: klasör adıyla göster */
  }
  let icon = null;
  const iconStat = await fsp.stat(path.join(full, 'icon.png')).catch(() => null);
  if (iconStat?.isFile() && iconStat.size <= MAX_ICON_BYTES) {
    icon = `data:image/png;base64,${(await fsp.readFile(path.join(full, 'icon.png'))).toString('base64')}`;
  }
  return {
    folder,
    name: summary.levelName || folder,
    lastPlayed: summary.lastPlayed || stat.mtimeMs,
    gameMode: GAME_MODES[summary.gameType] ?? null,
    version: summary.version ?? null,
    icon,
    size: await dirSize(full),
  };
}

async function listWorlds(scope) {
  const dir = savesDir(scope);
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  const worlds = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const info = await worldInfo(dir, e.name);
    if (info) worlds.push(info);
  }
  worlds.sort((a, b) => b.lastPlayed - a.lastPlayed);
  return { scope, worlds, backups: await listBackups(scope) };
}

async function listBackups(scope) {
  const dir = backupsDir(scope);
  const names = await fsp.readdir(dir).catch(() => []);
  const backups = [];
  for (const name of names) {
    if (!/\.zip$/i.test(name)) continue;
    const stat = await fsp.stat(path.join(dir, name)).catch(() => null);
    if (stat?.isFile()) backups.push({ name, size: stat.size, createdAt: stat.mtimeMs });
  }
  return backups.sort((a, b) => b.createdAt - a.createdAt);
}

// --- Yedekleme ---
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
/** Dosya adında sorun çıkaracak karakterleri at (Windows ayrılmış adları dahil) */
function safeBaseName(name) {
  let base = name.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 80);
  if (!base || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base)) base = `world_${base}`;
  return base;
}

const running = new Set();

/**
 * Dünyayı <oyun klasörü>/backups/<dünya>_YYYY-MM-DD_HH-mm.zip olarak sıkıştırır.
 * Zip içinde dünya klasörü kendi adıyla durur (saves'e geri açmak için).
 */
async function backupWorld(scope, folder, { onProgress, isInUse } = {}) {
  const dir = savesDir(scope);
  const worldDir = childPath(dir, folder);
  const stat = await fsp.stat(path.join(worldDir, 'level.dat')).catch(() => null);
  if (!stat?.isFile()) throw new GameError('worldNotFound');
  if (isInUse?.(scope)) throw new GameError('worldInUse');
  const key = `${scope}|${folder}`;
  if (running.has(key)) throw new GameError('backupInProgress');
  running.add(key);

  const totalBytes = await dirSize(worldDir);
  const outDir = backupsDir(scope);
  await fsp.mkdir(outDir, { recursive: true });
  const base = `${safeBaseName(folder)}_${stamp(new Date())}`;
  let name = `${base}.zip`;
  for (let i = 2; fs.existsSync(path.join(outDir, name)); i++) name = `${base}_${i}.zip`;
  const target = path.join(outDir, name);
  const partial = `${target}.part`;

  try {
    await new Promise((resolve, reject) => {
      const output = fs.createWriteStream(partial);
      const archive = archiver('zip', { zlib: { level: 6 } });
      let lastSent = 0;
      output.on('close', resolve);
      output.on('error', reject);
      archive.on('error', reject);
      // Oyunun açık tuttuğu kilit dosyası atlanır; okunamayan dosya yedeği bozmaz, uyarı olur
      archive.on('warning', (err) => (err.code === 'ENOENT' || err.code === 'EBUSY' ? undefined : reject(err)));
      archive.on('progress', (p) => {
        const now = Date.now();
        if (now - lastSent < 100) return;
        lastSent = now;
        onProgress?.({ folder, processed: p.fs.processedBytes, total: totalBytes });
      });
      archive.pipe(output);
      archive.glob('**/*', { cwd: worldDir, dot: true, ignore: ['session.lock'] }, { prefix: folder });
      archive.finalize();
    });
    await fsp.rename(partial, target);
  } catch (err) {
    await fsp.rm(partial, { force: true }).catch(() => {});
    throw err instanceof GameError ? err : new GameError('backupFailed', err.message);
  } finally {
    running.delete(key);
  }
  onProgress?.({ folder, processed: totalBytes, total: totalBytes, done: true });
  const size = (await fsp.stat(target)).size;
  return { backup: { name, size, createdAt: Date.now() }, backups: await listBackups(scope) };
}

async function openBackupsFolder(scope) {
  const dir = backupsDir(scope);
  await fsp.mkdir(dir, { recursive: true });
  const error = await shell.openPath(dir);
  return error ? { error: 'openFailed', detail: error } : { ok: true };
}

async function openWorldFolder(scope, folder) {
  const full = childPath(savesDir(scope), folder);
  const error = await shell.openPath(full);
  return error ? { error: 'openFailed', detail: error } : { ok: true };
}

module.exports = { listWorlds, listBackups, backupWorld, openBackupsFolder, openWorldFolder, readNbtSummary, safeBaseName };
