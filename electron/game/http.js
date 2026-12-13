const { app, net } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const { GameError } = require('./versions');

const TIMEOUT_MS = 20000;

// Mod yükleyici ve Modrinth isteklerinin gidebileceği sunucular. Liste dışı bir adres (ör. bir
// modpaketinin içine yazılmış rastgele bir URL) reddedilir.
const ALLOWED_HOSTS = new Set([
  'meta.fabricmc.net',
  'maven.fabricmc.net',
  'meta.quiltmc.org',
  'maven.quiltmc.org',
  'maven.minecraftforge.net',
  'files.minecraftforge.net',
  'maven.neoforged.net',
  'api.modrinth.com',
  'cdn.modrinth.com',
  // .mrpack biçiminin izin verdiği diğer indirme sunucuları
  'github.com',
  'raw.githubusercontent.com',
  'gitlab.com',
]);

function assertAllowedUrl(url, hosts = ALLOWED_HOSTS) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new GameError('badUrl', `Invalid URL: ${url}`);
  }
  if (u.protocol !== 'https:' || !hosts.has(u.hostname)) {
    throw new GameError('badUrl', `Blocked URL: ${url}`);
  }
  return u;
}

// Modrinth, istemcinin kendini tanıtmasını istiyor; kişisel bilgi içermeyen genel bir ad kullanılır.
const userAgent = () => `Haku-Launcher/${app.getVersion()}`;

async function request(url, { hosts, timeout = TIMEOUT_MS, method = 'GET', body, headers } = {}) {
  assertAllowedUrl(url, hosts);
  let res;
  try {
    res = await net.fetch(url, {
      method,
      body,
      headers: { 'User-Agent': userAgent(), ...headers },
      signal: AbortSignal.timeout(timeout),
      cache: 'no-store',
    });
  } catch (err) {
    throw new GameError('offline', `${err.message} — ${url}`);
  }
  if (res.status === 404) throw new GameError('notFound', `HTTP 404 — ${url}`);
  if (res.status === 429) throw new GameError('rateLimited', `HTTP 429 — ${url}`);
  if (!res.ok) throw new GameError('network', `HTTP ${res.status} — ${url}`);
  return res;
}

async function fetchJson(url, opts) {
  const res = await request(url, opts);
  try {
    return await res.json();
  } catch {
    throw new GameError('badResponse', `Invalid JSON — ${url}`);
  }
}

async function fetchText(url, opts) {
  return (await request(url, opts)).text();
}

function hashFile(file, algorithm) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algorithm);
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** Var olan dosya beklenen özetle eşleşiyor mu? (özet verilmemişse yalnızca varlığına bakılır) */
async function fileMatches(file, { sha1, sha512, size } = {}) {
  try {
    const stat = await fsp.stat(file);
    if (!stat.isFile()) return false;
    if (typeof size === 'number' && stat.size !== size) return false;
    if (sha512) return (await hashFile(file, 'sha512')) === sha512.toLowerCase();
    if (sha1) return (await hashFile(file, 'sha1')) === sha1.toLowerCase();
    return true;
  } catch {
    return false;
  }
}

/**
 * Dosyayı geçici bir ada indirir, özetini doğrular, sonra yerine taşır.
 * Aynı içerik zaten diskteyse indirmeyi atlar.
 * @returns {Promise<{ skipped: boolean }>}
 */
async function downloadFile(url, dest, { sha1, sha256, sha512, size, hosts, onProgress, maxBytes = 1024 ** 3, signal } = {}) {
  signal?.throwIfAborted();
  if ((sha1 || sha512) && (await fileMatches(dest, { sha1, sha512, size }))) return { skipped: true };

  const res = await request(url, { hosts, timeout: 60000 });
  const total = Number(res.headers.get('content-length')) || size || 0;
  if (total > maxBytes) throw new GameError('tooLarge', `File too large: ${url}`);

  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.part`;
  const h1 = crypto.createHash('sha1');
  const h512 = crypto.createHash('sha512');
  const h256 = crypto.createHash('sha256');
  let received = 0;

  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => {
    received += chunk.length;
    if (received > maxBytes) body.destroy(new GameError('tooLarge', `File too large: ${url}`));
    h1.update(chunk);
    h512.update(chunk);
    h256.update(chunk);
    onProgress?.(received, total);
  });

  try {
    await pipeline(body, fs.createWriteStream(tmp), { signal });
    if (sha1 && h1.digest('hex') !== sha1.toLowerCase()) throw new GameError('corruptDownload', `Hash mismatch: ${url}`);
    if (sha512 && h512.digest('hex') !== sha512.toLowerCase()) throw new GameError('corruptDownload', `Hash mismatch: ${url}`);
    if (sha256 && h256.digest('hex') !== sha256.toLowerCase()) throw new GameError('corruptDownload', `Hash mismatch: ${url}`);
    if (sha256 && typeof size === 'number' && received !== size) throw new GameError('corruptDownload', `Size mismatch: ${url}`);
    await fsp.rename(tmp, dest);
  } catch (err) {
    await fsp.rm(tmp, { force: true });
    throw err;
  }
  return { skipped: false };
}

/** En fazla `limit` iş aynı anda çalışır; sıra korunur. */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Kullanıcıdan / dosyadan gelen göreli yolu `base` içinde çözer.
 * Mutlak yollar ve klasörden çıkan ("../") yollar reddedilir (zip-slip koruması).
 */
function safeJoin(base, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\0')) {
    throw new GameError('unsafePath', `Unsafe path: ${relative}`);
  }
  const normalized = relative.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new GameError('unsafePath', `Unsafe path: ${relative}`);
  }
  const target = path.resolve(base, normalized);
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new GameError('unsafePath', `Unsafe path: ${relative}`);
  return target;
}

module.exports = { ALLOWED_HOSTS, assertAllowedUrl, fetchJson, fetchText, downloadFile, fileMatches, hashFile, mapLimit, safeJoin };
