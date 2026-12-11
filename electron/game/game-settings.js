const { app } = require('electron');
const os = require('node:os');
const path = require('node:path');
const store = require('../settings-store');
const { PRESETS: JVM_PRESETS } = require('./jvm-presets');

/**
 * Oyunla ilgili ayarlar haku-settings.json içinde `game` anahtarı altında tutulur.
 * Renderer'dan gelen her değer burada doğrulanır; main süreci asla doğrulanmamış
 * bir değeri Minecraft'a geçirmez.
 */
const STORE_KEY = 'game';

const RAM_MIN_MB = 1024;
const RAM_MAX_MB = 32768;
const LAUNCHER_BEHAVIORS = ['keep', 'minimize', 'hide', 'close'];

/**
 * Bu bilgisayarda oyuna verilebilecek en fazla RAM. Windows ve launcher'a pay bırakılır
 * (≤ 8 GB'ta 2 GB, ≤ 16 GB'ta 3 GB, üstünde 4 GB); sonuç tam GB'a yuvarlanır, en az 2 GB.
 */
function systemMemory() {
  const totalMb = Math.floor(os.totalmem() / (1024 * 1024));
  const totalGb = totalMb / 1024;
  const reserveGb = totalGb <= 8 ? 2 : totalGb <= 16 ? 3 : 4;
  const maxGb = Math.max(2, Math.min(RAM_MAX_MB / 1024, Math.floor(totalGb - reserveGb)));
  return { totalMb, maxMb: maxGb * 1024 };
}

// Minecraft kullanıcı adı kuralları (SettingsView.jsx ile aynı): 3–16 karakter, harf, rakam ve alt çizgi
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

const DEFAULTS = Object.freeze({
  username: '',
  ramMb: 4096,
  javaPath: '', // boş = otomatik algıla
  autoJava: true, // uygun Java yoksa Adoptium'dan taşınabilir Java indir (runtimes/)
  jvmArgs: '',
  jvmPreset: 'none', // none | lowLatency | largeModpack | light (electron/game/jvm-presets.js)
  priorityBoost: false, // Windows: oyun süreci High öncelikte çalışır (electron/game/priority.js)
  resolution: Object.freeze({ width: 854, height: 480, fullscreen: false }),
  isolateVersions: false,
  showSnapshots: false,
  showOldVersions: false,
  launcherBehavior: 'minimize',
  showConsole: false,
  lowPowerMode: false,
  uiSounds: true,
  uiSoundVolume: 50, // 0–100
});

const clampInt = (value, min, max, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

/** Ham (kayıtlı ya da renderer'dan gelen) nesneyi güvenli, tam bir ayar nesnesine çevirir. */
function sanitize(raw, base = DEFAULTS) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const res = src.resolution && typeof src.resolution === 'object' ? src.resolution : {};

  const javaPath = typeof src.javaPath === 'string' ? src.javaPath.trim().slice(0, 1024) : base.javaPath;

  return {
    username: typeof src.username === 'string' ? src.username.replace(/\s/g, '').slice(0, 16) : base.username,
    // Bilgisayarın ayırabileceğinden fazlası asla kaydedilmez ve oyuna verilmez
    ramMb: Math.min(clampInt(src.ramMb, RAM_MIN_MB, RAM_MAX_MB, base.ramMb), systemMemory().maxMb),
    // Yalnızca mutlak yol ve java/javaw çalıştırılabilir dosyası kabul edilir
    javaPath: javaPath === '' || (path.isAbsolute(javaPath) && /^javaw?(\.exe)?$/i.test(path.basename(javaPath)))
      ? javaPath
      : base.javaPath,
    autoJava: bool(src.autoJava, base.autoJava),
    jvmPreset: JVM_PRESETS.includes(src.jvmPreset) ? src.jvmPreset : base.jvmPreset,
    priorityBoost: bool(src.priorityBoost, base.priorityBoost),
    jvmArgs: typeof src.jvmArgs === 'string' ? src.jvmArgs.slice(0, 2000) : base.jvmArgs,
    resolution: {
      width: clampInt(res.width, 320, 7680, base.resolution.width),
      height: clampInt(res.height, 240, 4320, base.resolution.height),
      fullscreen: bool(res.fullscreen, base.resolution.fullscreen),
    },
    isolateVersions: bool(src.isolateVersions, base.isolateVersions),
    showSnapshots: bool(src.showSnapshots, base.showSnapshots),
    showOldVersions: bool(src.showOldVersions, base.showOldVersions),
    launcherBehavior: LAUNCHER_BEHAVIORS.includes(src.launcherBehavior) ? src.launcherBehavior : base.launcherBehavior,
    showConsole: bool(src.showConsole, base.showConsole),
    lowPowerMode: bool(src.lowPowerMode, base.lowPowerMode),
    uiSounds: bool(src.uiSounds, base.uiSounds),
    uiSoundVolume: clampInt(src.uiSoundVolume, 0, 100, base.uiSoundVolume),
  };
}

function getGameSettings() {
  return sanitize(store.get(STORE_KEY), DEFAULTS);
}

// Kayıtlı RAM bu bilgisayar için fazlaysa düşürüldüğünü oturum boyunca hatırla (arayüz uyarısı için)
let ramAdjustment = null;

/**
 * Arayüz için ayarlar + bellek bilgisi. Kayıttaki RAM sınırı aşıyorsa düzeltilmiş değer dosyaya yazılır
 * ve { fromMb, toMb } döner; kullanıcı RAM'i değiştirene kadar uyarı gösterilebilsin.
 */
function getSettingsForUi() {
  const raw = store.get(STORE_KEY);
  const settings = sanitize(raw, DEFAULTS);
  const storedMb = Number(raw?.ramMb);
  if (Number.isFinite(storedMb) && storedMb > settings.ramMb) {
    ramAdjustment = { fromMb: storedMb, toMb: settings.ramMb };
    store.set(STORE_KEY, settings);
  }
  return { settings, memory: systemMemory(), ramAdjusted: ramAdjustment };
}

/** Kısmi güncelleme: yalnızca gönderilen alanlar değişir. */
function updateGameSettings(partial) {
  const current = getGameSettings();
  const patch = partial && typeof partial === 'object' ? partial : {};
  const merged = {
    ...current,
    ...patch,
    resolution: { ...current.resolution, ...(patch.resolution && typeof patch.resolution === 'object' ? patch.resolution : {}) },
  };
  const next = sanitize(merged, current);
  if ('ramMb' in patch) ramAdjustment = null;
  store.set(STORE_KEY, next);
  return next;
}

/** Geçersizse hata kodunu, geçerliyse null döndürür (kodlar renderer'daki çeviri anahtarlarıyla aynı). */
function validateUsername(name) {
  if (!name) return 'empty';
  if (name.length < 3) return 'tooShort';
  if (name.length > 16) return 'tooLong';
  if (!USERNAME_RE.test(name)) return 'invalidChars';
  return null;
}

/** "-XX:+UseG1GC  -Dfoo=bar" → ['-XX:+UseG1GC', '-Dfoo=bar'] */
function parseJvmArgs(text) {
  return String(text ?? '')
    .split(/\s+/)
    .map((a) => a.trim())
    .filter(Boolean)
    .slice(0, 64);
}

/** Ana oyun dizini: %APPDATA%\.haku-launcher */
function gameRoot() {
  return path.join(app.getPath('appData'), '.haku-launcher');
}

module.exports = {
  DEFAULTS,
  RAM_MIN_MB,
  RAM_MAX_MB,
  getGameSettings,
  getSettingsForUi,
  systemMemory,
  updateGameSettings,
  validateUsername,
  parseJvmArgs,
  gameRoot,
};
