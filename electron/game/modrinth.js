const fsp = require('node:fs/promises');
const path = require('node:path');

const { GameError } = require('./versions');
const { fetchJson, downloadFile, safeJoin } = require('./http');

const API = 'https://api.modrinth.com/v2';
const enc = encodeURIComponent;

/** Modrinth proje türü → profil içindeki klasör */
const CONTENT_TYPES = {
  mod: { folder: 'mods', exts: ['.jar'] },
  shader: { folder: 'shaderpacks', exts: ['.zip'] },
  resourcepack: { folder: 'resourcepacks', exts: ['.zip'] },
};

/** Profil loader'ı → Modrinth'te uyumlu sayılan mod loader'ları */
const MOD_LOADERS = {
  fabric: ['fabric'],
  quilt: ['quilt', 'fabric'], // Quilt çoğu Fabric modunu çalıştırır
  forge: ['forge'],
  neoforge: ['neoforge'],
};
const SEARCH_LOADERS = new Set(['fabric', 'forge', 'neoforge', 'quilt']);

const FPS_PACK = ['sodium', 'lithium', 'ferrite-core'];

const SORTS = new Set(['relevance', 'downloads', 'follows', 'newest', 'updated']);
const isProjectRef = (v) => typeof v === 'string' && /^[A-Za-z0-9_\-.]{1,64}$/.test(v);
const isCategory = (v) => typeof v === 'string' && /^[a-z0-9\-_]{1,32}$/.test(v);

// ---------------------------------------------------------------------------
// Profil içerik kaydı: <profil>/haku-content.json
// Hangi dosyanın hangi Modrinth projesinden geldiğini tutar ("Kurulu / Kaldır" için).
// ---------------------------------------------------------------------------

const manifestPath = (dir) => path.join(dir, 'haku-content.json');

async function readManifest(dir) {
  try {
    const data = JSON.parse(await fsp.readFile(manifestPath(dir), 'utf8'));
    if (data && typeof data.items === 'object') return data;
  } catch {
    /* yok ya da bozuk: boş kayıtla başla */
  }
  return { version: 1, items: {} };
}

async function writeManifest(dir, manifest) {
  const file = manifestPath(dir);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(`${file}.tmp`, JSON.stringify(manifest, null, 2));
  await fsp.rename(`${file}.tmp`, file);
}

// Aynı profilde aynı anda iki kurulum kaydı bozmasın diye profil başına sıra
const queues = new Map();
function withProfileLock(dir, fn) {
  const prev = queues.get(dir) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  queues.set(dir, tail);
  tail.then(() => {
    if (queues.get(dir) === tail) queues.delete(dir);
  });
  return run;
}

/** Kayıtta olup dosyası silinmiş girişleri ayıklar. */
async function installedItems(dir) {
  const manifest = await readManifest(dir);
  const items = [];
  for (const item of Object.values(manifest.items)) {
    const type = CONTENT_TYPES[item?.type];
    if (!type) continue;
    try {
      await fsp.access(safeJoin(path.join(dir, type.folder), item.fileName));
      items.push(item);
    } catch {
      /* dosya elle silinmiş */
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// Arama
// ---------------------------------------------------------------------------

/**
 * @param {{ query?: string, type?: 'mod'|'shader'|'resourcepack', loader?: 'fabric'|'forge'|'neoforge'|'quilt',
 *           categories?: string[], sort?: string, offset?: number, limit?: number }} params
 * @param {{ mcVersion: string, loader: string, gameDir: string }} profile
 */
async function search(params, profile) {
  const type = CONTENT_TYPES[params?.type] ? params.type : 'mod';
  const facets = [[`project_type:${type}`], [`versions:${profile.mcVersion}`]];
  if (type === 'mod') {
    if (SEARCH_LOADERS.has(params?.loader)) {
      facets.push([`categories:${params.loader}`]);
    } else {
      const loaders = MOD_LOADERS[profile.loader];
      if (!loaders) return { hits: [], total: 0, offset: 0, needsLoader: true };
      facets.push(loaders.map((l) => `categories:${l}`));
    }
  }
  for (const c of (Array.isArray(params?.categories) ? params.categories : []).filter(isCategory).slice(0, 5)) {
    facets.push([`categories:${c}`]);
  }

  const query = typeof params?.query === 'string' ? params.query.slice(0, 100) : '';
  const sort = SORTS.has(params?.sort) ? params.sort : 'relevance';
  const limit = Number.isInteger(params?.limit) ? Math.min(Math.max(params.limit, 1), 50) : 20;
  const offset = Number.isInteger(params?.offset) ? Math.min(Math.max(params.offset, 0), 10000) : 0;

  const url = `${API}/search?query=${enc(query)}&facets=${enc(JSON.stringify(facets))}&index=${sort}&limit=${limit}&offset=${offset}`;
  const [data, installed] = await Promise.all([fetchJson(url), installedItems(profile.gameDir)]);
  const installedIds = new Set(installed.map((i) => i.projectId));

  return {
    total: data.total_hits ?? 0,
    offset: data.offset ?? offset,
    hits: (data.hits ?? []).map((h) => ({
      projectId: h.project_id,
      slug: h.slug,
      title: h.title,
      description: h.description,
      author: h.author,
      iconUrl: h.icon_url || null,
      downloads: h.downloads,
      follows: h.follows,
      categories: h.display_categories ?? h.categories ?? [],
      type: h.project_type,
      updated: h.date_modified,
      installed: installedIds.has(h.project_id),
    })),
  };
}

/** Modrinth'teki kategori listesi (filtre çipleri için) */
async function categories() {
  const list = await fetchJson(`${API}/tag/category`);
  return (Array.isArray(list) ? list : [])
    .filter((c) => CONTENT_TYPES[c.project_type] && isCategory(c.name))
    .map((c) => ({ name: c.name, type: c.project_type, header: c.header }));
}

// ---------------------------------------------------------------------------
// Kurulum / kaldırma
// ---------------------------------------------------------------------------

/** Profil için en uygun sürümü seçer: önce "release", yoksa beta/alpha. */
async function pickVersion(projectRef, type, profile) {
  let url = `${API}/project/${enc(projectRef)}/version?game_versions=${enc(JSON.stringify([profile.mcVersion]))}`;
  if (type === 'mod') url += `&loaders=${enc(JSON.stringify(MOD_LOADERS[profile.loader]))}`;
  const versions = await fetchJson(url);
  if (!Array.isArray(versions) || !versions.length) return null;
  // Quilt profilinde yerel Quilt sürümü Fabric sürümüne tercih edilir
  const preferred = MOD_LOADERS[profile.loader]?.[0];
  const rank = (v) => (v.version_type === 'release' ? 0 : v.version_type === 'beta' ? 1 : 2) * 2 + (type !== 'mod' || v.loaders?.includes(preferred) ? 0 : 1);
  return [...versions].sort((a, b) => rank(a) - rank(b) || String(b.date_published).localeCompare(String(a.date_published)))[0];
}

function primaryFile(version, type) {
  const files = version.files ?? [];
  const file = files.find((f) => f.primary) ?? files[0];
  if (!file) return null;
  const name = path.basename(String(file.filename ?? ''));
  if (!name || name !== file.filename || !CONTENT_TYPES[type].exts.includes(path.extname(name).toLowerCase())) return null;
  return { ...file, filename: name };
}

/**
 * Projeyi (ve modlarda zorunlu bağımlılıklarını) profile kurar.
 * @param {{ mcVersion: string, loader: string, gameDir: string }} profile
 * @param {(p: { projectId: string, title: string, received: number, total: number }) => void} [onProgress]
 * @returns {Promise<{ ok: true, installed: object[], skipped: string[], missing: string[] }>}
 */
async function installProject(profile, projectRef, { onProgress, asDependency = false } = {}) {
  if (!isProjectRef(projectRef)) throw new GameError('invalidProject');
  return withProfileLock(profile.gameDir, async () => {
    const manifest = await readManifest(profile.gameDir);
    const result = { ok: true, installed: [], skipped: [], missing: [] };
    await installRecursive(profile, projectRef, manifest, result, { onProgress, asDependency, depth: 0, seen: new Set(), parent: null });
    await writeManifest(profile.gameDir, manifest);
    return result;
  });
}

async function installRecursive(profile, projectRef, manifest, result, ctx) {
  const project = await fetchJson(`${API}/project/${enc(projectRef)}`);
  const type = project.project_type;
  if (!CONTENT_TYPES[type]) throw new GameError('unsupportedType', `Unsupported project type: ${type}`);
  if (type === 'mod' && !MOD_LOADERS[profile.loader]) throw new GameError('needsLoader');
  if (ctx.seen.has(project.id)) return;
  ctx.seen.add(project.id);
  const addParent = (item) => {
    if (ctx.parent && item) item.requiredBy = [...new Set([...(item.requiredBy ?? []), ctx.parent])];
  };

  const version = await pickVersion(project.id, type, profile);
  if (!version) {
    if (ctx.depth === 0) throw new GameError('noCompatibleVersion', `${project.title} has no version for ${profile.mcVersion} ${profile.loader}`);
    result.missing.push(project.title);
    return;
  }

  const existing = manifest.items[project.id];
  const folder = path.join(profile.gameDir, CONTENT_TYPES[type].folder);
  if (existing?.versionId === version.id) {
    try {
      await fsp.access(safeJoin(folder, existing.fileName));
      if (ctx.depth === 0 && !ctx.asDependency) existing.dependency = false;
      addParent(existing);
      result.skipped.push(project.title);
      return;
    } catch {
      /* kayıt var ama dosya yok: yeniden indir */
    }
  }

  const file = primaryFile(version, type);
  if (!file) throw new GameError('noCompatibleVersion', `${project.title}: no downloadable file`);

  const dest = safeJoin(folder, file.filename);
  await downloadFile(file.url, dest, {
    sha1: file.hashes?.sha1,
    sha512: file.hashes?.sha512,
    size: file.size,
    maxBytes: 1024 ** 3,
    onProgress: (received, total) => ctx.onProgress?.({ projectId: project.id, title: project.title, received, total }),
  });
  // Eski sürümün dosyası farklı adlıysa kaldır (iki sürüm yan yana kalırsa oyun çöker)
  if (existing?.fileName && existing.fileName !== file.filename) {
    await fsp.rm(safeJoin(folder, existing.fileName), { force: true }).catch(() => {});
  }

  manifest.items[project.id] = {
    projectId: project.id,
    slug: project.slug,
    type,
    title: project.title,
    iconUrl: project.icon_url || null,
    versionId: version.id,
    versionNumber: version.version_number,
    fileName: file.filename,
    // Yalnızca başka bir mod için otomatik kurulanlar "dependency"dir; kullanıcı kaldırınca onlar da gider
    dependency: existing ? existing.dependency && ctx.depth > 0 : ctx.depth > 0 || ctx.asDependency,
    requiredBy: existing?.requiredBy ?? [],
    installedAt: Date.now(),
  };
  addParent(manifest.items[project.id]);
  result.installed.push({ projectId: project.id, title: project.title, versionNumber: version.version_number });

  // Zorunlu bağımlılıklar (ör. Fabric API). Döngüye girmemek için derinlik sınırlı.
  if (type !== 'mod' || ctx.depth >= 4) return;
  for (const dep of version.dependencies ?? []) {
    if (dep.dependency_type !== 'required') continue;
    let depProject = dep.project_id;
    if (!depProject && dep.version_id) {
      depProject = (await fetchJson(`${API}/version/${enc(dep.version_id)}`).catch(() => null))?.project_id;
    }
    if (!isProjectRef(depProject)) continue;
    if (manifest.items[depProject]) {
      const item = manifest.items[depProject];
      item.requiredBy = [...new Set([...(item.requiredBy ?? []), project.id])];
      continue;
    }
    await installRecursive(profile, depProject, manifest, result, { ...ctx, depth: ctx.depth + 1, parent: project.id });
  }
}

async function removeFile(profile, item) {
  const type = CONTENT_TYPES[item.type];
  if (!type) return;
  try {
    await fsp.rm(safeJoin(path.join(profile.gameDir, type.folder), item.fileName), { force: true });
  } catch (err) {
    // Windows'ta oyun açıkken mod dosyaları kilitli olur
    if (err.code === 'EBUSY' || err.code === 'EPERM') throw new GameError('fileInUse', err.message);
    throw err;
  }
}

/**
 * Projeyi kaldırır. Yalnızca onun için otomatik kurulmuş ve artık hiçbir modun ihtiyaç duymadığı
 * bağımlılıklar (ör. Fabric API) da kaldırılır.
 * @returns {Promise<{ ok: true, removed: string[] }>} kaldırılan proje adları
 */
async function uninstallProject(profile, projectId) {
  if (!isProjectRef(projectId)) throw new GameError('invalidProject');
  return withProfileLock(profile.gameDir, async () => {
    const manifest = await readManifest(profile.gameDir);
    const removed = [];
    const queue = [projectId];
    while (queue.length) {
      const id = queue.shift();
      const item = manifest.items[id];
      if (!item) continue;
      await removeFile(profile, item);
      delete manifest.items[id];
      removed.push(item.title);
      for (const [depId, dep] of Object.entries(manifest.items)) {
        if (!dep.requiredBy?.includes(id)) continue;
        dep.requiredBy = dep.requiredBy.filter((r) => r !== id);
        if (dep.dependency && dep.requiredBy.length === 0) queue.push(depId);
      }
    }
    await writeManifest(profile.gameDir, manifest);
    return { ok: true, removed };
  });
}

/** Sodium + Lithium + FerriteCore: uyumlu olanlar kurulur, olmayanlar "missing" listesinde döner. */
async function installFpsPack(profile, opts) {
  if (!MOD_LOADERS[profile.loader]) throw new GameError('needsLoader');
  const total = { ok: true, installed: [], skipped: [], missing: [] };
  for (const slug of FPS_PACK) {
    try {
      const r = await installProject(profile, slug, opts);
      total.installed.push(...r.installed);
      total.skipped.push(...r.skipped);
      total.missing.push(...r.missing);
    } catch (err) {
      if (err instanceof GameError && err.code === 'noCompatibleVersion') total.missing.push(slug);
      else throw err;
    }
  }
  return total;
}

/**
 * Diskteki dosyaları Modrinth'te özetleriyle tanır ve kayda ekler (modpaketi içe aktarımı sonrası
 * paketle gelen modlar da "Kurulu" görünsün diye).
 * @param {{ gameDir: string }} profile
 * @param {{ relPath: string, sha1: string }[]} files profil klasörüne göre yollar
 */
async function registerKnownFiles(profile, files) {
  const byHash = new Map();
  for (const f of files) {
    const [folder, ...rest] = f.relPath.split('/');
    const type = Object.keys(CONTENT_TYPES).find((t) => CONTENT_TYPES[t].folder === folder);
    if (type && rest.length === 1 && /^[0-9a-f]{40}$/.test(f.sha1)) byHash.set(f.sha1, { type, fileName: rest[0] });
  }
  if (!byHash.size) return 0;

  const versions = await fetchJson(`${API}/version_files`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hashes: [...byHash.keys()], algorithm: 'sha1' }),
  });
  const projectIds = [...new Set(Object.values(versions ?? {}).map((v) => v.project_id).filter(isProjectRef))];
  if (!projectIds.length) return 0;
  const projects = await fetchJson(`${API}/projects?ids=${enc(JSON.stringify(projectIds))}`);
  const projectMap = new Map((Array.isArray(projects) ? projects : []).map((p) => [p.id, p]));

  return withProfileLock(profile.gameDir, async () => {
    const manifest = await readManifest(profile.gameDir);
    let count = 0;
    for (const [hash, v] of Object.entries(versions ?? {})) {
      const local = byHash.get(hash);
      const project = projectMap.get(v.project_id);
      if (!local || !project || manifest.items[project.id]) continue;
      manifest.items[project.id] = {
        projectId: project.id,
        slug: project.slug,
        type: local.type,
        title: project.title,
        iconUrl: project.icon_url || null,
        versionId: v.id,
        versionNumber: v.version_number,
        fileName: local.fileName,
        dependency: false,
        fromPack: true,
        installedAt: Date.now(),
      };
      count++;
    }
    await writeManifest(profile.gameDir, manifest);
    return count;
  });
}

/**
 * Arkadaştan gelen paketteki sürümleri birebir kurar (sürüm seçimi yapılmaz).
 * Her sürümün gerçekten belirtilen projeye ait olduğu ve profille uyumlu olduğu Modrinth'ten doğrulanır;
 * dosyalar Modrinth'in verdiği özetlerle indirilir. Uymayanlar "missing" listesine düşer.
 * @param {{ mcVersion: string, loader: string, gameDir: string }} profile
 * @param {{ projectId: string, versionId: string, type: string, title: string, dependency: boolean, requiredBy: string[] }[]} items doğrulanmış
 */
async function installExactVersions(profile, items, { onProgress, signal } = {}) {
  const versionMap = new Map();
  const projectMap = new Map();
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    const [versions, projects] = await Promise.all([
      fetchJson(`${API}/versions?ids=${enc(JSON.stringify(chunk.map((it) => it.versionId)))}`),
      fetchJson(`${API}/projects?ids=${enc(JSON.stringify(chunk.map((it) => it.projectId)))}`),
    ]);
    for (const v of Array.isArray(versions) ? versions : []) versionMap.set(v.id, v);
    for (const p of Array.isArray(projects) ? projects : []) projectMap.set(p.id, p);
  }

  return withProfileLock(profile.gameDir, async () => {
    const manifest = await readManifest(profile.gameDir);
    const result = { ok: true, installed: [], missing: [] };
    let done = 0;
    const queue = [...items];

    const worker = async () => {
      // İptalde yeni indirme başlamaz; bitenler yine kayda yazılır
      while (queue.length && !signal?.aborted) {
        const item = queue.shift();
        const version = versionMap.get(item.versionId);
        const project = projectMap.get(item.projectId);
        const type = project?.project_type;
        const loaders = MOD_LOADERS[profile.loader];
        const compatible =
          version &&
          project &&
          version.project_id === project.id &&
          type === item.type &&
          CONTENT_TYPES[type] &&
          (version.game_versions ?? []).includes(profile.mcVersion) &&
          (type !== 'mod' || (loaders && (version.loaders ?? []).some((l) => loaders.includes(l))));
        const file = compatible ? primaryFile(version, type) : null;
        if (!file) {
          result.missing.push(project?.title ?? item.title);
          continue;
        }
        const folder = path.join(profile.gameDir, CONTENT_TYPES[type].folder);
        try {
          await downloadFile(file.url, safeJoin(folder, file.filename), {
            sha1: file.hashes?.sha1,
            sha512: file.hashes?.sha512,
            size: file.size,
            maxBytes: 1024 ** 3,
            signal,
            onProgress: (received, total) => onProgress?.({ projectId: project.id, title: project.title, received, total, done, count: items.length }),
          });
        } catch {
          result.missing.push(project.title);
          continue;
        }
        manifest.items[project.id] = {
          projectId: project.id,
          slug: project.slug,
          type,
          title: project.title,
          iconUrl: project.icon_url || null,
          versionId: version.id,
          versionNumber: version.version_number,
          fileName: file.filename,
          dependency: item.dependency,
          requiredBy: item.requiredBy ?? [],
          installedAt: Date.now(),
        };
        result.installed.push({ projectId: project.id, title: project.title, versionNumber: version.version_number });
        done++;
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
    await writeManifest(profile.gameDir, manifest);
    return result;
  });
}

/**
 * Profilin Modrinth içeriğini verilen listeye birebir eşitler (arkadaş dünyasına katılma profili):
 * listede olmayanlar ve sürümü farklı olanlar kaldırılır, eksikler tam sürümüyle kurulur.
 * Elle eklenmiş (kayıtsız) dosyalara dokunulmaz.
 */
async function syncExactVersions(profile, items, { onProgress, signal } = {}) {
  const want = new Map(items.map((it) => [it.projectId, it]));
  const { removed, toInstall } = await withProfileLock(profile.gameDir, async () => {
    const manifest = await readManifest(profile.gameDir);
    const gone = [];
    for (const [id, item] of Object.entries(manifest.items)) {
      const target = want.get(id);
      const type = CONTENT_TYPES[item?.type];
      let present = false;
      if (target && type && target.versionId === item.versionId && target.type === item.type) {
        present = await fsp.access(safeJoin(path.join(profile.gameDir, type.folder), item.fileName)).then(
          () => true,
          () => false,
        );
      }
      if (present) {
        item.dependency = target.dependency;
        item.requiredBy = target.requiredBy ?? [];
        continue;
      }
      await removeFile(profile, item);
      delete manifest.items[id];
      if (!target) gone.push(item.title);
    }
    await writeManifest(profile.gameDir, manifest);
    return { removed: gone, toInstall: items.filter((it) => !manifest.items[it.projectId]) };
  });
  const result = toInstall.length ? await installExactVersions(profile, toInstall, { onProgress, signal }) : { installed: [], missing: [] };
  return { ok: true, installed: result.installed, missing: result.missing, removed, upToDate: items.length - toInstall.length };
}

module.exports = {
  CONTENT_TYPES,
  installExactVersions,
  syncExactVersions,
  MOD_LOADERS,
  FPS_PACK,
  search,
  categories,
  installedItems,
  installProject,
  uninstallProject,
  installFpsPack,
  registerKnownFiles,
};
