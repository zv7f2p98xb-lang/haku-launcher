const { net } = require('electron');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');

const MANIFEST_URL = 'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json';
const CACHE_TTL_MS = 10 * 60 * 1000; // ağdan çekilen liste 10 dk taze sayılır
const FETCH_TIMEOUT_MS = 15000;

const OLD_TYPES = new Set(['old_alpha', 'old_beta']);

/** @type {{ manifest: any, fetchedAt: number } | null} */
let memoryCache = null;

class GameError extends Error {
  /** @param {string} code renderer'da çeviri anahtarı olarak kullanılır */
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}

// Sürüm kimlikleri dosya yoluna girdiği için sıkı doğrulanır ("../" gibi kaçışlar engellenir).
// Eski sürümlerde boşluk ve tire olabiliyor: "rd-132211", "3D Shareware v1.34"
function isValidVersionId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\- ]{0,63}$/.test(id) && !id.includes('..');
}

/** Yalnızca Mojang sunucularından HTTPS ile JSON indirilir. */
function assertMojangUrl(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !(u.hostname === 'mojang.com' || u.hostname.endsWith('.mojang.com'))) {
    throw new GameError('badUrl', `Unexpected URL: ${url}`);
  }
}

async function fetchText(url) {
  assertMojangUrl(url);
  const res = await net.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), cache: 'no-store' });
  if (!res.ok) throw new GameError('network', `HTTP ${res.status} — ${url}`);
  return res.text();
}

const sha1 = (text) => crypto.createHash('sha1').update(text).digest('hex');

async function writeFileAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

const manifestCacheFile = (root) => path.join(root, 'cache', 'haku', 'version_manifest_v2.json');

/**
 * Resmi sürüm listesini döndürür.
 * Sıra: taze bellek önbelleği → ağ → disk önbelleği (internet yoksa) → null.
 * @returns {Promise<{ manifest: any | null, source: 'network' | 'cache' | null }>}
 */
async function getManifest(root, { refresh = false } = {}) {
  if (!refresh && memoryCache && Date.now() - memoryCache.fetchedAt < CACHE_TTL_MS) {
    return { manifest: memoryCache.manifest, source: 'network' };
  }

  try {
    const manifest = JSON.parse(await fetchText(MANIFEST_URL));
    if (!Array.isArray(manifest?.versions)) throw new GameError('badManifest');
    memoryCache = { manifest, fetchedAt: Date.now() };
    await writeFileAtomic(manifestCacheFile(root), JSON.stringify(memoryCache)).catch(() => {});
    return { manifest, source: 'network' };
  } catch (err) {
    console.warn('[versions] Sürüm listesi ağdan alınamadı:', err.message);
    const cached = await readJson(manifestCacheFile(root));
    if (Array.isArray(cached?.manifest?.versions)) {
      return { manifest: cached.manifest, source: 'cache' };
    }
    return { manifest: null, source: null };
  }
}

const versionDir = (root, id) => path.join(root, 'versions', id);
const versionJsonPath = (root, id) => path.join(versionDir(root, id), `${id}.json`);
const versionJarPath = (root, id) => path.join(versionDir(root, id), `${id}.jar`);

/**
 * Sürüm diskte tam olarak inmiş mi?
 * Jar'ın varlığı yetmez: yarıda kesilmiş indirmeler de dosya bırakır. Boyut,
 * sürüm JSON'undaki beklenen boyutla karşılaştırılır.
 */
async function inspectInstalled(root, id) {
  try {
    const stat = await fsp.stat(versionJarPath(root, id));
    if (!stat.isFile() || stat.size === 0) return null;
    const json = await readJson(versionJsonPath(root, id));
    const expected = json?.downloads?.client?.size;
    if (typeof expected === 'number' && expected !== stat.size) return null;
    return { id, type: json?.type ?? 'release', releaseTime: json?.releaseTime ?? null };
  } catch {
    return null;
  }
}

/** versions/ klasöründeki tam kurulu sürümler: Map<id, { id, type, releaseTime }> */
async function scanInstalled(root) {
  const dirs = await fsp.readdir(path.join(root, 'versions'), { withFileTypes: true }).catch(() => []);
  const found = await Promise.all(
    dirs.filter((d) => d.isDirectory() && isValidVersionId(d.name)).map((d) => inspectInstalled(root, d.name)),
  );
  return new Map(found.filter(Boolean).map((v) => [v.id, v]));
}

/**
 * Arayüz için sürüm listesi.
 * @param {{ showSnapshots: boolean, showOldVersions: boolean }} filters
 */
async function listVersions(root, filters, { refresh = false } = {}) {
  const [installed, { manifest, source }] = await Promise.all([
    scanInstalled(root),
    getManifest(root, { refresh }),
  ]);

  let entries;
  if (manifest) {
    entries = manifest.versions.map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime }));
    // Manifestte olmayan ama diskte kurulu sürümler (ör. elle kopyalanmış) de listelensin
    const known = new Set(entries.map((e) => e.id));
    for (const v of installed.values()) if (!known.has(v.id)) entries.push(v);
  } else {
    entries = [...installed.values()];
  }

  const visible = entries
    .filter((v) => {
      if (v.type === 'snapshot') return filters.showSnapshots;
      if (OLD_TYPES.has(v.type)) return filters.showOldVersions;
      return true;
    })
    .sort((a, b) => String(b.releaseTime ?? '').localeCompare(String(a.releaseTime ?? '')))
    .map((v) => ({ ...v, installed: installed.has(v.id) }));

  return {
    versions: visible,
    latest: manifest?.latest ?? null,
    // 'network' | 'cache' (internet yok, eski liste) | 'local' (yalnızca kurulu sürümler)
    source: source ?? 'local',
  };
}

/**
 * Sürümün JSON'unu diske indirir (yoksa) ve döndürür.
 * MCLC bu dosyayı bulunca kendi (hatalı durumda süreci çökertebilen) manifest
 * isteğini atlar; ayrıca gereken Java sürümünü başlatmadan önce bilmemizi sağlar.
 */
async function ensureVersionJson(root, id, { refresh = false } = {}) {
  const file = versionJsonPath(root, id);
  const existing = await readJson(file);
  if (existing && !refresh) return existing;

  const { manifest, source } = await getManifest(root, { refresh });
  const entry = manifest?.versions.find((v) => v.id === id);

  if (source !== 'network') {
    if (existing) return existing; // internet yok ama dosya elimizde
    throw new GameError('offline');
  }
  if (!entry) {
    if (existing) return existing; // manifestte olmayan, elle kurulmuş sürüm
    throw new GameError('unknownVersion', `Version not found: ${id}`);
  }

  const text = await fetchText(entry.url);
  if (entry.sha1 && sha1(text) !== entry.sha1) throw new GameError('corruptDownload', `Could not verify ${id}.json`);
  const json = JSON.parse(text);
  await writeFileAtomic(file, JSON.stringify(json, null, 2));
  return json;
}

/**
 * Sürüm için gereken en düşük Java ana sürümü.
 * Normal sürümlerde (1.x.y) belirlenen kurallar, diğerlerinde (snapshot, alpha/beta)
 * sürüm JSON'undaki javaVersion, o da yoksa çıkış tarihi kullanılır.
 */
function requiredJavaMajor(id, versionJson) {
  const m = /^1\.(\d+)(?:\.(\d+))?$/.exec(id);
  if (m) {
    const minor = Number(m[1]);
    const patch = Number(m[2] ?? 0);
    if (minor > 20 || (minor === 20 && patch >= 5)) return 21;
    if (minor >= 17) return 17;
    return 8;
  }
  const fromJson = versionJson?.javaVersion?.majorVersion;
  if (Number.isInteger(fromJson)) return Math.max(8, fromJson);

  const released = String(versionJson?.releaseTime ?? '');
  if (released >= '2024-04-23') return 21; // 1.20.5
  if (released >= '2021-06-08') return 17; // 1.17
  return 8;
}

module.exports = {
  GameError,
  isValidVersionId,
  listVersions,
  ensureVersionJson,
  requiredJavaMajor,
  inspectInstalled,
  versionDir,
  versionJarPath,
  versionJsonPath,
  readJson,
};
