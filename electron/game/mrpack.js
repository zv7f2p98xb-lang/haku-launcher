const AdmZip = require('adm-zip');
const fsp = require('node:fs/promises');
const path = require('node:path');

const { GameError, isValidVersionId } = require('./versions');
const { downloadFile, mapLimit, safeJoin, assertAllowedUrl } = require('./http');
const { isLoaderVersion } = require('./profiles');

const MAX_PACK_BYTES = 2 * 1024 ** 3; // .mrpack dosyasının kendisi
const MAX_EXTRACT_BYTES = 4 * 1024 ** 3; // overrides klasörünün açılmış toplam boyutu
const MAX_ENTRIES = 50000;
const MAX_FILES = 2000;

// .mrpack biçiminin izin verdiği indirme sunucuları (Modrinth belgesi)
const PACK_HOSTS = new Set(['cdn.modrinth.com', 'github.com', 'raw.githubusercontent.com', 'gitlab.com']);

/** modrinth.index.json içindeki bağımlılık → profil loader'ı */
const LOADER_KEYS = [
  ['fabric-loader', 'fabric'],
  ['quilt-loader', 'quilt'],
  ['neoforge', 'neoforge'],
  ['forge', 'forge'],
];

function openPack(filePath) {
  try {
    return new AdmZip(filePath);
  } catch {
    throw new GameError('invalidPack', 'The file is not a valid zip archive');
  }
}

/**
 * Paketi açmadan önce okur ve doğrular.
 * @returns {Promise<{ zip: AdmZip, index: object, info: { name: string, version: string|null, summary: string|null,
 *   mcVersion: string, loader: string, loaderVersion: string|null, fileCount: number } }>}
 */
async function readPack(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !/\.(mrpack|zip)$/i.test(filePath)) {
    throw new GameError('invalidPack', 'Choose a .mrpack or .zip file');
  }
  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    throw new GameError('invalidPack', 'File not found');
  }
  if (!stat.isFile() || stat.size > MAX_PACK_BYTES) throw new GameError('invalidPack', 'File is missing or too large');

  const zip = openPack(filePath);
  const entries = zip.getEntries();
  if (entries.length > MAX_ENTRIES) throw new GameError('invalidPack', 'Too many files in the archive');

  const indexEntry = zip.getEntry('modrinth.index.json');
  if (!indexEntry) {
    // CurseForge paketleri dosyaları CurseForge API'sinden (anahtar gerektirir) indirir
    if (zip.getEntry('manifest.json')) throw new GameError('curseforgeUnsupported');
    throw new GameError('invalidPack', 'modrinth.index.json not found');
  }
  let index;
  try {
    index = JSON.parse(indexEntry.getData().toString('utf8'));
  } catch {
    throw new GameError('invalidPack', 'modrinth.index.json is not valid JSON');
  }
  if (index?.formatVersion !== 1 || index.game !== 'minecraft') {
    throw new GameError('invalidPack', 'Unsupported modpack format');
  }

  const deps = index.dependencies ?? {};
  const mcVersion = deps.minecraft;
  if (!isValidVersionId(mcVersion)) throw new GameError('invalidPack', 'Pack does not name a Minecraft version');

  let loader = 'vanilla';
  let loaderVersion = null;
  for (const [key, name] of LOADER_KEYS) {
    if (deps[key]) {
      if (!isLoaderVersion(deps[key])) throw new GameError('invalidPack', `Invalid ${key} version`);
      loader = name;
      loaderVersion = deps[key];
      break;
    }
  }
  // Forge paketleri yalnızca Forge numarasını yazar; kurulum adı "<mc>-<forge>" biçimindedir
  if (loader === 'forge' && !loaderVersion.startsWith(`${mcVersion}-`)) loaderVersion = `${mcVersion}-${loaderVersion}`;

  const files = Array.isArray(index.files) ? index.files : [];
  if (files.length > MAX_FILES) throw new GameError('invalidPack', 'Too many files in the pack');

  return {
    zip,
    index,
    info: {
      name: typeof index.name === 'string' ? index.name.slice(0, 48) : path.basename(filePath).replace(/\.\w+$/, ''),
      version: typeof index.versionId === 'string' ? index.versionId.slice(0, 64) : null,
      summary: typeof index.summary === 'string' ? index.summary.slice(0, 300) : null,
      mcVersion,
      loader,
      loaderVersion,
      fileCount: files.filter((f) => f?.env?.client !== 'unsupported').length,
    },
  };
}

/**
 * Paketteki dosyaları indirir ve overrides klasörlerini açar.
 * @param {string} gameDir profilin oyun klasörü
 * @param {(p: { stage: 'files'|'overrides', current: number, total: number }) => void} [onProgress]
 * @returns {Promise<{ downloaded: { relPath: string, sha1: string }[] }>}
 */
async function installPackFiles(zip, index, gameDir, { onProgress } = {}) {
  const wanted = (index.files ?? []).filter((f) => f?.env?.client !== 'unsupported');

  // Önce hepsini doğrula: tek bir kötü giriş varsa hiçbir şey indirilmesin
  const jobs = wanted.map((f) => {
    const dest = safeJoin(gameDir, f.path);
    const sha1 = f.hashes?.sha1;
    const sha512 = f.hashes?.sha512;
    if (!/^[0-9a-f]{40}$/i.test(sha1 ?? '') || !/^[0-9a-f]{128}$/i.test(sha512 ?? '')) {
      throw new GameError('invalidPack', `Missing hashes for ${f.path}`);
    }
    const urls = (Array.isArray(f.downloads) ? f.downloads : []).filter((u) => {
      try {
        assertAllowedUrl(u, PACK_HOSTS);
        return true;
      } catch {
        return false;
      }
    });
    if (!urls.length) throw new GameError('badUrl', `No allowed download source for ${f.path}`);
    return { relPath: f.path.replace(/\\/g, '/'), dest, sha1, sha512, size: Number.isFinite(f.fileSize) ? f.fileSize : undefined, urls };
  });

  let done = 0;
  onProgress?.({ stage: 'files', current: 0, total: jobs.length });
  await mapLimit(jobs, 6, async (job) => {
    let lastError;
    for (const url of job.urls) {
      try {
        await downloadFile(url, job.dest, { sha1: job.sha1, sha512: job.sha512, size: job.size, hosts: PACK_HOSTS });
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (lastError) throw lastError;
    onProgress?.({ stage: 'files', current: ++done, total: jobs.length });
  });

  // overrides/ önce, client-overrides/ sonra (istemciye özel dosyalar üstüne yazar)
  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  const overrides = [];
  for (const prefix of ['overrides/', 'client-overrides/']) {
    for (const e of entries) if (e.entryName.startsWith(prefix)) overrides.push({ e, rel: e.entryName.slice(prefix.length) });
  }
  let extracted = 0;
  onProgress?.({ stage: 'overrides', current: 0, total: overrides.length });
  for (const [i, { e, rel }] of overrides.entries()) {
    if (!rel) continue;
    const target = safeJoin(gameDir, rel);
    extracted += e.header.size;
    if (extracted > MAX_EXTRACT_BYTES) throw new GameError('invalidPack', 'Pack overrides are too large');
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, e.getData());
    if (i % 25 === 0) onProgress?.({ stage: 'overrides', current: i + 1, total: overrides.length });
  }

  return { downloaded: jobs.map((j) => ({ relPath: j.relPath, sha1: j.sha1.toLowerCase() })) };
}

module.exports = { readPack, installPackFiles };
