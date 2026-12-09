const { app, dialog, ipcMain, shell } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Client, Authenticator } = require('minecraft-launcher-core');
const Handler = require('minecraft-launcher-core/components/handler');

const {
  getGameSettings,
  updateGameSettings,
  validateUsername,
  parseJvmArgs,
  gameRoot,
} = require('./game-settings');
const {
  GameError,
  isValidVersionId,
  listVersions,
  ensureVersionJson,
  requiredJavaMajor,
  versionJarPath,
  versionJsonPath,
  readJson,
} = require('./versions');
const { resolveJava, findJavaInstallations, probeJava, adoptiumUrl } = require('./java');

// ---------------------------------------------------------------------------
// MCLC düzeltmeleri
// ---------------------------------------------------------------------------

// Java'yı başlatmadan önce kendimiz doğruluyoruz. MCLC'nin kendi kontrolü javaw.exe'nin
// boş -version çıktısında main sürecini çökertebiliyor (stderr.match(...) null döner).
Handler.prototype.checkJava = async function checkJava() {
  return { run: true };
};

// Eski (LWJGL 2) sürümlerin JSON'unda aynı native jar birden fazla kütüphanede geçiyor. MCLC hepsini
// aynı anda aynı dosyaya indirip çıkarıp sildiği için ilk başlatma "ENOENT, unlink" ile çöküyor.
// Native çıkarma süresince listeyi dosya adına göre tekilleştiriyoruz (classpath etkilenmez).
const originalGetNatives = Handler.prototype.getNatives;
Handler.prototype.getNatives = async function getNatives() {
  const all = this.version.libraries;
  const osKey = this.getOS();
  const seen = new Set();
  this.version.libraries = all.filter((lib) => {
    const c = lib.downloads?.classifiers;
    const native = c && (osKey === 'osx' ? c['natives-osx'] || c['natives-macos'] : c[`natives-${osKey}`]);
    const name = native?.path?.split('/').pop();
    if (!name) return true;
    if (seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  try {
    return await originalGetNatives.call(this);
  } finally {
    this.version.libraries = all;
  }
};

class HakuClient extends Client {
  // MCLC spawn hatasını ('error' olayı) dinlemiyor; dinlenmeyen 'error' main süreci çökertir.
  startMinecraft(args) {
    const proc = super.startMinecraft(args);
    proc.on('error', (err) => this.emit('spawn-error', err));
    return proc;
  }
}

/** Dosyaları indirir/doğrular ama oyunu başlatmaz (Onar butonu için). */
class DownloadOnlyClient extends Client {
  startMinecraft() {
    this.emit('debug', '[Haku]: Download finished; not starting the game (repair mode).');
    return { downloadOnly: true };
  }
}

// ---------------------------------------------------------------------------
// Durum, ilerleme ve log aktarımı
// ---------------------------------------------------------------------------

/** @type {() => Electron.BrowserWindow | null} */
let getWindow = () => null;

/**
 * phase: idle | preparing | verifying | downloading | launching | running
 * action: launch | repair | null
 */
const state = { phase: 'idle', action: null, versionId: null };
/** @type {import('node:child_process').ChildProcess | null} */
let gameProcess = null;

function send(channel, payload) {
  const win = getWindow();
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function setPhase(phase, extra = {}) {
  Object.assign(state, extra, { phase });
  // `running` alanı mevcut useWindowActivity hook'u için korunuyor (video duraklatma)
  send('game:state', { ...state, running: phase === 'running', busy: phase !== 'idle' });
}

function setIdle() {
  flushProgress();
  setPhase('idle', { action: null, versionId: null });
}

// --- İlerleme: MCLC saniyede binlerce olay atabiliyor, 10/sn ile sınırlanır ---
let pendingProgress = null;
let progressTimer = null;
let lastStage = null;

function flushProgress() {
  clearTimeout(progressTimer);
  progressTimer = null;
  if (pendingProgress) send('game:progress', pendingProgress);
  pendingProgress = null;
}

/** stage: versionJson | java | verify | jar | natives | libraries | assetIndex | assets | assetsCopy | launching */
function progress(stage, current = 0, total = 0) {
  const percent = total > 0 ? Math.min(100, Math.floor((current / total) * 100)) : null;
  pendingProgress = { stage, current, total, percent };
  if (stage !== lastStage) {
    lastStage = stage;
    flushProgress();
  } else if (!progressTimer) {
    progressTimer = setTimeout(flushProgress, 100);
  }
}

// --- Loglar: son 5000 satır bellekte tutulur, renderer'a 150 ms'lik paketlerle gider ---
const LOG_LIMIT = 5000;
const logBuffer = [];
let pendingLogs = [];
let logTimer = null;

function flushLogs() {
  clearTimeout(logTimer);
  logTimer = null;
  if (pendingLogs.length) send('game:log', pendingLogs);
  pendingLogs = [];
}

/** level: info | debug | game | error */
function log(level, text) {
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const entry = { time: Date.now(), level, text: line.slice(0, 4000) };
    logBuffer.push(entry);
    pendingLogs.push(entry);
  }
  if (logBuffer.length > LOG_LIMIT) logBuffer.splice(0, logBuffer.length - LOG_LIMIT);
  if (!logTimer) logTimer = setTimeout(flushLogs, 150);
}

const PROGRESS_STAGES = {
  natives: 'natives',
  classes: 'libraries',
  'classes-custom': 'libraries',
  'classes-maven-custom': 'libraries',
  assets: 'assets',
  'assets-copy': 'assetsCopy',
};

/** MCLC olaylarını arayüze bağlar. Son hata mesajını döndüren fonksiyon verir. */
function wireClient(client) {
  let lastFailure = null;

  client.on('debug', (msg) => {
    const text = String(msg);
    if (/fail|error|couldn't/i.test(text)) lastFailure = text.replace(/^\[MCLC\]:\s*/, '');
    log(/fail|error/i.test(text) ? 'error' : 'debug', text);
  });
  client.on('data', (data) => log('game', data));
  client.on('progress', ({ type, task, total }) => {
    const stage = PROGRESS_STAGES[type];
    if (stage) progress(stage, task, total);
  });
  client.on('download-status', ({ type, current, total }) => {
    if (type === 'version-jar') progress('jar', current, total);
    else if (type === 'asset-json') progress('assetIndex', current, total);
  });
  client.on('arguments', () => {
    progress('launching');
    setPhase('launching');
  });

  return () => lastFailure;
}

// ---------------------------------------------------------------------------
// Dosya doğrulama (Onar)
// ---------------------------------------------------------------------------

const OS_NAME = { win32: 'windows', darwin: 'osx', linux: 'linux' }[process.platform] ?? 'linux';

/** Mojang kütüphane kurallarını değerlendirir (yalnızca işletim sistemi kuralları). */
function libraryAllowed(lib) {
  if (!Array.isArray(lib.rules)) return true;
  let allowed = false;
  for (const rule of lib.rules) {
    const matches = !rule.os?.name || rule.os.name === OS_NAME;
    if (matches) allowed = rule.action === 'allow';
  }
  return allowed;
}

function sha1File(file) {
  return new Promise((resolve) => {
    const hash = crypto.createHash('sha1');
    fs.createReadStream(file)
      .on('error', () => resolve(null))
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** Sınırlı eşzamanlılıkla dizi işleme */
async function mapLimit(items, limit, fn) {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const i = index++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

/**
 * Sürüm jar'ını, kütüphaneleri ve varlık dizinini SHA-1 ile doğrular.
 * deleteBad: bozuk dosyaları siler ki MCLC onları yeniden indirsin.
 * (Varlık nesnelerini MCLC her çalıştırmada zaten hash ile kontrol ediyor.)
 */
async function verifyVersionFiles(root, versionId, json, { deleteBad }) {
  const files = [];
  if (json.downloads?.client?.sha1) {
    files.push({ file: versionJarPath(root, versionId), sha1: json.downloads.client.sha1 });
  }
  if (json.assetIndex?.sha1) {
    // MCLC varlık dizinini sürüm adıyla kaydeder (assetIndex.id ile değil)
    files.push({ file: path.join(root, 'assets', 'indexes', `${versionId}.json`), sha1: json.assetIndex.sha1 });
  }
  for (const lib of json.libraries ?? []) {
    const artifact = lib.downloads?.artifact;
    if (!artifact?.path || !artifact.sha1 || !libraryAllowed(lib)) continue;
    files.push({ file: path.join(root, 'libraries', ...artifact.path.split('/')), sha1: artifact.sha1 });
  }

  let missing = 0;
  let corrupt = 0;
  let done = 0;
  progress('verify', 0, files.length);

  await mapLimit(files, 8, async ({ file, sha1 }) => {
    const actual = await sha1File(file);
    if (actual === null) {
      missing++;
    } else if (actual !== sha1) {
      corrupt++;
      log('info', `[Haku]: Corrupt file: ${path.relative(root, file)}`);
      if (deleteBad) await fsp.rm(file, { force: true });
    }
    progress('verify', ++done, files.length);
  });

  return { checked: files.length, missing, corrupt };
}

// ---------------------------------------------------------------------------
// Başlatma ve onarım
// ---------------------------------------------------------------------------

/** Ortak başlangıç kontrolleri; hata varsa { error } döner. */
function precheck(versionId) {
  if (state.phase !== 'idle') return { error: 'busy' };
  if (!isValidVersionId(versionId)) return { error: 'invalidVersion' };
  return null;
}

/** GameError → { error, detail }; beklenmeyen hatalar loglanır. */
function toErrorResult(err) {
  if (err instanceof GameError) return { error: err.code, detail: err.message };
  console.error('[game]', err);
  log('error', `[Haku]: ${err?.stack ?? err}`);
  return { error: 'unknown', detail: String(err?.message ?? err) };
}

/** Oyun penceresi açıldığında ayardaki davranışı uygular. Geri alınması gerekiyorsa true döner. */
function applyLauncherBehavior(behavior) {
  const win = getWindow();
  if (!win || win.isDestroyed()) return false;
  switch (behavior) {
    case 'minimize':
      win.minimize();
      return true;
    case 'hide':
      win.hide();
      return true;
    case 'close':
      // Oyun bağımsız (detached) süreç olarak başlatıldığı için launcher kapanınca çalışmaya devam eder
      setTimeout(() => app.quit(), 500);
      return false;
    default:
      return false;
  }
}

function restoreWindow() {
  const win = getWindow();
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
}

function attachGameProcess(proc, client, settings, versionId) {
  gameProcess = proc;
  setPhase('running');
  log('info', `[Haku]: Minecraft ${versionId} started (PID ${proc.pid ?? '?'}).`);

  // Pencereyi oyun gerçekten ayağa kalkınca gizle/küçült: ilk çıktı geldiğinde ya da en geç 15 sn sonra.
  // (Java hemen çökerse launcher görünür kalır ve hata konsolda okunabilir.)
  let behaviorApplied = false;
  let windowChanged = false;
  const applyOnce = () => {
    if (behaviorApplied || gameProcess !== proc) return;
    behaviorApplied = true;
    windowChanged = applyLauncherBehavior(settings.launcherBehavior);
  };
  const fallback = setTimeout(applyOnce, 15000);
  client.once('data', () => setTimeout(applyOnce, 1500));

  let exited = false;
  const onExit = (code) => {
    if (exited) return;
    exited = true;
    clearTimeout(fallback);
    gameProcess = null;
    const crashed = code !== 0;
    log(crashed ? 'error' : 'info', `[Haku]: Minecraft exited (exit code ${code}).`);
    flushLogs();
    if (windowChanged || crashed) restoreWindow();
    send('game:exit', { versionId, code, crashed });
    setIdle();
  };

  proc.once('close', onExit);
  client.once('spawn-error', (err) => {
    log('error', `[Haku]: Could not start Java: ${err.message}`);
    onExit(-1);
  });
}

async function launchGame(versionId) {
  const blocked = precheck(versionId);
  if (blocked) return blocked;

  const settings = getGameSettings();
  const usernameError = validateUsername(settings.username);
  if (usernameError) return { error: 'invalidUsername', detail: usernameError };

  const root = gameRoot();
  log('info', `[Haku]: ─── Launching ${versionId} ───`);
  setPhase('preparing', { action: 'launch', versionId });

  try {
    progress('versionJson');
    const json = await ensureVersionJson(root, versionId);

    progress('java');
    const required = requiredJavaMajor(versionId, json);
    const java = await resolveJava(settings.javaPath, required);
    if (!java.ok) {
      log('error', `[Haku]: No suitable Java found (requires Java ${required}+, reason: ${java.reason}).`);
      setIdle();
      return { error: 'java', java };
    }
    log('info', `[Haku]: Using Java ${java.java.version}: ${java.java.path}`);

    const customArgs = parseJvmArgs(settings.jvmArgs);
    const options = {
      root,
      version: { number: versionId, type: json.type ?? 'release' },
      authorization: await Authenticator.getAuth(settings.username),
      memory: { max: `${settings.ramMb}M`, min: '1024M' },
      javaPath: java.java.path,
      window: { ...settings.resolution },
      ...(customArgs.length ? { customArgs } : {}),
      overrides: {
        maxSockets: 8,
        ...(settings.isolateVersions ? { gameDirectory: path.join(root, 'instances', versionId) } : {}),
      },
    };

    setPhase('downloading');
    const client = new HakuClient();
    const lastFailure = wireClient(client);
    const proc = await client.launch(options);
    flushProgress();

    if (!proc) {
      setIdle();
      return { error: 'launchFailed', detail: lastFailure() };
    }
    attachGameProcess(proc, client, settings, versionId);
    return { ok: true };
  } catch (err) {
    setIdle();
    return toErrorResult(err);
  }
}

async function repairGame(versionId) {
  const blocked = precheck(versionId);
  if (blocked) return blocked;

  const root = gameRoot();
  log('info', `[Haku]: ─── Verifying files for ${versionId} ───`);
  setPhase('preparing', { action: 'repair', versionId });

  try {
    progress('versionJson');
    const json = await ensureVersionJson(root, versionId, { refresh: true });

    setPhase('verifying');
    const before = await verifyVersionFiles(root, versionId, json, { deleteBad: true });
    // Native'ler her zaman yeniden çıkarılsın
    await fsp.rm(path.join(root, 'natives', versionId), { recursive: true, force: true });

    setPhase('downloading');
    const client = new DownloadOnlyClient();
    const lastFailure = wireClient(client);
    const result = await client.launch({
      root,
      version: { number: versionId, type: json.type ?? 'release' },
      authorization: await Authenticator.getAuth('Haku'),
      memory: { max: '2048M', min: '1024M' },
      overrides: { maxSockets: 8 },
    });
    flushProgress();
    if (!result) {
      setIdle();
      return { error: 'repairFailed', detail: lastFailure() };
    }

    // MCLC indirme hatalarını sessizce yutabildiği için sonucu tekrar doğrula
    setPhase('verifying');
    const after = await verifyVersionFiles(root, versionId, json, { deleteBad: false });
    setIdle();

    const remaining = after.missing + after.corrupt;
    log(remaining ? 'error' : 'info', `[Haku]: Repair finished: ${before.checked} files checked, ${before.missing + before.corrupt} replaced, ${remaining} still broken.`);
    if (remaining) return { error: 'repairIncomplete', checked: before.checked, remaining };
    return { ok: true, checked: before.checked, fixed: before.missing + before.corrupt };
  } catch (err) {
    setIdle();
    return toErrorResult(err);
  }
}

/** Başlatmadan önce arayüzde uyarı göstermek için Java kontrolü */
async function checkJavaFor(versionId) {
  if (!isValidVersionId(versionId)) return { error: 'invalidVersion' };
  const root = gameRoot();
  // İnternet yoksa JSON'u zorlamadan, diskteki ya da kurallara göre gereksinimle devam et
  const json = await ensureVersionJson(root, versionId).catch(() => null)
    ?? (await readJson(versionJsonPath(root, versionId)));
  const required = requiredJavaMajor(versionId, json);
  return resolveJava(getGameSettings().javaPath, required);
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

/**
 * @param {(event: Electron.IpcMainInvokeEvent) => Electron.BrowserWindow | null} trustedWindow
 * @param {() => Electron.BrowserWindow | null} windowGetter
 */
function registerGameIpc(trustedWindow, windowGetter) {
  getWindow = windowGetter;

  const guard = (handler) => async (event, ...args) => {
    if (!trustedWindow(event)) return { error: 'unauthorized' };
    try {
      return await handler(...args);
    } catch (err) {
      return toErrorResult(err);
    }
  };

  ipcMain.handle('game:getSettings', guard(() => ({ settings: getGameSettings(), gameDir: gameRoot() })));
  ipcMain.handle('game:updateSettings', guard((partial) => ({ settings: updateGameSettings(partial) })));

  ipcMain.handle(
    'game:fetchVersions',
    guard((opts) => listVersions(gameRoot(), getGameSettings(), { refresh: Boolean(opts?.refresh) })),
  );

  ipcMain.handle('game:checkJava', guard(checkJavaFor));
  ipcMain.handle('game:findJava', guard(async () => ({ installations: await findJavaInstallations() })));
  ipcMain.handle('game:chooseJava', async (event, rawLabels) => {
    const win = trustedWindow(event);
    if (!win) return { error: 'unauthorized' };
    const clean = (v) => (typeof v === 'string' ? v.slice(0, 80) : undefined);
    const result = await dialog.showOpenDialog(win, {
      title: clean(rawLabels?.title),
      buttonLabel: clean(rawLabels?.button),
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Java', extensions: ['exe'] }] : [],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const java = await probeJava(result.filePaths[0]);
    if (!java || !/^javaw?(\.exe)?$/i.test(path.basename(result.filePaths[0]))) return { error: 'notJava' };
    return { java, settings: updateGameSettings({ javaPath: java.path }) };
  });
  ipcMain.handle(
    'game:openJavaDownload',
    guard(async (major) => {
      const m = Number.isInteger(major) && major >= 8 && major <= 99 ? major : 21;
      await shell.openExternal(adoptiumUrl(m));
      return { ok: true };
    }),
  );
  ipcMain.handle(
    'game:openGameFolder',
    guard(async () => {
      await fsp.mkdir(gameRoot(), { recursive: true });
      const error = await shell.openPath(gameRoot());
      return error ? { error: 'openFailed', detail: error } : { ok: true };
    }),
  );

  ipcMain.handle('game:launch', guard(launchGame));
  ipcMain.handle('game:repair', guard(repairGame));

  ipcMain.handle('game:getState', guard(() => ({ ...state, running: state.phase === 'running', busy: state.phase !== 'idle' })));
  ipcMain.handle('game:getLogs', guard(() => ({ logs: logBuffer.slice() })));
  ipcMain.handle(
    'game:clearLogs',
    guard(() => {
      logBuffer.length = 0;
      return { ok: true };
    }),
  );
}

module.exports = { registerGameIpc, launchGame, repairGame, checkJavaFor };
