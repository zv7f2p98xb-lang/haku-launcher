const { app } = require('electron');
const path = require('node:path');
const store = require('../settings-store');

/**
 * Oyunla ilgili ayarlar haku-settings.json içinde `game` anahtarı altında tutulur.
 * Renderer'dan gelen her değer burada doğrulanır; main süreci asla doğrulanmamış
 * bir değeri Minecraft'a geçirmez.
 */
const STORE_KEY = 'game';

const RAM_MIN_MB = 1024;
const RAM_MAX_MB = 32768;
const LAUNCHER_BEHAVIORS = ['keep', 'minimize', 'hide', 'close'];

// Minecraft kullanıcı adı kuralları (SettingsView.jsx ile aynı): 3–16 karakter, harf, rakam ve alt çizgi
const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

const DEFAULTS = Object.freeze({
  username: '',
  ramMb: 4096,
  javaPath: '', // boş = otomatik algıla
  jvmArgs: '',
  resolution: Object.freeze({ width: 854, height: 480, fullscreen: false }),
  isolateVersions: false,
  showSnapshots: false,
  showOldVersions: false,
  launcherBehavior: 'minimize',
  showConsole: false,
  lowPowerMode: false,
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
    ramMb: clampInt(src.ramMb, RAM_MIN_MB, RAM_MAX_MB, base.ramMb),
    // Yalnızca mutlak yol ve java/javaw çalıştırılabilir dosyası kabul edilir
    javaPath: javaPath === '' || (path.isAbsolute(javaPath) && /^javaw?(\.exe)?$/i.test(path.basename(javaPath)))
      ? javaPath
      : base.javaPath,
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
  };
}

function getGameSettings() {
  return sanitize(store.get(STORE_KEY), DEFAULTS);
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
  updateGameSettings,
  validateUsername,
  parseJvmArgs,
  gameRoot,
};
