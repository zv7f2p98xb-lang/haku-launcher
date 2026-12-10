const store = require('../settings-store');

// ---------------------------------------------------------------------------
// Oynama süresi: haku-settings.json → "playtime"
//   { profiles: { <id>: { ms, sessions, lastPlayed } }, versions: { <id>: {...} }, totalMs }
//
// Profil ile başlatılan oyun profile, profilsiz (vanilla) başlatma sürüm kimliğine yazılır.
// Oyun açıkken süre her dakika kaydedilir; launcher beklenmedik kapanırsa en fazla bir dakika kaybolur.
// ---------------------------------------------------------------------------

const STORE_KEY = 'playtime';
const FLUSH_MS = 60 * 1000;
// Bunun altındaki oturumlar (hemen çöken oyun) oturum sayılmaz, süresi yine eklenir
const MIN_SESSION_MS = 30 * 1000;
const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 80;

function load() {
  const raw = store.get(STORE_KEY, null);
  const clean = (bucket) => {
    const out = {};
    if (bucket && typeof bucket === 'object') {
      for (const [id, e] of Object.entries(bucket)) {
        if (!isId(id) || !e || typeof e !== 'object') continue;
        out[id] = {
          ms: Math.max(0, Number(e.ms) || 0),
          sessions: Math.max(0, Math.floor(Number(e.sessions) || 0)),
          lastPlayed: Number(e.lastPlayed) || null,
        };
      }
    }
    return out;
  };
  return { profiles: clean(raw?.profiles), versions: clean(raw?.versions), totalMs: Math.max(0, Number(raw?.totalMs) || 0) };
}

function addTime(target, ms, { newSession = false, now = Date.now() } = {}) {
  if (ms <= 0 && !newSession) return;
  const data = load();
  const bucket = target.profileId ? data.profiles : data.versions;
  const id = target.profileId ?? target.versionId;
  if (!isId(id)) return;
  const entry = bucket[id] ?? { ms: 0, sessions: 0, lastPlayed: null };
  entry.ms += ms;
  if (newSession) entry.sessions += 1;
  entry.lastPlayed = now;
  bucket[id] = entry;
  data.totalMs += ms;
  store.set(STORE_KEY, data);
}

/**
 * Bir oyun oturumunu izler.
 * @returns {{ stop: () => { ms: number } }}
 */
function startSession(target, onChange) {
  const startedAt = Date.now();
  let lastFlush = startedAt;
  let counted = false;

  const flush = (final = false) => {
    const now = Date.now();
    const delta = now - lastFlush;
    lastFlush = now;
    // Oturum, ilk kez yeterince uzun sürdüğünde sayılır
    const newSession = !counted && now - startedAt >= MIN_SESSION_MS;
    if (newSession) counted = true;
    addTime(target, delta, { newSession, now });
    onChange?.(getPlaytime());
    return final ? { ms: now - startedAt } : null;
  };

  const timer = setInterval(() => flush(), FLUSH_MS);
  timer.unref?.();
  return {
    startedAt,
    stop() {
      clearInterval(timer);
      return flush(true);
    },
  };
}

function getPlaytime() {
  return load();
}

/** Profil silinince süresi de silinir */
function forgetProfile(id) {
  const data = load();
  if (!data.profiles[id]) return;
  delete data.profiles[id];
  store.set(STORE_KEY, data);
}

module.exports = { startSession, getPlaytime, forgetProfile, addTime };
