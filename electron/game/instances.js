const fsp = require('node:fs/promises');
const path = require('node:path');

const { gameRoot } = require('./game-settings');
const { GameError, isValidVersionId } = require('./versions');
const { listProfiles, getProfile, profileDir } = require('./profiles');

// ---------------------------------------------------------------------------
// Oyun klasörleri ("kapsam"): ekran görüntüsü, dünya ve çökme raporları bunların içinde.
//
//   'root'            → ortak oyun klasörü (.haku-launcher)
//   'profile-<id>'    → profiles/<id>
//   'version-<id>'    → instances/<id> (Ayarlar'da "her sürüme ayrı klasör" açıkken)
//
// Renderer yalnızca bu kısa kimliği gönderir; tam yol her zaman burada üretilir.
// ---------------------------------------------------------------------------

function scopeForLaunch({ profileId, versionId, isolated }) {
  if (profileId) return `profile-${profileId}`;
  if (isolated && versionId) return `version-${versionId}`;
  return 'root';
}

/** Kapsam kimliğini doğrulayıp oyun klasörünün tam yolunu döndürür. */
function resolveScope(scope) {
  if (scope === 'root') return gameRoot();
  if (typeof scope === 'string' && scope.startsWith('profile-')) {
    const profile = getProfile(scope.slice(8)); // yoksa hata fırlatır
    return profileDir(profile.id);
  }
  if (typeof scope === 'string' && scope.startsWith('version-')) {
    const id = scope.slice(8);
    if (!isValidVersionId(id)) throw new GameError('invalidScope');
    return path.join(gameRoot(), 'instances', id);
  }
  throw new GameError('invalidScope');
}

const exists = (p) =>
  fsp
    .stat(p)
    .then((s) => s.isDirectory())
    .catch(() => false);

/** Arayüzdeki klasör seçici için: ortak klasör, profiller ve diskte olan sürüm klasörleri */
async function listScopes() {
  const root = gameRoot();
  const scopes = [{ scope: 'root', kind: 'root', name: null }];
  for (const p of listProfiles()) {
    scopes.push({ scope: `profile-${p.id}`, kind: 'profile', name: p.name, mcVersion: p.mcVersion, loader: p.loader });
  }
  const instances = await fsp.readdir(path.join(root, 'instances')).catch(() => []);
  for (const id of instances.sort()) {
    if (isValidVersionId(id) && (await exists(path.join(root, 'instances', id)))) {
      scopes.push({ scope: `version-${id}`, kind: 'version', name: id });
    }
  }
  return scopes;
}

/** Klasör içindeki dosya adını güvenle birleştirir (alt klasör, "..", mutlak yol yok) */
function childPath(dir, name, { extensions } = {}) {
  if (typeof name !== 'string' || !name || name.length > 255 || name !== path.basename(name) || name.startsWith('.') || /[\u0000-\u001f<>:"|?*\\/]/.test(name)) {
    throw new GameError('invalidFileName');
  }
  if (extensions && !extensions.includes(path.extname(name).toLowerCase())) throw new GameError('invalidFileName');
  return path.join(dir, name);
}

module.exports = { scopeForLaunch, resolveScope, listScopes, childPath };
