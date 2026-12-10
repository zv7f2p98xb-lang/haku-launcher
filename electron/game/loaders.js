const AdmZip = require('adm-zip');
const fsp = require('node:fs/promises');
const path = require('node:path');

const { GameError, isValidVersionId, versionJsonPath, readJson } = require('./versions');
const { fetchJson, fetchText, downloadFile, safeJoin } = require('./http');
const { isLoaderVersion } = require('./profiles');

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // url → { data, at }

async function cachedJson(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  const data = await fetchJson(url);
  cache.set(url, { data, at: Date.now() });
  return data;
}

async function cachedText(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  const data = await fetchText(url, { timeout: 30000 });
  cache.set(url, { data, at: Date.now() });
  return data;
}

const enc = encodeURIComponent;

// ---------------------------------------------------------------------------
// Fabric / Quilt: resmi meta API'leri hazır bir sürüm JSON'u ("profile json") veriyor
// ---------------------------------------------------------------------------

const META = {
  fabric: 'https://meta.fabricmc.net/v2',
  quilt: 'https://meta.quiltmc.org/v3',
};

async function metaLoaderVersions(loader, mc) {
  const list = await cachedJson(`${META[loader]}/versions/loader/${enc(mc)}`);
  if (!Array.isArray(list)) throw new GameError('badResponse');
  return list
    .map((e) => e?.loader)
    .filter((raw) => isLoaderVersion(raw?.version))
    .map((raw) => {
      // Quilt "stable" alanı vermiyor; beta/rc ön sürüm sayılır
      const stable = loader === 'fabric' ? raw.stable !== false : !/beta|rc|pre/i.test(raw.version);
      return { version: raw.version, stable, recommended: false };
    });
}

async function installMetaLoader(root, loader, mc, loaderVersion) {
  const json = await fetchJson(`${META[loader]}/versions/loader/${enc(mc)}/${enc(loaderVersion)}/profile/json`);
  if (!json || !isValidVersionId(json.id) || json.inheritsFrom !== mc || !Array.isArray(json.libraries)) {
    throw new GameError('badResponse', `Unexpected ${loader} profile for ${mc}`);
  }
  const file = versionJsonPath(root, json.id);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(json, null, 2));
  return { versionId: json.id };
}

// ---------------------------------------------------------------------------
// Forge / NeoForge: resmi kurulum jar'ı indirilir, MCLC onu ForgeWrapper ile çalıştırır
// ---------------------------------------------------------------------------

const FORGE_MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases/net/neoforged/neoforge';

async function forgeVersions(mc) {
  const [xml, promos] = await Promise.all([
    cachedText(`${FORGE_MAVEN}/maven-metadata.xml`),
    cachedJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json').catch(() => null),
  ]);
  const recommended = promos?.promos?.[`${mc}-recommended`];
  const latest = promos?.promos?.[`${mc}-latest`];
  const prefix = `${mc}-`;
  return [...xml.matchAll(/<version>([^<]+)<\/version>/g)]
    .map((m) => m[1])
    .filter((full) => full.startsWith(prefix) && isLoaderVersion(full))
    .map((full) => {
      const short = full.slice(prefix.length).replace(new RegExp(`-${mc.replace(/\./g, '\\.')}$`), '');
      return { version: full, stable: true, recommended: short === recommended, latest: short === latest };
    });
}

/** NeoForge sürümleri Minecraft sürümünü kodlar: 1.21.4 → 21.4.x, 26.3 → 26.3.0.x */
function neoforgePrefix(mc) {
  const parts = mc.split('.');
  if (!parts.every((p) => /^\d+$/.test(p))) return null;
  if (parts[0] === '1') return parts.length >= 2 ? `${parts[1]}.${parts[2] ?? 0}.` : null;
  return `${parts[0]}.${parts[1] ?? 0}.${parts[2] ?? 0}.`;
}

async function neoforgeVersions(mc) {
  const prefix = neoforgePrefix(mc);
  if (!prefix) return [];
  const data = await cachedJson('https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge');
  if (!Array.isArray(data?.versions)) throw new GameError('badResponse');
  return data.versions
    .filter((v) => v.startsWith(prefix) && isLoaderVersion(v))
    .reverse()
    .map((version) => ({ version, stable: !/beta|alpha|rc/i.test(version), recommended: false }));
}

function installerInfo(loader, version) {
  if (loader === 'forge') {
    return { url: `${FORGE_MAVEN}/${enc(version)}/forge-${enc(version)}-installer.jar`, name: `forge-${version}-installer.jar` };
  }
  return { url: `${NEOFORGE_MAVEN}/${enc(version)}/neoforge-${enc(version)}-installer.jar`, name: `neoforge-${version}-installer.jar` };
}

const installerPath = (root, loader, version) =>
  path.join(root, 'cache', 'haku', 'installers', installerInfo(loader, version).name);

/**
 * Kurulum jar'ını indirir ve doğrular. Jar'ın içindeki "maven/" kütüphaneleri libraries/ altına
 * açılır (ForgeWrapper bunları internetten bulamayınca jar'ın içinden arıyor; önceden açmak daha güvenli).
 */
async function installForgeLike(root, loader, mc, version, { onProgress } = {}) {
  const { url } = installerInfo(loader, version);
  const dest = installerPath(root, loader, version);
  const sha1 = (await fetchText(`${url}.sha1`).catch(() => '')).trim().slice(0, 40);
  await downloadFile(url, dest, { sha1: /^[0-9a-f]{40}$/i.test(sha1) ? sha1 : undefined, onProgress, maxBytes: 200 * 1024 ** 2 });

  let zip;
  try {
    zip = new AdmZip(dest);
  } catch {
    await fsp.rm(dest, { force: true });
    throw new GameError('corruptDownload', 'Installer is not a valid jar');
  }
  const versionEntry = zip.getEntry('version.json');
  // Çok eski Forge kurulumlarında version.json yok; MCLC bunları çalıştıramıyor.
  if (!versionEntry) throw new GameError('loaderUnsupported', `${loader} ${version} uses an installer format that is not supported`);
  let versionJson;
  try {
    versionJson = JSON.parse(versionEntry.getData().toString('utf8'));
  } catch {
    throw new GameError('corruptDownload', 'Installer version.json is invalid');
  }
  if (versionJson.inheritsFrom && versionJson.inheritsFrom !== mc) {
    throw new GameError('loaderMismatch', `${loader} ${version} is for Minecraft ${versionJson.inheritsFrom}`);
  }

  const libraries = path.join(root, 'libraries');
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory || !entry.entryName.startsWith('maven/')) continue;
    const target = safeJoin(libraries, entry.entryName.slice('maven/'.length));
    try {
      await fsp.access(target);
    } catch {
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, entry.getData());
    }
  }
  return { versionId: isValidVersionId(versionJson.id) ? versionJson.id : null, installerPath: dest, forgeJsonId: versionJson.id ?? null };
}

// ---------------------------------------------------------------------------
// Dışa açık arayüz
// ---------------------------------------------------------------------------

/** "0.20.0-beta.9", "1.21.4-54.1.22", "26.4.0.0-beta" gibi sürümleri karşılaştırır (büyük olan önce). */
function compareDesc(a, b) {
  const split = (v) => {
    const [base, ...pre] = v.split(/-(?=[A-Za-z])/);
    return { nums: (base.match(/\d+/g) ?? []).map(Number), pre: pre.join('-'), preNums: (pre.join('-').match(/\d+/g) ?? []).map(Number) };
  };
  const x = split(a.version);
  const y = split(b.version);
  const cmp = (p, q) => {
    for (let i = 0; i < Math.max(p.length, q.length); i++) {
      const d = (q[i] ?? -1) - (p[i] ?? -1);
      if (d) return d;
    }
    return 0;
  };
  return cmp(x.nums, y.nums) || (x.pre ? 1 : 0) - (y.pre ? 1 : 0) || cmp(x.preNums, y.preNums);
}

/**
 * Seçilen Minecraft sürümü için loader sürümleri (en yenisi önce).
 * @returns {Promise<{ versions: { version: string, stable: boolean, recommended: boolean }[] }>}
 */
async function listLoaderVersions(loader, mc) {
  if (!isValidVersionId(mc)) throw new GameError('invalidVersion');
  let versions;
  switch (loader) {
    case 'fabric':
    case 'quilt':
      versions = await metaLoaderVersions(loader, mc);
      break;
    case 'forge':
      versions = await forgeVersions(mc);
      break;
    case 'neoforge':
      versions = await neoforgeVersions(mc);
      break;
    default:
      throw new GameError('invalidLoader');
  }
  return { versions: versions.sort(compareDesc) };
}

/** Önerilen sürüm: Forge'un "recommended"ı, yoksa ilk kararlı, o da yoksa ilk sürüm. */
function pickDefault(versions) {
  return versions.find((v) => v.recommended) ?? versions.find((v) => v.stable) ?? versions[0] ?? null;
}

/**
 * Loader'ı kurar (zaten kuruluysa hızlıca döner).
 * @returns {Promise<{ versionId: string | null, installerPath?: string, forgeJsonId?: string | null }>}
 */
async function installLoader(root, loader, mc, loaderVersion, opts) {
  if (!isValidVersionId(mc)) throw new GameError('invalidVersion');
  if (!isLoaderVersion(loaderVersion)) throw new GameError('invalidLoaderVersion');
  switch (loader) {
    case 'fabric':
    case 'quilt':
      return installMetaLoader(root, loader, mc, loaderVersion);
    case 'forge':
    case 'neoforge':
      return installForgeLike(root, loader, mc, loaderVersion, opts);
    default:
      throw new GameError('invalidLoader');
  }
}

/** Başlatmadan önce: loader dosyaları diskte mi? */
async function isLoaderInstalled(root, profile) {
  if (profile.loader === 'vanilla') return true;
  if (profile.loader === 'fabric' || profile.loader === 'quilt') {
    return Boolean(profile.versionId && (await readJson(versionJsonPath(root, profile.versionId))));
  }
  try {
    await fsp.access(installerPath(root, profile.loader, profile.loaderVersion));
    return true;
  } catch {
    return false;
  }
}

/** Kurulum jar'ındaki version.json'un kimliği (MCLC'nin Forge önbelleğini doğrulamak için) */
function installerVersionId(file) {
  try {
    const entry = new AdmZip(file).getEntry('version.json');
    return entry ? JSON.parse(entry.getData().toString('utf8')).id ?? null : null;
  } catch {
    return null;
  }
}

module.exports = { installerVersionId, listLoaderVersions, pickDefault, installLoader, isLoaderInstalled, installerPath, neoforgePrefix };
