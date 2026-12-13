const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');

const { safeJoin } = require('./http');

/**
 * Arkadaş dünyasına katılırken Modrinth'te olmayan dosyaların taşınması.
 * Ev sahibi: collect() → upload(). Katılan: download().
 * Dosyalar Supabase Storage'da "<ev sahibi uid>/<sha1>" yolunda durur (supabase/world_files.sql);
 * config klasörü tek bir sıkıştırılmış paket olarak taşınır. İndirilen her şey özetiyle doğrulanır.
 */

const BUCKET = 'world-files';
const MB = 1024 * 1024;
const LIMITS = {
  fileBytes: 50 * MB,
  totalBytes: 150 * MB,
  files: 100,
  configFileBytes: MB,
  configBytes: 10 * MB, // sıkıştırılmadan önce
  configFiles: 2000,
};
const FOLDERS = { mods: '.jar', resourcepacks: '.zip', shaderpacks: '.zip' };
const CONFIG_EXTS = new Set(['.json', '.json5', '.jsonc', '.toml', '.properties', '.cfg', '.conf', '.txt', '.yml', '.yaml', '.ini', '.snbt']);
// Adı gizli bilgi taşıdığını düşündüren config dosyaları hiç gönderilmez
const SECRET_NAME_RE = /(token|secret|passw|credential|oauth|session|api[-_]?key|webhook)/i;
const SHA1_RE = /^[0-9a-f]{40}$/;
const STATE_FILE = 'haku-friend-files.json';

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');

/** "mods/x.jar" biçiminde, tek klasör derinliğinde güvenli bir yol mu? */
function isSharedPath(p) {
  if (typeof p !== 'string' || p.length > 160) return false;
  const m = /^([a-z]+)\/([^/\\:*?"<>|\u0000-\u001f]+)$/.exec(p);
  if (!m || !Object.hasOwn(FOLDERS, m[1]) || m[2].startsWith('.')) return false;
  return m[2].toLowerCase().endsWith(FOLDERS[m[1]]);
}

function isConfigPath(p) {
  if (typeof p !== 'string' || !p || p.length > 200 || /[\\:*?"<>|\u0000-\u001f]/.test(p)) return false;
  if (p.split('/').some((part) => !part || part.startsWith('.'))) return false;
  return CONFIG_EXTS.has(path.extname(p).toLowerCase()) && !SECRET_NAME_RE.test(p);
}

/** Sunucudan gelen dosya listesini doğrular (başka bir kullanıcının yazdığı veri) */
function sanitizeFiles(raw) {
  const out = [];
  const seen = new Set();
  let total = 0;
  for (const f of Array.isArray(raw) ? raw.slice(0, LIMITS.files) : []) {
    if (!f || !isSharedPath(f.path) || !SHA1_RE.test(f.sha1) || seen.has(f.path.toLowerCase())) continue;
    if (!Number.isInteger(f.size) || f.size < 1 || f.size > LIMITS.fileBytes || total + f.size > LIMITS.totalBytes) continue;
    seen.add(f.path.toLowerCase());
    total += f.size;
    out.push({ path: f.path, sha1: f.sha1, size: f.size });
  }
  return out;
}

const sanitizeConfigRef = (c) =>
  c && SHA1_RE.test(c.sha1) && Number.isInteger(c.size) && c.size > 0 && c.size <= LIMITS.configBytes ? { sha1: c.sha1, size: c.size } : null;

async function configEntries(configDir) {
  const found = [];
  const walk = async (rel, depth) => {
    const entries = await fsp.readdir(path.join(configDir, rel), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const next = rel ? `${rel}/${e.name}` : e.name;
      // Sembolik bağlar izlenmez: config klasörünün dışındaki bir dosya gönderilmesin
      if (e.isDirectory() && depth < 6) await walk(next, depth + 1);
      else if (e.isFile() && isConfigPath(next)) found.push(next);
    }
  };
  await walk('', 0);
  return found.sort();
}

/** config klasörünü tek pakete çevirir; aynı içerik her zaman aynı özeti verir */
async function bundleConfig(gameDir) {
  const configDir = path.join(gameDir, 'config');
  const files = [];
  let total = 0;
  for (const rel of (await configEntries(configDir)).slice(0, LIMITS.configFiles)) {
    const data = await fsp.readFile(path.join(configDir, rel)).catch(() => null);
    if (!data || data.length > LIMITS.configFileBytes || total + data.length > LIMITS.configBytes) continue;
    total += data.length;
    files.push({ path: rel, data: data.toString('base64') });
  }
  if (!files.length) return null;
  const buffer = zlib.gzipSync(JSON.stringify({ v: 1, files }));
  return buffer.length <= LIMITS.configBytes ? { sha1: sha1(buffer), size: buffer.length, buffer } : null;
}

/**
 * Ev sahibinin gönderilecek dosyaları.
 * @param {string} gameDir profil klasörü
 * @param {Set<string>} managed Modrinth kaydındaki dosyalar ("mods/x.jar"); bunlar yüklenmez
 * @returns {Promise<{ files: object[], config: object|null, skipped: number }>} skipped: sınıra takılan dosya
 */
async function collect(gameDir, managed) {
  const files = [];
  let total = 0;
  let skipped = 0;
  for (const [folder, ext] of Object.entries(FOLDERS)) {
    const entries = await fsp.readdir(path.join(gameDir, folder), { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const rel = `${folder}/${e.name}`;
      if (!e.isFile() || !e.name.toLowerCase().endsWith(ext) || managed.has(rel)) continue;
      const source = path.join(gameDir, folder, e.name);
      const size = (await fsp.stat(source).catch(() => null))?.size ?? 0;
      if (!isSharedPath(rel) || !size || size > LIMITS.fileBytes || files.length >= LIMITS.files || total + size > LIMITS.totalBytes) {
        skipped++;
        continue;
      }
      total += size;
      files.push({ path: rel, sha1: sha1(await fsp.readFile(source)), size, source });
    }
  }
  return { files, config: await bundleConfig(gameDir), skipped };
}

/**
 * Eksik dosyaları yükler, artık kullanılmayanları siler.
 * @param {{ storage: object }} client Supabase istemcisi
 * @param {() => boolean} isCurrent dünya kapandıysa/değiştiyse false
 * @returns {Promise<{ files: object[], config: object|null, failed: number } | null>} null: iptal edildi
 */
async function upload(client, hostId, collected, { isCurrent = () => true, onProgress } = {}) {
  const bucket = client.storage.from(BUCKET);
  const listed = await bucket.list(hostId, { limit: 1000 });
  if (listed.error) throw listed.error;
  const remote = new Set((listed.data ?? []).map((o) => o.name));

  const wanted = [...collected.files, ...(collected.config ? [collected.config] : [])];
  const keep = new Set(wanted.map((f) => f.sha1));
  // Önce eskileri sil: kota dolu olsa bile yeni dosyalara yer açılsın
  const orphans = [...remote].filter((name) => !keep.has(name)).map((name) => `${hostId}/${name}`);
  if (orphans.length) await bucket.remove(orphans);

  const failed = new Set();
  const missing = [...new Map(wanted.filter((f) => !remote.has(f.sha1)).map((f) => [f.sha1, f])).values()];
  for (const [i, f] of missing.entries()) {
    if (!isCurrent()) return null;
    onProgress?.(i, missing.length);
    const body = f.buffer ?? (await fsp.readFile(f.source).catch(() => null));
    // Dosya yükleme sırasında değiştiyse özet tutmaz; gönderme
    if (!body || sha1(body) !== f.sha1) {
      failed.add(f.sha1);
      continue;
    }
    const { error } = await bucket.upload(`${hostId}/${f.sha1}`, body, { contentType: 'application/octet-stream', upsert: false });
    if (error && !/exists|duplicate/i.test(String(error.message))) failed.add(f.sha1);
  }
  if (!isCurrent()) return null;

  const files = collected.files.filter((f) => !failed.has(f.sha1)).map(({ path: p, sha1: hash, size }) => ({ path: p, sha1: hash, size }));
  const config = collected.config && !failed.has(collected.config.sha1) ? { sha1: collected.config.sha1, size: collected.config.size } : null;
  return { files, config, failed: collected.files.length - files.length };
}

async function readState(gameDir) {
  try {
    const data = JSON.parse(await fsp.readFile(path.join(gameDir, STATE_FILE), 'utf8'));
    return { files: sanitizeFiles(data.files), config: SHA1_RE.test(data.config) ? data.config : null };
  } catch {
    return { files: [], config: null };
  }
}

async function fetchBlob(bucket, hostId, ref) {
  const { data, error } = await bucket.download(`${hostId}/${ref.sha1}`);
  if (error || !data) throw error ?? new Error('empty download');
  const buffer = Buffer.from(await data.arrayBuffer());
  if (buffer.length !== ref.size || sha1(buffer) !== ref.sha1) throw new Error('hash mismatch');
  return buffer;
}

async function writeAtomic(dest, buffer) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.writeFile(`${dest}.part`, buffer);
  await fsp.rename(`${dest}.part`, dest);
}

async function applyConfig(gameDir, buffer) {
  const bundle = JSON.parse(zlib.gunzipSync(buffer, { maxOutputLength: LIMITS.configBytes * 2 }).toString('utf8'));
  const configDir = path.join(gameDir, 'config');
  for (const f of Array.isArray(bundle?.files) ? bundle.files.slice(0, LIMITS.configFiles) : []) {
    if (!f || !isConfigPath(f.path) || typeof f.data !== 'string') continue;
    const data = Buffer.from(f.data, 'base64');
    if (data.length <= LIMITS.configFileBytes) await writeAtomic(safeJoin(configDir, f.path), data);
  }
}

/**
 * Katılan tarafın arkadaş profilini eşitler. Yalnızca daha önce Haku'nun buradan indirdiği dosyalar
 * silinir; kullanıcının kendi eklediklerine dokunulmaz. Config yalnızca ev sahibininki değişince yazılır.
 * @returns {Promise<{ downloaded: number, removed: number, missing: string[] }>}
 */
async function download(client, hostId, pack, gameDir, { onProgress, managed = new Set(), signal } = {}) {
  const bucket = client.storage.from(BUCKET);
  const files = sanitizeFiles(pack?.files);
  const config = sanitizeConfigRef(pack?.config);
  const state = await readState(gameDir);
  const result = { downloaded: 0, removed: 0, missing: [] };

  const wanted = new Set(files.map((f) => f.path.toLowerCase()));
  for (const old of state.files) {
    // Aynı dosya artık Modrinth'ten kuruluyorsa (managed) ona dokunma
    if (wanted.has(old.path.toLowerCase()) || managed.has(old.path)) continue;
    await fsp.rm(safeJoin(gameDir, old.path), { force: true });
    result.removed++;
  }

  const have = [];
  for (const [i, f] of files.entries()) {
    if (signal?.aborted) break;
    onProgress?.(i, files.length);
    const dest = safeJoin(gameDir, f.path);
    const local = await fsp.readFile(dest).catch(() => null);
    if (local && sha1(local) === f.sha1) {
      have.push(f);
      continue;
    }
    try {
      await writeAtomic(dest, await fetchBlob(bucket, hostId, f));
      have.push(f);
      result.downloaded++;
    } catch {
      result.missing.push(path.basename(f.path));
    }
  }

  let applied = state.config;
  // İptal: henüz sıra gelmeyen eski dosyalar kayıtta kalsın ki sonra da yönetilebilsin
  if (signal?.aborted) {
    const done = new Set(have.map((f) => f.path.toLowerCase()));
    have.push(...state.files.filter((f) => wanted.has(f.path.toLowerCase()) && !done.has(f.path.toLowerCase())));
  } else if (config && config.sha1 !== state.config) {
    try {
      await applyConfig(gameDir, await fetchBlob(bucket, hostId, config));
      applied = config.sha1;
    } catch {
      result.missing.push('config');
    }
  }
  await writeAtomic(path.join(gameDir, STATE_FILE), Buffer.from(JSON.stringify({ files: have, config: applied })));
  return result;
}

module.exports = { collect, upload, download, sanitizeFiles, sanitizeConfigRef, isSharedPath, isConfigPath, LIMITS, BUCKET };
