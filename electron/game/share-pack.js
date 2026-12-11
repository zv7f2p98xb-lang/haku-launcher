const { GameError, isValidVersionId } = require('./versions');
const { LOADERS, isLoaderVersion } = require('./profiles');
const { CONTENT_TYPES } = require('./modrinth');

/**
 * Arkadaşa mesajla gönderilen mod paketi: dosya değil, Modrinth kimliklerinden oluşan küçük bir liste.
 * {
 *   kind: 'modpack', v: 1, name, mcVersion, loader, loaderVersion,
 *   items: [{ projectId, versionId, type: 'mod'|'shader'|'resourcepack', title, dependency, requiredBy }]
 * }
 * Başka bir kullanıcıdan geldiği için hem gönderirken hem okurken buradan geçirilir; geçersiz alanlar atılır.
 */

const SHARE_VERSION = 1;
const MAX_ITEMS = 300;
// Modrinth kimlikleri 8 karakterlik base62
const isModrinthId = (v) => typeof v === 'string' && /^[A-Za-z0-9]{6,16}$/.test(v);

const cleanText = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, max) : '');

/** Güvenilmeyen girdiyi doğrular; paket kullanılamazsa null döner. */
function sanitizeSharePack(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.kind !== 'modpack' || raw.v !== SHARE_VERSION) return null;
  if (!isValidVersionId(raw.mcVersion) || !LOADERS.includes(raw.loader)) return null;
  const vanilla = raw.loader === 'vanilla';
  if (!vanilla && raw.loaderVersion != null && !isLoaderVersion(raw.loaderVersion)) return null;
  if (!Array.isArray(raw.items) || !raw.items.length || raw.items.length > MAX_ITEMS) return null;

  const seen = new Set();
  const items = [];
  for (const it of raw.items) {
    if (!it || !isModrinthId(it.projectId) || !isModrinthId(it.versionId) || !CONTENT_TYPES[it.type]) continue;
    if (seen.has(it.projectId)) continue;
    seen.add(it.projectId);
    items.push({
      projectId: it.projectId,
      versionId: it.versionId,
      type: it.type,
      title: cleanText(it.title, 80) || it.projectId,
      dependency: it.dependency === true,
      requiredBy: Array.isArray(it.requiredBy) ? it.requiredBy.slice(0, 50) : [],
    });
  }
  if (!items.length) return null;
  // Bağımlılık ilişkileri yalnızca paketteki projeler arasında tutulur
  for (const it of items) it.requiredBy = [...new Set(it.requiredBy.filter((r) => isModrinthId(r) && seen.has(r) && r !== it.projectId))];
  return {
    kind: 'modpack',
    v: SHARE_VERSION,
    name: cleanText(raw.name, 48) || 'Modpack',
    mcVersion: raw.mcVersion,
    loader: raw.loader,
    loaderVersion: vanilla ? null : raw.loaderVersion ?? null,
    items,
  };
}

/** Profilden paylaşılabilir paket (yalnızca Modrinth'ten tanınan içerik). */
function buildSharePack(profile, installedItems) {
  const items = installedItems
    .filter((it) => isModrinthId(it.projectId) && isModrinthId(it.versionId) && CONTENT_TYPES[it.type])
    .map((it) => ({ projectId: it.projectId, versionId: it.versionId, type: it.type, title: it.title, dependency: Boolean(it.dependency), requiredBy: it.requiredBy ?? [] }));
  if (!items.length) throw new GameError('nothingToShare');
  if (items.length > MAX_ITEMS) throw new GameError('shareTooLarge');
  const pack = sanitizeSharePack({
    kind: 'modpack',
    v: SHARE_VERSION,
    name: profile.name,
    mcVersion: profile.mcVersion,
    loader: profile.loader,
    loaderVersion: profile.loaderVersion,
    items,
  });
  if (!pack) throw new GameError('nothingToShare');
  return pack;
}

module.exports = { sanitizeSharePack, buildSharePack, isModrinthId, MAX_ITEMS };
