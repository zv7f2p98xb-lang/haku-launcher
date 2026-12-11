// Haku'nun kendi indirdiği taşınabilir Java'lar (Eclipse Temurin JRE, Adoptium API).
// Konum: <oyun klasörü>/runtimes/temurin-<ana sürüm>/  — sistemde hiçbir şey kurulmaz, kayıt defterine dokunulmaz.
const AdmZip = require('adm-zip');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { gameRoot } = require('./game-settings');
const { GameError } = require('./versions');
const { fetchJson, downloadFile, safeJoin } = require('./http');

const API = 'https://api.adoptium.net/v3';
// API yanıtı + indirme bağlantısı (GitHub sürüm dosyası; yönlendirme GitHub'ın kendi depolama sunucusuna)
const HOSTS = new Set(['api.adoptium.net', 'github.com']);
const LTS = [8, 11, 17, 21, 25];
const MARKER = 'haku-runtime.json';
const MAX_BYTES = 400 * 1024 ** 2;
const JAVAW = process.platform === 'win32' ? 'javaw.exe' : 'java';

const runtimesDir = () => path.join(gameRoot(), 'runtimes');
const runtimeDir = (major) => path.join(runtimesDir(), `temurin-${major}`);

/** Gereken en düşük sürümü karşılayan LTS (ör. 16 → 17); bilinen LTS'lerin üstündeyse kendisi */
function runtimeMajorFor(required) {
  const n = Number.isInteger(required) ? required : 21;
  return LTS.find((v) => v >= n) ?? n;
}

function platform() {
  if (process.platform !== 'win32') throw new GameError('javaUnsupportedPlatform', 'Automatic Java download is only available on Windows.');
  return { os: 'windows', arch: process.arch === 'arm64' ? 'aarch64' : process.arch === 'ia32' ? 'x32' : 'x64' };
}

/** Kurulu yönetilen Java'ların bin klasörleri (java.js aday listesine eklenir) */
async function managedBinDirs() {
  const entries = await fsp.readdir(runtimesDir(), { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory() && /^temurin-\d+$/.test(e.name)).map((e) => path.join(runtimesDir(), e.name, 'bin'));
}

/** Kurulu yönetilen Java'lar: [{ major, version, dir }] */
async function listManagedRuntimes() {
  const out = [];
  for (const bin of await managedBinDirs()) {
    const dir = path.dirname(bin);
    try {
      const marker = JSON.parse(await fsp.readFile(path.join(dir, MARKER), 'utf8'));
      await fsp.access(path.join(bin, JAVAW));
      out.push({ major: marker.major, version: marker.version, dir });
    } catch {
      // yarım kalmış kurulum: listelenmez (bir sonraki kurulum üzerine yazar)
    }
  }
  return out.sort((a, b) => a.major - b.major);
}

/** Adoptium'dan bu sürüm için en son JRE paketi */
async function latestPackage(major) {
  const { os, arch } = platform();
  const url = `${API}/assets/latest/${major}/hotspot?architecture=${arch}&image_type=jre&os=${os}&vendor=eclipse`;
  let assets;
  try {
    assets = await fetchJson(url, { hosts: HOSTS });
  } catch (err) {
    if (err instanceof GameError && err.code === 'notFound') throw new GameError('javaUnavailable', `No Temurin ${major} JRE for ${os}/${arch}.`);
    throw err;
  }
  const asset = (Array.isArray(assets) ? assets : []).find((a) => /\.zip$/i.test(a?.binary?.package?.name ?? ''));
  const pkg = asset?.binary?.package;
  if (!pkg || !/^[0-9a-f]{64}$/i.test(pkg.checksum ?? '') || !Number.isInteger(pkg.size) || pkg.size <= 0 || pkg.size > MAX_BYTES) {
    throw new GameError('javaUnavailable', `No Temurin ${major} JRE for ${os}/${arch}.`);
  }
  const link = new URL(pkg.link);
  if (link.protocol !== 'https:' || link.hostname !== 'github.com' || !link.pathname.startsWith('/adoptium/')) {
    throw new GameError('badUrl', `Unexpected Java download link: ${pkg.link}`);
  }
  return { url: pkg.link, name: pkg.name, sha256: pkg.checksum.toLowerCase(), size: pkg.size, version: asset.version?.semver ?? asset.version?.openjdk_version ?? String(major) };
}

/** Zip'i hedef klasöre açar; dışarı çıkan (../) ya da mutlak yollu girdiler reddedilir */
async function extractZip(file, dest) {
  const zip = new AdmZip(file);
  const entries = zip.getEntries();
  for (const entry of entries) safeJoin(dest, entry.entryName); // fırlatırsa kurulum iptal
  await new Promise((resolve, reject) => {
    zip.extractAllToAsync(dest, true, false, (err) => (err ? reject(new GameError('javaExtractFailed', String(err.message ?? err))) : resolve()));
  });
}

const installs = new Map();

/**
 * Temurin JRE'yi indirir, sha256 + boyutla doğrular, runtimes/temurin-<major>'a açar.
 * @returns {Promise<{ major, version, dir, javaPath }>}
 */
function installRuntime(major, { onProgress } = {}) {
  if (!Number.isInteger(major) || major < 8 || major > 99) return Promise.reject(new GameError('invalidInput'));
  if (installs.has(major)) return installs.get(major);
  const job = (async () => {
    const pkg = await latestPackage(major);
    await fsp.mkdir(runtimesDir(), { recursive: true });
    const tag = crypto.randomBytes(4).toString('hex');
    const zipFile = path.join(runtimesDir(), `.download-${major}-${tag}.zip`);
    const staging = path.join(runtimesDir(), `.staging-${major}-${tag}`);
    const target = runtimeDir(major);
    const old = `${target}.old-${tag}`;
    try {
      await downloadFile(pkg.url, zipFile, { sha256: pkg.sha256, size: pkg.size, hosts: HOSTS, maxBytes: MAX_BYTES, onProgress });
      await extractZip(zipFile, staging);
      // Paket tek bir üst klasör içerir (jdk-21.0.x+y-jre); bin klasörünü bul
      const tops = (await fsp.readdir(staging, { withFileTypes: true })).filter((e) => e.isDirectory());
      const root = tops.length === 1 ? path.join(staging, tops[0].name) : staging;
      await fsp.access(path.join(root, 'bin', JAVAW)).catch(() => {
        throw new GameError('javaExtractFailed', 'Downloaded Java has no bin/javaw.');
      });
      await fsp.writeFile(path.join(root, MARKER), JSON.stringify({ major, version: pkg.version, source: pkg.name, installedAt: new Date().toISOString() }, null, 2));
      // Eskisini kenara al, yenisini koy, eskisini sil (açık bir oyun eski Java'yı kullanıyorsa silme başarısız olabilir)
      await fsp.rename(target, old).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      });
      await fsp.rename(root, target);
      await fsp.rm(old, { recursive: true, force: true }).catch(() => {});
      return { major, version: pkg.version, dir: target, javaPath: path.join(target, 'bin', JAVAW) };
    } finally {
      await fsp.rm(zipFile, { force: true }).catch(() => {});
      await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
    }
  })();
  installs.set(major, job);
  job.finally(() => installs.delete(major)).catch(() => {});
  return job;
}

/** Yönetilen bir Java'yı siler */
async function removeRuntime(major) {
  if (!Number.isInteger(major)) throw new GameError('invalidInput');
  await fsp.rm(runtimeDir(major), { recursive: true, force: true });
  return { ok: true };
}

module.exports = { runtimesDir, runtimeMajorFor, managedBinDirs, listManagedRuntimes, installRuntime, removeRuntime };
