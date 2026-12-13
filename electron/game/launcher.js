const { app, dialog, ipcMain, shell } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Client, Authenticator } = require('minecraft-launcher-core');
const { getLaunchAuth, listAccounts } = require('./accounts');
const { getServer, updateServer, parseAddress, formatAddress } = require('./servers');
const { analyzeCrash } = require('./crash');
const { startSession } = require('./playtime');
const { scopeForLaunch } = require('./instances');
const Handler = require('minecraft-launcher-core/components/handler');

const {
  getGameSettings,
  getSettingsForUi,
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
const runtimes = require('./runtimes');
const jvmPresets = require('./jvm-presets');
const { getProfile, profileDir, updateProfile, isProfileBusy } = require('./profiles');
const { installLoader, isLoaderInstalled, installerPath, installerVersionId } = require('./loaders');
const lanHost = require('./lan-host');
const activity = require('./activity');
const wardrobe = require('./wardrobe');
const priority = require('./priority');
const modrinth = require('./modrinth');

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

// MCLC, Forge'un "modern" olup olmadığını 1.x numarasından anlıyor; 26.x gibi yeni numaralar
// yanlışlıkla eski Forge sayılıyordu. 1. ile başlamayan her sürüm moderndir.
const originalIsModernForge = Handler.prototype.isModernForge;
Handler.prototype.isModernForge = function isModernForge(json) {
  if (json?.inheritsFrom && !String(json.inheritsFrom).startsWith('1.')) return true;
  return originalIsModernForge.call(this, json);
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
const state = { phase: 'idle', action: null, versionId: null, profileId: null };
/** @type {import('node:child_process').ChildProcess | null} */
let gameProcess = null;
// Açık oyunun klasörü (dünya yedeklemesi bu klasörde oyun açıkken engellenir)
let runningScope = null;
// Son çökmenin analizi (arayüz yeniden yüklense de kaybolmasın)
let lastCrash = null;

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
  setPhase('idle', { action: null, versionId: null, profileId: null });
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

/** stage: versionJson | java | loader | verify | jar | natives | libraries | assetIndex | assets | assetsCopy | launching */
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
  client.on('data', (data) => {
    log('game', data);
    lanHost.feed(data);
    activity.feed(data);
  });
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

/**
 * Windows'ta NightConfig (Forge / NeoForge / Forge Config API Port) atomik config yazarken
 * (*.toml.new.tmp -> *.toml) antivirus/Defender kilidi yüzünden AccessDeniedException atıp
 * yarım kalan .new.tmp dosyasını bırakabiliyor. Başlatmadan önce (ve yeniden deneme öncesi)
 * dolu .new.tmp dosyalarını asıl config dosyasının yerine güvenle taşırız.
 */
async function recoverPendingAtomicConfigs(gameDir) {
  const configRoot = path.join(gameDir, 'config');
  let recovered = 0;

  async function scan(dir, depth) {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 2) await scan(full, depth + 1);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.new.tmp')) continue;
      const target = full.slice(0, -'.new.tmp'.length);
      if (!target) continue;
      const stat = await fsp.stat(full).catch(() => null);
      if (!stat || stat.size === 0) {
        await fsp.rm(full, { force: true }).catch(() => {});
        continue;
      }
      await fsp.chmod(target, 0o666).catch(() => {});
      let moved = false;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          await fsp.rename(full, target);
          moved = true;
          break;
        } catch (err) {
          if (attempt < 3 && (err?.code === 'EPERM' || err?.code === 'EACCES' || err?.code === 'EBUSY')) {
            await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
            continue;
          }
          // Bazı Windows kilitlerinde rename yerine üzerine kopyalayıp .new.tmp silmek çalışır
          try {
            await fsp.copyFile(full, target);
            await fsp.rm(full, { force: true }).catch(() => {});
            moved = true;
          } catch {
            // Dosya hâlâ kalıcı olarak kilitliyse oyun normal akışta raporlasın
          }
          break;
        }
      }
      if (moved) {
        recovered++;
        log('info', `[Haku]: Recovered pending config file: ${path.relative(gameDir, target)}`);
      }
    }
  }

  await scan(configRoot, 0);
  return recovered;
}

const FORGE_FIRST_PATCH_RE = /Could not find net\/minecraft\/client\/Minecraft\.class in classloader SecureModuleClassLoader/i;
const NIGHTCONFIG_ATOMIC_DENIED_RE =
  /(?:WritingException:\s*Failed to write \(REPLACE_ATOMIC\) the config to:|java\.nio\.file\.AccessDeniedException:[^\n]*\.new\.tmp)/i;

function cloneLaunchOptions(options) {
  return {
    ...options,
    version: options.version ? { ...options.version } : options.version,
    memory: options.memory ? { ...options.memory } : options.memory,
    window: options.window ? { ...options.window } : options.window,
    overrides: options.overrides ? { ...options.overrides } : {},
    ...(options.customArgs ? { customArgs: [...options.customArgs] } : {}),
    ...(options.customLaunchArgs ? { customLaunchArgs: [...options.customLaunchArgs] } : {}),
  };
}

function attachGameProcess(proc, client, settings, versionId, profileId, gameDir, scope, hostCtx, retryCtx = null) {
  gameProcess = proc;
  lanHost.start(hostCtx);
  activity.start(hostCtx);
  runningScope = scope;
  lastCrash = null;
  // Oynama süresi: profil varsa profile, yoksa sürüme yazılır
  const session = startSession({ profileId, versionId }, (playtime) => send('playtime:update', playtime));
  setPhase('running');
  log('info', `[Haku]: Minecraft ${versionId} started (PID ${proc.pid ?? '?'}).`);
  if (settings.priorityBoost) priority.setGamePriority(proc.pid, true, log);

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
  const finishExit = (code, ms, crashed, sessionLogs) => {
    log(crashed ? 'error' : 'info', `[Haku]: Minecraft exited (exit code ${code}).`);
    flushLogs();
    if (windowChanged || crashed) restoreWindow();
    send('game:exit', { versionId, profileId, scope, code, crashed, playedMs: ms });
    setIdle();

    if (crashed) {
      // Bu oturumun logları (tampon taştıysa elde kalanlar) + crash-reports + hs_err
      analyzeCrash({ gameDir, startedAt: session.startedAt, logs: sessionLogs, code })
        .then((analysis) => {
          lastCrash = { ...analysis, versionId, profileId, scope, gameDir };
          log('info', `[Haku]: Crash analysis: ${analysis.reason}`);
          send('game:crashAnalysis', lastCrash);
        })
        .catch((err) => log('error', `[Haku]: Crash analysis failed: ${err.message}`));
    }
  };

  const onExit = async (code) => {
    if (exited) return;
    exited = true;
    clearTimeout(fallback);
    gameProcess = null;
    runningScope = null;
    lanHost.stop();
    activity.stop();
    const { ms } = session.stop();
    const crashed = code !== 0;
    const sessionLogs = logBuffer.filter((entry) => entry.time >= session.startedAt);

    if (crashed && retryCtx) {
      const logText = sessionLogs.map((entry) => entry.text).join('\n');
      const isForgeLike = hostCtx.loader === 'forge' || hostCtx.loader === 'neoforge';

      // 1) Modern Forge (1.20.4+ / 1.21.x) ilk açılışta client jar'ı JVM başladıktan sonra üretiyor;
      //    SecureModuleClassLoader o JVM'de jar'ı göremediği için 1 kez otomatik yeniden başlatıyoruz.
      if (isForgeLike && retryCtx.forgeRetries < 1 && FORGE_FIRST_PATCH_RE.test(logText)) {
        log('info', '[Haku]: Forge finished preparing the client jar; restarting Minecraft automatically…');
        flushLogs();
        const res = await spawnClient(retryCtx.options, settings, versionId, profileId, hostCtx, {
          ...retryCtx,
          forgeRetries: retryCtx.forgeRetries + 1,
        });
        if (res?.ok) return;
      }

      // 2) Windows'ta NightConfig (REPLACE_ATOMIC) geçici Defender/dosya kilidine takıldıysa
      //    .new.tmp dosyasını asıl config'e taşıyıp otomatik yeniden dene.
      if (process.platform === 'win32' && retryCtx.configRetries < 3 && NIGHTCONFIG_ATOMIC_DENIED_RE.test(logText)) {
        log('info', '[Haku]: Windows temporarily locked a mod config file; recovering and restarting automatically…');
        flushLogs();
        await new Promise((r) => setTimeout(r, 700));
        await recoverPendingAtomicConfigs(gameDir);
        const res = await spawnClient(retryCtx.options, settings, versionId, profileId, hostCtx, {
          ...retryCtx,
          configRetries: retryCtx.configRetries + 1,
        });
        if (res?.ok) return;
      }
    }

    finishExit(code, ms, crashed, sessionLogs);
  };

  proc.once('close', onExit);
  client.once('spawn-error', (err) => {
    log('error', `[Haku]: Could not start Java: ${err.message}`);
    onExit(-1);
  });
}

/** Java'yı bulur; uygun değilse { error: 'java' } sonucu döner. */
async function pickJava(settings, mcVersion, json) {
  progress('java');
  const required = requiredJavaMajor(mcVersion, json);
  let java = await resolveJava(settings.javaPath, required);
  // Elle seçilmiş Java'ya dokunulmaz; otomatik algılamada uygun yoksa taşınabilir Java indirilir
  if (!java.ok && !settings.javaPath && settings.autoJava) {
    const major = runtimes.runtimeMajorFor(required);
    log('info', `[Haku]: No suitable Java found; downloading Java ${major} (Eclipse Temurin)…`);
    progress('javaDownload');
    try {
      const installed = await runtimes.installRuntime(major, { onProgress: (received, total) => progress('javaDownload', received, total) });
      log('info', `[Haku]: Installed Java ${installed.version} to ${installed.dir}`);
      progress('java');
      java = await resolveJava('', required);
    } catch (err) {
      log('error', `[Haku]: Java download failed: ${err?.message ?? err}`);
      return { error: 'java', java: { ...java, downloadFailed: err?.code ?? 'unknown' } };
    }
  }
  if (!java.ok) {
    log('error', `[Haku]: No suitable Java found (requires Java ${required}+, reason: ${java.reason}).`);
    return { error: 'java', java };
  }
  log('info', `[Haku]: Using Java ${java.java.version}: ${java.java.path}`);
  return { java };
}

function baseOptions(root, settings, java, json, mcVersion) {
  const jvm = jvmPresets.buildJvmArgs(settings.jvmPreset, parseJvmArgs(settings.jvmArgs), { javaMajor: java.java.major, ramMb: settings.ramMb });
  if (jvm.applied) log('info', `[Haku]: JVM profile: ${jvm.applied.preset} (${jvm.applied.gc}, ${jvm.applied.count} flags, Java ${java.java.major})`);
  else if (jvm.skipped === 'customGc') log('info', '[Haku]: JVM profile skipped: your JVM arguments already choose a garbage collector.');
  const customArgs = jvm.args;
  return {
    root,
    version: { number: mcVersion, type: json.type ?? 'release' },
    memory: { max: `${settings.ramMb}M`, min: '1024M' },
    javaPath: java.java.path,
    window: { ...settings.resolution },
    ...(customArgs.length ? { customArgs } : {}),
    overrides: { maxSockets: 8 },
  };
}

/** MCLC'yi çalıştırır ve oyun sürecini izlemeye alır. */
/** Etkin hesap Microsoft ise oturumu (gerekirse yenileyerek), değilse offline kullanıcıyı verir */
async function resolveAuth(settings) {
  const msAuth = await getLaunchAuth();
  if (msAuth) {
    log('info', `[Haku]: Signing in as ${msAuth.name} (Microsoft)`);
    return msAuth;
  }
  return Authenticator.getAuth(settings.username);
}

/** Hesap kontrolü: Microsoft hesabı etkinse offline kullanıcı adı gerekmez */
function accountError(settings) {
  if (listAccounts().active !== 'offline') return null;
  const usernameError = validateUsername(settings.username);
  return usernameError ? { error: 'invalidUsername', detail: usernameError } : null;
}

// Quick Play (doğrudan sunucuya bağlanma) 23w14a / 1.20'de geldi; öncesinde --server/--port
function supportsQuickPlay(mcVersion) {
  const m = /^(\d+)\.(\d+)/.exec(mcVersion);
  if (!m) return /^\d{2}w\d{2}[a-z]$/.test(mcVersion) && mcVersion >= '23w14a';
  const [major, minor] = [Number(m[1]), Number(m[2])];
  return major > 1 || minor >= 20;
}

/**
 * launch seçeneklerinden MCLC quickPlay alanını üretir: kayıtlı sunucu (serverId) ya da
 * arkadaşın e4mc ile açtığı dünya (friendWorld: { address, name }) ya da gruptaki sunucu duyurusu (serverAddress: { address, name }).
 */
function quickPlayFor({ serverId = null, friendWorld = null, serverAddress = null } = {}, mcVersion) {
  // Grup duyurusundaki sunucu: kayıtlı listede olmayabilir, adres burada yeniden doğrulanır
  if (serverAddress != null) {
    const parsed = parseAddress(serverAddress.address);
    if (!parsed) throw new GameError('invalidServerAddress');
    const address = formatAddress(parsed);
    const rawName = typeof serverAddress.name === 'string' ? serverAddress.name.replace(/[ --​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, 48) : '';
    const server = { id: null, name: rawName || address, address };
    if (supportsQuickPlay(mcVersion)) return { server, quickPlay: { type: 'multiplayer', identifier: address } };
    return { server, quickPlay: { type: 'legacy', identifier: `${parsed.host}:${parsed.port ?? 25565}` } };
  }
  if (friendWorld != null) {
    const address = typeof friendWorld.address === 'string' ? friendWorld.address.toLowerCase() : '';
    if (!lanHost.isE4mcAddress(address)) throw new GameError('invalidServerAddress');
    const name = typeof friendWorld.name === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(friendWorld.name) ? `@${friendWorld.name}` : address;
    const server = { id: null, name, address };
    if (supportsQuickPlay(mcVersion)) return { server, quickPlay: { type: 'multiplayer', identifier: address } };
    return { server, quickPlay: { type: 'legacy', identifier: `${address}:25565` } };
  }
  if (serverId == null) return null;
  const server = getServer(serverId);
  const parsed = parseAddress(server.address);
  if (supportsQuickPlay(mcVersion)) return { server, quickPlay: { type: 'multiplayer', identifier: formatAddress(parsed) } };
  // Eski sürümler: --server <host> --port <port>
  return { server, quickPlay: { type: 'legacy', identifier: `${parsed.host}:${parsed.port ?? 25565}` } };
}

/** Profile bağlı dolap skinini Microsoft hesabına giydirir. Hata oyunu durdurmaz. */
async function applyWardrobeSkin(profileId, auth) {
  if (auth?.meta?.type !== 'msa' || !wardrobe.skinFor(profileId)) return;
  progress('skin');
  try {
    const res = await Promise.race([
      wardrobe.applyForLaunch(profileId, auth.uuid),
      new Promise((_, reject) => setTimeout(() => reject(new GameError('offline', 'timeout')), 25000)),
    ]);
    if (res.status === 'applied') log('info', `[Haku]: Skin changed to "${res.name}"`);
    else if (res.status === 'unchanged') log('info', `[Haku]: Skin "${res.name}" is already on`);
  } catch (err) {
    log('warn', `[Haku]: Couldn't change skin (${err?.code ?? err?.message ?? err}); launching with the current one.`);
  }
}

async function spawnClient(options, settings, versionId, profileId, hostCtx, retryCtx) {
  setPhase('downloading');
  const client = new HakuClient();
  const lastFailure = wireClient(client);
  const proc = await client.launch(cloneLaunchOptions(options));
  flushProgress();

  if (!proc) {
    setIdle();
    return { error: 'launchFailed', detail: lastFailure() };
  }
  const gameDir = options.overrides.gameDirectory ?? options.root;
  const scope = scopeForLaunch({ profileId, versionId, isolated: Boolean(options.overrides.gameDirectory) && !profileId });
  attachGameProcess(proc, client, settings, versionId, profileId, gameDir, scope, hostCtx, retryCtx);
  return { ok: true };
}

async function runClient(options, settings, versionId, profileId, join = null, hostCtx = null) {
  options.authorization = await resolveAuth(settings);
  await applyWardrobeSkin(profileId, options.authorization);
  if (join) {
    options.quickPlay = join.quickPlay;
    log('info', `[Haku]: Joining ${join.server.name} (${join.server.address})`);
    if (join.server.id != null) updateServer(join.server.id, { lastJoined: Date.now() });
  }
  const gameDir = options.overrides.gameDirectory ?? options.root;
  await recoverPendingAtomicConfigs(gameDir);
  const resolvedHostCtx = hostCtx ?? { profileId, profileName: null, mcVersion: versionId, loader: 'vanilla' };
  const retryCtx = { options: cloneLaunchOptions(options), forgeRetries: 0, configRetries: 0 };
  return spawnClient(options, settings, versionId, profileId, resolvedHostCtx, retryCtx);
}

/** Sürüm seçiciden doğrudan (profilsiz, vanilla) başlatma */
async function launchGame(versionId, launchOptions = {}) {
  const blocked = precheck(versionId);
  if (blocked) return blocked;

  const settings = getGameSettings();
  const authBlocked = accountError(settings);
  if (authBlocked) return authBlocked;
  let join;
  try {
    join = quickPlayFor(launchOptions ?? {}, versionId);
  } catch (err) {
    return toErrorResult(err);
  }

  const root = gameRoot();
  log('info', `[Haku]: ─── Launching ${versionId} ───`);
  setPhase('preparing', { action: 'launch', versionId });

  try {
    progress('versionJson');
    const json = await ensureVersionJson(root, versionId);
    // Java sorununda ayrıntı (java: { reason, required, java }) arayüzdeki karta aynen gitmeli
    const { java, error } = await pickJava(settings, versionId, json);
    if (error) {
      setIdle();
      return { error, java };
    }

    const options = baseOptions(root, settings, java, json, versionId);
    if (settings.isolateVersions) options.overrides.gameDirectory = path.join(root, 'instances', versionId);
    return await runClient(options, settings, versionId, null, join);
  } catch (err) {
    setIdle();
    return toErrorResult(err);
  }
}

/**
 * Arkadaşlarla oynama: modlu profillere e4mc eklenir (Open to LAN dünyayı internete açar ve adresi
 * Haku arkadaşlara ilan eder). e4mc'nin bu sürüm/loader için sürümü yoksa (ör. Forge 1.21+) aynı
 * altyapıyı kullanan e4all denenir. En iyi çaba: ağ yoksa ya da ikisi de yoksa oyun yine açılır.
 */
async function ensureE4mc(profile, gameDir) {
  if (!lanHost.MOD_LOADERS.has(profile.loader)) return;
  const target = { mcVersion: profile.mcVersion, loader: profile.loader, gameDir };
  let lastError = null;
  try {
    const items = await modrinth.installedItems(gameDir);
    if (items.some((item) => lanHost.HOST_MOD_IDS.includes(item.projectId))) return;
    progress('friends');
    for (const projectId of lanHost.HOST_MOD_IDS) {
      try {
        const res = await modrinth.installProject(target, projectId, {});
        if (res.installed.length) log('info', `[Haku]: Added ${res.installed.map((i) => i.title).join(', ')} so friends can join your LAN worlds.`);
        return;
      } catch (err) {
        lastError = err;
        // Yalnızca "bu sürüm için yok" durumunda sıradakine geç; ağ hatasında boşuna deneme
        if (err?.code !== 'noCompatibleVersion') break;
      }
    }
  } catch (err) {
    lastError = err;
  }
  log('info', `[Haku]: No world-sharing mod added for ${profile.loader} ${profile.mcVersion} (${lastError?.code ?? lastError?.message ?? lastError}); friends won't be able to join over the internet.`);
}

/** Profili (vanilla / Fabric / Quilt / Forge / NeoForge) kendi oyun klasöründe başlatır. */
async function launchProfile(profileId, launchOptions = {}) {
  if (state.phase !== 'idle') return { error: 'busy' };
  const profile = getProfile(profileId);
  if (isProfileBusy(profileId)) return { error: 'profileBusy' };

  const settings = getGameSettings();
  const authBlocked = accountError(settings);
  if (authBlocked) return authBlocked;
  let join;
  try {
    join = quickPlayFor(launchOptions ?? {}, profile.mcVersion);
  } catch (err) {
    return toErrorResult(err);
  }

  const root = gameRoot();
  const mc = profile.mcVersion;
  const loaderLabel = profile.loader === 'vanilla' ? '' : ` + ${profile.loader} ${profile.loaderVersion}`;
  log('info', `[Haku]: ─── Launching profile "${profile.name}" (${mc}${loaderLabel}) ───`);
  setPhase('preparing', { action: 'launch', versionId: mc, profileId });

  try {
    progress('versionJson');
    const json = await ensureVersionJson(root, mc);
    // Java sorununda ayrıntı (java: { reason, required, java }) arayüzdeki karta aynen gitmeli
    const { java, error } = await pickJava(settings, mc, json);
    if (error) {
      setIdle();
      return { error, java };
    }

    // Loader dosyaları silinmişse (ya da profil başka bilgisayardan geldiyse) yeniden kur
    let current = profile;
    if (!(await isLoaderInstalled(root, profile))) {
      progress('loader');
      log('info', `[Haku]: Installing ${profile.loader} ${profile.loaderVersion}…`);
      const installed = await installLoader(root, profile.loader, mc, profile.loaderVersion, {
        onProgress: (received, total) => progress('loader', received, total),
      });
      if (installed.versionId && (profile.loader === 'fabric' || profile.loader === 'quilt')) {
        current = updateProfile(profileId, { versionId: installed.versionId });
      }
    }

    const options = baseOptions(root, settings, java, json, mc);
    options.overrides.gameDirectory = profileDir(profileId);
    await fsp.mkdir(options.overrides.gameDirectory, { recursive: true });

    if (current.loader === 'fabric' || current.loader === 'quilt') {
      options.version.custom = current.versionId;
      // MCLC özel sürümde vanilla JSON'u yanlış klasörde arıyor; doğru dosyayı gösteriyoruz
      options.overrides.versionJson = versionJsonPath(root, mc);
    } else if (current.loader === 'forge' || current.loader === 'neoforge') {
      const installer = installerPath(root, current.loader, current.loaderVersion);
      options.forge = installer;
      options.overrides.url = { mavenForge: 'https://maven.minecraftforge.net/' };
      // MCLC ürettiği Forge JSON'unu yalnızca Minecraft sürümüne göre saklıyor; aynı sürümde
      // farklı bir Forge/NeoForge kullanan profil eski JSON'u almasın
      const cached = path.join(root, 'forge', mc, 'version.json');
      const cachedJson = await readJson(cached);
      if (cachedJson && cachedJson.id !== installerVersionId(installer)) await fsp.rm(cached, { force: true });
    }

    await ensureE4mc(current, options.overrides.gameDirectory);
    updateProfile(profileId, { lastPlayed: Date.now() });
    const hostCtx = { profileId, profileName: current.name, mcVersion: mc, loader: current.loader };
    return await runClient(options, settings, mc, profileId, join, hostCtx);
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

  ipcMain.handle('game:getSettings', guard(() => ({ ...getSettingsForUi(), gameDir: gameRoot() })));
  ipcMain.handle(
    'game:updateSettings',
    guard((partial) => {
      const before = getGameSettings().priorityBoost;
      const settings = updateGameSettings(partial);
      // Oyun açıkken anahtar değişirse hemen uygula (kapatınca Normal'e döner)
      if (gameProcess?.pid && before !== settings.priorityBoost) priority.setGamePriority(gameProcess.pid, settings.priorityBoost, log);
      return { settings };
    }),
  );
  ipcMain.handle('game:prioritySupported', guard(() => ({ supported: priority.supported })));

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
  // Haku'nun yönettiği taşınabilir Java'lar (runtimes/)
  ipcMain.handle(
    'game:installJava',
    guard(async (required) => {
      const major = runtimes.runtimeMajorFor(Number.isInteger(required) && required >= 8 && required <= 99 ? required : 21);
      let last = 0;
      const installed = await runtimes.installRuntime(major, {
        onProgress: (received, total) => {
          const now = Date.now();
          if (now - last < 100 && received < total) return;
          last = now;
          send('game:javaProgress', { major, received, total });
        },
      });
      log('info', `[Haku]: Installed Java ${installed.version} to ${installed.dir}`);
      return { ok: true, major, version: installed.version, path: installed.javaPath };
    }),
  );
  // JVM profilleri: seçili Java (elle seçilmişse) ve RAM'e göre bayrak önizlemesi
  ipcMain.handle(
    'game:jvmPresets',
    guard(async () => {
      const settings = getGameSettings();
      const custom = settings.javaPath ? await probeJava(settings.javaPath) : null;
      const javaMajor = custom?.major ?? 21;
      const ctx = { javaMajor, ramMb: settings.ramMb };
      const customGc = jvmPresets.buildJvmArgs('light', parseJvmArgs(settings.jvmArgs), ctx).skipped === 'customGc';
      return {
        javaMajor,
        javaAuto: !custom,
        ramMb: settings.ramMb,
        customGc,
        recommended: jvmPresets.recommendedPreset(ctx),
        presets: jvmPresets.PRESETS.filter((p) => p !== 'none').map((id) => ({ id, ...jvmPresets.presetArgs(id, ctx) })),
      };
    }),
  );
  ipcMain.handle('game:listRuntimes', guard(async () => ({ runtimes: await runtimes.listManagedRuntimes() })));
  ipcMain.handle(
    'game:removeJava',
    guard(async (major) => {
      // Oyun açıkken o Java kullanılıyor olabilir
      if (state.phase !== 'idle') return { error: 'busy' };
      const result = await runtimes.removeRuntime(major);
      // Elle seçilmiş Java buysa otomatik algılamaya dön
      const dir = path.join(runtimes.runtimesDir(), `temurin-${major}`).toLowerCase() + path.sep;
      if (getGameSettings().javaPath.toLowerCase().startsWith(dir)) updateGameSettings({ javaPath: '' });
      return result;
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
  ipcMain.handle('game:launchProfile', guard(launchProfile));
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

/** İçerik işlemleri (mod kaldırma, profil silme) bu profilin oyunu açıkken yapılmasın diye */
const getGameState = () => ({ ...state, scope: runningScope });
const getLastCrash = () => lastCrash;

module.exports = { getLastCrash, supportsQuickPlay, registerGameIpc, launchGame, launchProfile, repairGame, checkJavaFor, getGameState };
