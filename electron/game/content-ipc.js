const { dialog, ipcMain, shell } = require('electron');
const fsp = require('node:fs/promises');

const { gameRoot } = require('./game-settings');
const { GameError, isValidVersionId } = require('./versions');
const {
  LOADERS,
  isProfileId,
  isLoaderVersion,
  profileDir,
  listProfiles,
  getProfile,
  createProfileRecord,
  updateProfile,
  deleteProfile,
  withProfileBusy,
  isProfileBusy,
} = require('./profiles');
const { listLoaderVersions, pickDefault, installLoader } = require('./loaders');
const modrinth = require('./modrinth');
const { readPack, installPackFiles } = require('./mrpack');
const { sanitizeSharePack, buildSharePack } = require('./share-pack');
const { getGameState } = require('./launcher');
const { forgetProfile } = require('./playtime');

/** @type {() => Electron.BrowserWindow | null} */
let getWindow = () => null;

function send(channel, payload) {
  const win = getWindow();
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// İlerleme olayları saniyede 10 ile sınırlanır (aşama değişince hemen gönderilir)
const lastSent = new Map();
function progress(payload) {
  const key = `${payload.profileId}:${payload.kind}:${payload.projectId ?? ''}`;
  const now = Date.now();
  const done = payload.total > 0 && payload.current >= payload.total;
  if (!done && now - (lastSent.get(key) ?? 0) < 100) return;
  lastSent.set(key, now);
  send('content:progress', payload);
  // Arkadaş dünyasına katılma sürüyorsa aynı ilerleme o arkadaşın kartında da gösterilir
  const hostId = friendJoinTargets.get(payload.profileId);
  if (hostId) send('friends:joinProgress', { hostId, ...payload });
}

const withDir = (profile) => ({ ...profile, gameDir: profileDir(profile.id) });

function assertProfileIdle(id) {
  const game = getGameState();
  if (game.profileId === id && game.phase !== 'idle') throw new GameError('profileRunning');
  if (isProfileBusy(id)) throw new GameError('profileBusy');
}

// ---------------------------------------------------------------------------
// Profil oluşturma
// ---------------------------------------------------------------------------

/** Loader'ı kurar; profil kaydındaki özel sürüm adını günceller. */
async function setupLoader(profile) {
  if (profile.loader === 'vanilla') return profile;
  const installed = await installLoader(gameRoot(), profile.loader, profile.mcVersion, profile.loaderVersion, {
    onProgress: (current, total) => progress({ profileId: profile.id, kind: 'loader', current, total }),
  });
  progress({ profileId: profile.id, kind: 'loader', current: 1, total: 1 });
  return installed.versionId && (profile.loader === 'fabric' || profile.loader === 'quilt')
    ? updateProfile(profile.id, { versionId: installed.versionId })
    : profile;
}

/** Yarım kalan profili (kaydı ve klasörü) geri al */
async function rollback(profileId) {
  await deleteProfile(profileId, { deleteFiles: true }).catch(() => {});
}

/**
 * @param {{ name?: string, mcVersion: string, loader?: string, loaderVersion?: string, fpsBoost?: boolean }} input
 */
async function createProfile(input) {
  const mcVersion = input?.mcVersion;
  const loader = LOADERS.includes(input?.loader) ? input.loader : 'vanilla';
  if (!isValidVersionId(mcVersion)) throw new GameError('invalidVersion');

  let loaderVersion = null;
  if (loader !== 'vanilla') {
    if (isLoaderVersion(input?.loaderVersion)) {
      loaderVersion = input.loaderVersion;
    } else {
      const chosen = pickDefault((await listLoaderVersions(loader, mcVersion)).versions);
      if (!chosen) throw new GameError('noLoaderForVersion', `${loader} is not available for ${mcVersion}`);
      loaderVersion = chosen.version;
    }
  }

  const record = await createProfileRecord({ name: input?.name, mcVersion, loader, loaderVersion });
  return withProfileBusy(record.id, async () => {
    let profile;
    try {
      profile = await setupLoader(record);
    } catch (err) {
      await rollback(record.id);
      throw err;
    }

    // Performans paketi isteğe bağlı: başarısız olsa da profil kalır, uyarı döner
    let fps = null;
    if (input?.fpsBoost && loader !== 'vanilla') {
      try {
        fps = await modrinth.installFpsPack(withDir(profile), {
          onProgress: (p) => progress({ profileId: profile.id, kind: 'mod', projectId: p.projectId, title: p.title, current: p.received, total: p.total }),
        });
      } catch (err) {
        fps = { ok: false, error: err instanceof GameError ? err.code : 'unknown' };
      }
    }
    return { ok: true, profile: withDir(profile), fps };
  });
}

// ---------------------------------------------------------------------------
// Modpaketi içe aktarma
// ---------------------------------------------------------------------------

async function inspectModpack(filePath) {
  const { info } = await readPack(filePath);
  return { ok: true, info };
}

async function importModpack(filePath) {
  const { zip, index, info } = await readPack(filePath);
  const record = await createProfileRecord({
    name: info.name,
    mcVersion: info.mcVersion,
    loader: info.loader,
    loaderVersion: info.loaderVersion,
    source: { type: 'mrpack', name: info.name, version: info.version },
  });

  return withProfileBusy(record.id, async () => {
    let profile;
    let downloaded;
    try {
      profile = await setupLoader(record);
      ({ downloaded } = await installPackFiles(zip, index, profileDir(record.id), {
        onProgress: ({ stage, current, total }) => progress({ profileId: record.id, kind: stage, current, total }),
      }));
    } catch (err) {
      await rollback(record.id);
      throw err;
    }
    // Paketle gelen modları Modrinth'te tanı (Mağaza'da "Kurulu" görünsünler); başarısızlık önemsiz
    await modrinth.registerKnownFiles(withDir(profile), downloaded).catch(() => 0);
    return { ok: true, profile: withDir(profile), info };
  });
}

// ---------------------------------------------------------------------------
// Arkadaşla paket paylaşımı (mesaj eki)
// ---------------------------------------------------------------------------

/** Profilin Modrinth içeriğinden paylaşılabilir paket */
async function sharePack(profile) {
  return { ok: true, pack: buildSharePack(profile, await modrinth.installedItems(profile.gameDir)) };
}

/** Arkadaştan gelen paketi yeni bir profile kurar. from: gönderenin kullanıcı adı (yalnızca görüntü için) */
async function installSharedPack(rawPack, rawFrom) {
  const pack = sanitizeSharePack(rawPack);
  if (!pack) throw new GameError('invalidShare');
  let loaderVersion = pack.loaderVersion;
  if (pack.loader !== 'vanilla' && !loaderVersion) {
    loaderVersion = pickDefault((await listLoaderVersions(pack.loader, pack.mcVersion)).versions)?.version;
    if (!loaderVersion) throw new GameError('noLoaderForVersion', `${pack.loader} is not available for ${pack.mcVersion}`);
  }
  const record = await createProfileRecord({
    name: pack.name,
    mcVersion: pack.mcVersion,
    loader: pack.loader,
    loaderVersion,
    source: { type: 'share', name: pack.name, from: typeof rawFrom === 'string' ? rawFrom : null },
  });

  return withProfileBusy(record.id, async () => {
    let profile;
    let result;
    try {
      profile = await setupLoader(record);
      result = await modrinth.installExactVersions(withDir(profile), pack.items, {
        onProgress: (p) => progress({ profileId: record.id, kind: 'mod', projectId: p.projectId, title: p.title, current: p.received, total: p.total }),
      });
    } catch (err) {
      await rollback(record.id);
      throw err;
    }
    // Hiçbir şey kurulamadıysa boş profil bırakma
    if (!result.installed.length) {
      await rollback(record.id);
      throw new GameError('shareNothingInstalled');
    }
    return { ok: true, profile: withDir(profile), installed: result.installed.length, missing: result.missing };
  });
}

// ---------------------------------------------------------------------------
// Arkadaş dünyasına tek tıkla katılma
// ---------------------------------------------------------------------------

/** profileId → hostId: eşitleme sürerken ilerleme olayları arkadaşın kartına da gider */
const friendJoinTargets = new Map();
let friendJoinRunning = false;

const sameTarget = (p, t) => p.mcVersion === t.mcVersion && p.loader === t.loader && (t.loader === 'vanilla' || p.loaderVersion === t.loaderVersion);

/** Ev sahibi dosyalarını yüklerken beklenen süre */
const UPLOAD_POLL_MS = 3000;
const UPLOAD_WAIT_MS = 10 * 60 * 1000;
/** Süren katılmanın iptal denetleyicisi */
let friendJoinAbort = null;

const throwIfCancelled = (signal) => {
  if (signal.aborted) throw new GameError('joinCancelled');
};

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

async function fetchFriendWorld(hostId) {
  try {
    // Döngüsel bağımlılık olmasın diye burada yüklenir (sosyal modül game/ modüllerini kullanıyor)
    return await require('../social').getFriendWorld(hostId);
  } catch (err) {
    throw err instanceof GameError ? err : new GameError(typeof err?.code === 'string' ? err.code : 'unknown', err?.message);
  }
}

/** Paketin kurulumu belirleyen kısmı: değiştiyse yeniden eşitlemek gerekir */
const packSignature = (pack) =>
  pack ? JSON.stringify([pack.items.map((it) => it.versionId).sort(), (pack.files ?? []).map((f) => `${f.path}:${f.sha1}`).sort(), pack.config?.sha1 ?? null]) : '';

/** Profilin Modrinth içeriğini ve diğer dosyalarını pakete eşitler → { missing, removed } */
async function syncFriendPack(profile, hostId, pack, signal) {
  if (!pack) return { missing: [], removed: [] };
  const sync = await modrinth.syncExactVersions(withDir(profile), pack.items, {
    signal,
    onProgress: (p) => progress({ profileId: profile.id, kind: 'mod', projectId: p.projectId, title: p.title, current: p.received, total: p.total, done: p.done, count: p.count }),
  });
  throwIfCancelled(signal);
  const dir = profileDir(profile.id);
  const folders = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' };
  const managed = new Set((await modrinth.installedItems(dir)).map((it) => `${folders[it.type]}/${it.fileName}`));
  const extra = await require('../social').downloadWorldFiles(hostId, pack, dir, {
    managed,
    signal,
    onProgress: (done, count) => progress({ profileId: profile.id, kind: 'file', projectId: String(done), done, count }),
  });
  throwIfCancelled(signal);
  return { missing: [...sync.missing, ...extra.missing], removed: sync.removed };
}

function cancelFriendJoin() {
  friendJoinAbort?.abort();
  return { ok: true };
}

/**
 * Arkadaşa özel profili (source.type 'friend') ev sahibinin profiline eşitler: aynı Minecraft ve
 * loader sürümü, aynı Modrinth içeriği ve dosyalar. Profil yoksa oluşturulur. Ev sahibi hâlâ
 * yüklüyorsa beklenir; cancelFriendJoin() ile bırakılır. Başlatma renderer'daki
 * playProfile(profileId, { friendWorld }) ile yapılır.
 * → { ok, profile, world: { address, username }, missing, removed, unsynced, synced }
 */
async function prepareFriendJoin(rawHostId) {
  if (friendJoinRunning) throw new GameError('joinInProgress');
  friendJoinRunning = true;
  friendJoinAbort = new AbortController();
  const { signal } = friendJoinAbort;
  try {
    let { world, pack } = await fetchFriendWorld(rawHostId);
    const deadline = Date.now() + UPLOAD_WAIT_MS;
    while (pack?.uploading) {
      throwIfCancelled(signal);
      if (Date.now() > deadline) throw new GameError('hostUploading');
      send('friends:joinProgress', { hostId: world.hostId, kind: 'waiting' });
      await sleep(UPLOAD_POLL_MS, signal);
      throwIfCancelled(signal);
      ({ world, pack } = await fetchFriendWorld(rawHostId));
    }
    throwIfCancelled(signal);
    send('friends:joinProgress', { hostId: world.hostId, kind: 'prepare' });
    const target = {
      mcVersion: pack?.mcVersion ?? world.mcVersion,
      loader: pack?.loader ?? world.loader,
      loaderVersion: pack?.loaderVersion ?? null,
    };
    const existing = listProfiles().find((p) => p.source?.type === 'friend' && p.source.hostId === world.hostId) ?? null;
    if (existing) assertProfileIdle(existing.id);

    if (target.loader !== 'vanilla' && !isLoaderVersion(target.loaderVersion)) {
      // Eski Haku sürümü paket göndermiyor: profilde aynı loader varsa onu koru, yoksa varsayılanı seç
      if (existing && existing.mcVersion === target.mcVersion && existing.loader === target.loader && existing.loaderVersion) {
        target.loaderVersion = existing.loaderVersion;
      } else {
        target.loaderVersion = pickDefault((await listLoaderVersions(target.loader, target.mcVersion)).versions)?.version ?? null;
        if (!target.loaderVersion) throw new GameError('noLoaderForVersion', `${target.loader} is not available for ${target.mcVersion}`);
      }
    }
    if (target.loader === 'vanilla') target.loaderVersion = null;

    const source = { type: 'friend', hostId: world.hostId, from: world.username };
    const isNew = !existing;
    const record = existing
      ? updateProfile(existing.id, { source })
      : await createProfileRecord({ name: `${world.username}'s world`, ...target, source });

    friendJoinTargets.set(record.id, world.hostId);
    try {
      return await withProfileBusy(record.id, async () => {
        let profile = record;
        try {
          if (isNew) {
            profile = await setupLoader(record);
          } else if (!sameTarget(record, target)) {
            // Ev sahibi sürüm ya da loader değiştirmiş: profili aynı yere taşı
            profile = await setupLoader(updateProfile(record.id, { ...target, versionId: null }));
          }
          throwIfCancelled(signal);
        } catch (err) {
          if (isNew) await rollback(record.id);
          throw signal.aborted ? new GameError('joinCancelled') : err;
        }

        let sync;
        let address = world.address;
        try {
          sync = await syncFriendPack(profile, world.hostId, pack, signal);
          // İndirme uzun sürmüş olabilir: dünya hâlâ açık mı, adres ya da paket değişti mi?
          let latest = null;
          try {
            latest = await fetchFriendWorld(world.hostId);
          } catch (err) {
            if (err.code === 'worldClosed') throw err; // geçici ağ hatasında eldeki adresle devam
          }
          throwIfCancelled(signal);
          if (latest) {
            const next = latest.pack;
            const moved =
              latest.world.mcVersion !== world.mcVersion ||
              latest.world.loader !== world.loader ||
              (next?.loaderVersion && target.loaderVersion && next.loaderVersion !== target.loaderVersion);
            if (moved) throw new GameError('worldChanged');
            address = latest.world.address;
            if (next && !next.uploading && packSignature(next) !== packSignature(pack)) {
              pack = next;
              sync = await syncFriendPack(profile, world.hostId, pack, signal);
            }
          }
        } catch (err) {
          if (signal.aborted && isNew) await rollback(record.id);
          throw signal.aborted ? new GameError('joinCancelled') : err;
        }
        return {
          ok: true,
          profile: withDir(profile),
          world: { address, username: world.username },
          missing: sync.missing,
          removed: sync.removed,
          unsynced: pack?.unsynced ?? 0,
          synced: Boolean(pack),
        };
      });
    } finally {
      friendJoinTargets.delete(record.id);
    }
  } finally {
    friendJoinRunning = false;
    friendJoinAbort = null;
  }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

/**
 * @param {(event: Electron.IpcMainInvokeEvent) => Electron.BrowserWindow | null} trustedWindow
 * @param {() => Electron.BrowserWindow | null} windowGetter
 */
function registerContentIpc(trustedWindow, windowGetter) {
  getWindow = windowGetter;

  const guard = (handler) => async (event, ...args) => {
    if (!trustedWindow(event)) return { error: 'unauthorized' };
    try {
      return await handler(...args);
    } catch (err) {
      if (err instanceof GameError) return { error: err.code, detail: err.message };
      console.error('[content]', err);
      return { error: 'unknown', detail: String(err?.message ?? err) };
    }
  };
  const profileArg = (id) => {
    if (!isProfileId(id)) throw new GameError('invalidProfile');
    return withDir(getProfile(id));
  };

  // --- Profiller ---
  ipcMain.handle('profiles:list', guard(() => ({ profiles: listProfiles() })));
  ipcMain.handle('profiles:create', guard(createProfile));
  ipcMain.handle(
    'profiles:rename',
    guard((id, name) => ({ profile: withDir(updateProfile(profileArg(id).id, { name })) })),
  );
  ipcMain.handle(
    'profiles:delete',
    guard(async (id, opts) => {
      const profile = profileArg(id);
      assertProfileIdle(profile.id);
      // Dünyalar kalıcı silinmesin: klasör Geri Dönüşüm Kutusu'na gider
      const result = await deleteProfile(profile.id, { deleteFiles: Boolean(opts?.deleteFiles), trash: (dir) => shell.trashItem(dir) });
      forgetProfile(profile.id);
      return result;
    }),
  );
  ipcMain.handle(
    'profiles:openFolder',
    guard(async (id) => {
      const { gameDir } = profileArg(id);
      await fsp.mkdir(gameDir, { recursive: true });
      const error = await shell.openPath(gameDir);
      return error ? { error: 'openFailed', detail: error } : { ok: true };
    }),
  );

  // --- Arkadaşla paylaşım ---
  ipcMain.handle('profiles:sharePack', guard((id) => sharePack(profileArg(id))));
  ipcMain.handle('profiles:installShared', guard(installSharedPack));
  ipcMain.handle('profiles:prepareFriendJoin', guard(prepareFriendJoin));
  ipcMain.handle('profiles:cancelFriendJoin', guard(async () => cancelFriendJoin()));

  // --- Loader sürümleri ---
  ipcMain.handle(
    'loaders:versions',
    guard((loader, mcVersion) => {
      if (!LOADERS.includes(loader) || loader === 'vanilla') throw new GameError('invalidLoader');
      return listLoaderVersions(loader, mcVersion);
    }),
  );

  // --- Modpaketi ---
  ipcMain.handle('modpack:inspect', guard(inspectModpack));
  ipcMain.handle('modpack:import', guard(importModpack));
  ipcMain.handle('modpack:choose', async (event, rawLabels) => {
    const win = trustedWindow(event);
    if (!win) return { error: 'unauthorized' };
    const clean = (v) => (typeof v === 'string' ? v.slice(0, 80) : undefined);
    const result = await dialog.showOpenDialog(win, {
      title: clean(rawLabels?.title),
      buttonLabel: clean(rawLabels?.button),
      properties: ['openFile'],
      filters: [{ name: 'Modpack', extensions: ['mrpack', 'zip'] }],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    try {
      return { path: result.filePaths[0], ...(await inspectModpack(result.filePaths[0])) };
    } catch (err) {
      return err instanceof GameError ? { error: err.code, detail: err.message } : { error: 'unknown' };
    }
  });

  // --- Modrinth ---
  ipcMain.handle('modrinth:search', guard((id, params) => modrinth.search(params, profileArg(id))));
  ipcMain.handle('modrinth:categories', guard(async () => ({ categories: await modrinth.categories() })));
  ipcMain.handle('modrinth:installed', guard(async (id) => ({ items: await modrinth.installedItems(profileArg(id).gameDir) })));
  ipcMain.handle(
    'modrinth:install',
    guard((id, projectId) => {
      const profile = profileArg(id);
      return modrinth.installProject(profile, projectId, {
        onProgress: (p) => progress({ profileId: profile.id, kind: 'mod', projectId: p.projectId, title: p.title, current: p.received, total: p.total }),
      });
    }),
  );
  ipcMain.handle('modrinth:uninstall', guard((id, projectId) => modrinth.uninstallProject(profileArg(id), projectId)));
  ipcMain.handle(
    'modrinth:fpsBoost',
    guard((id) => {
      const profile = profileArg(id);
      return modrinth.installFpsPack(profile, {
        onProgress: (p) => progress({ profileId: profile.id, kind: 'mod', projectId: p.projectId, title: p.title, current: p.received, total: p.total }),
      });
    }),
  );
}

module.exports = { registerContentIpc, createProfile, importModpack, inspectModpack, sharePack, installSharedPack, prepareFriendJoin, cancelFriendJoin };
