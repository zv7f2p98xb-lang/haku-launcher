const { dialog, ipcMain, nativeImage, net } = require('electron');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { getClient, currentSession, isNetworkError } = require('./client');
const { getConfig } = require('./config');
const { sanitizeSharePack } = require('../game/share-pack');
const profiles = require('../game/profiles');

/**
 * Community: herkese açık sosyal akış (supabase/community.sql).
 * Gönderi türleri: discussion, question, showcase (görsel), mod (Haku paketi ya da .jar).
 * Görseller JPEG'e yeniden kodlanır (EXIF/konum bilgisi silinir). Jar dosyaları yüklenirken ve
 * indirilirken boyut, SHA-256 ve mod bilgisi (fabric.mod.json / mods.toml ...) kontrol edilir.
 */

const IMAGE_BUCKET = 'community-images';
const MOD_BUCKET = 'community-mods';
const KINDS = new Set(['discussion', 'question', 'showcase', 'mod']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG_RE = /^[a-z0-9][a-z0-9-]{0,19}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const PAGE = 20;
const COMMENT_PAGE = 100;
const MAX_IMAGES = 4;
const IMAGE_INPUT_MAX = 25 * 1024 * 1024;
const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
const IMAGE_MAX_SIDE = 1920;
const JAR_MAX_BYTES = 25 * 1024 * 1024;
const PENDING_TTL_MS = 30 * 60 * 1000;
const POST_COLUMNS = 'id, author_id, kind, title, body, tags, images, attachment, solved_comment_id, like_count, comment_count, hidden, created_at, edited_at';

const CODES = new Set([
  'notConfigured', 'notSignedIn', 'network', 'invalidInput', 'rateLimit', 'notSetUp', 'banned', 'notAuthor', 'notAdmin',
  'notFound', 'imageInvalid', 'imageTooLarge', 'tooManyImages', 'jarInvalid', 'jarTooLarge', 'verifyFailed', 'alreadyReported',
  'uploadExpired', 'noProfile', 'unknown',
]);

class CommunityError extends Error {
  constructor(code) {
    super(code);
    this.code = CODES.has(code) ? code : 'unknown';
  }
}
const fail = (code) => {
  throw new CommunityError(code);
};

function mapError(err) {
  if (err instanceof CommunityError) return err;
  if (!err) return new CommunityError('unknown');
  if (isNetworkError(err)) return new CommunityError('network');
  const msg = String(err.message ?? '');
  const code = String(err.code ?? '');
  if (/haku_rate_limit|rate limit/i.test(msg) || err.status === 429) return new CommunityError('rateLimit');
  if (/haku_banned/.test(msg)) return new CommunityError('banned');
  if (/haku_not_author/.test(msg)) return new CommunityError('notAuthor');
  if (/haku_not_admin/.test(msg)) return new CommunityError('notAdmin');
  if (/haku_not_found/.test(msg)) return new CommunityError('notFound');
  if (code === '23505') return new CommunityError('alreadyReported');
  // Tablo / bucket / fonksiyon yok: supabase/community.sql çalıştırılmamış
  if (code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || /bucket not found/i.test(msg)) return new CommunityError('notSetUp');
  // RLS reddi: çoğunlukla yasaklı kullanıcı
  if (code === '42501' || /row-level security/i.test(msg)) return new CommunityError('banned');
  if (code === '23514' || code === '22P02') return new CommunityError('invalidInput');
  console.error('[community]', code, msg);
  return new CommunityError('unknown');
}

const client = () => getClient() ?? fail('notConfigured');
async function me() {
  client();
  try {
    return (await currentSession())?.user?.id ?? fail('notSignedIn');
  } catch (err) {
    throw mapError(err);
  }
}
const run = async (promise) => {
  const { data, error } = await promise;
  if (error) throw mapError(error);
  return data;
};

// --- Girdi doğrulama ---
const uuid = (v) => (typeof v === 'string' && UUID_RE.test(v) ? v.toLowerCase() : fail('invalidInput'));
const stripControls = (s) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, '');
const text = (v, min, max, { multiline = false } = {}) => {
  if (typeof v !== 'string') fail('invalidInput');
  let s = stripControls(v);
  if (!multiline) s = s.replace(/\s+/g, ' ');
  s = s.trim();
  return s.length >= min && s.length <= max ? s : fail('invalidInput');
};
const tags = (v) => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 5) fail('invalidInput');
  const out = [...new Set(v.map((t) => (typeof t === 'string' ? t.trim().toLowerCase().replace(/^#/, '') : '')))];
  return out.every((t) => TAG_RE.test(t)) ? out : fail('invalidInput');
};

const publicUrl = (bucket, p) => `${getConfig().url}/storage/v1/object/public/${bucket}/${p.split('/').map(encodeURIComponent).join('/')}`;

// --- Kullanıcılar ---
async function usersById(ids) {
  const list = [...new Set(ids)].filter(Boolean);
  if (!list.length) return new Map();
  const rows = await run(client().from('haku_users').select('id, username, avatar_path').in('id', list));
  return new Map(rows.map((r) => [r.id, { id: r.id, username: r.username, avatarUrl: r.avatar_path ? publicUrl('avatars', r.avatar_path) : null }]));
}

let adminCache = { user: null, value: false, at: 0 };
async function isAdmin(uid) {
  if (adminCache.user === uid && Date.now() - adminCache.at < 5 * 60 * 1000) return adminCache.value;
  const { data } = await client().from('community_admins').select('user_id').eq('user_id', uid).maybeSingle();
  adminCache = { user: uid, value: Boolean(data), at: Date.now() };
  return adminCache.value;
}

// --- Ekler (başka kullanıcıdan geldiği için okurken de doğrulanır) ---
const cleanStr = (v, max) => (typeof v === 'string' ? stripControls(v).trim().slice(0, max) || null : null);
function sanitizeJar(raw) {
  if (!raw || raw.kind !== 'jar') return null;
  if (typeof raw.path !== 'string' || !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.jar$/.test(raw.path)) return null;
  if (!SHA_RE.test(raw.sha256 ?? '') || !Number.isSafeInteger(raw.size) || raw.size < 1 || raw.size > JAR_MAX_BYTES) return null;
  const loaders = Array.isArray(raw.loaders) ? raw.loaders.filter((l) => ['fabric', 'quilt', 'forge', 'neoforge'].includes(l)) : [];
  return {
    kind: 'jar',
    path: raw.path,
    sha256: raw.sha256,
    size: raw.size,
    fileName: cleanStr(raw.fileName, 80)?.replace(/[^A-Za-z0-9._+-]/g, '_') ?? 'mod.jar',
    modId: cleanStr(raw.modId, 64),
    modName: cleanStr(raw.modName, 80),
    modVersion: cleanStr(raw.modVersion, 40),
    loaders,
  };
}
function sanitizeAttachment(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.kind === 'jar') return sanitizeJar(raw);
  if (raw.kind === 'modpack') return sanitizeSharePack(raw);
  return null;
}

function toPost(row, users, uid, liked, admin) {
  const author = users.get(row.author_id) ?? { id: row.author_id, username: null, avatarUrl: null };
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    tags: row.tags ?? [],
    images: (row.images ?? []).map((p) => publicUrl(IMAGE_BUCKET, p)),
    attachment: sanitizeAttachment(row.attachment),
    solvedCommentId: row.solved_comment_id,
    likeCount: row.like_count,
    commentCount: row.comment_count,
    hidden: row.hidden,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    author,
    mine: row.author_id === uid,
    liked: liked.has(row.id),
    canModerate: admin,
  };
}

async function hydrate(rows, uid) {
  const c = client();
  const [users, likedRows, admin] = await Promise.all([
    usersById(rows.map((r) => r.author_id)),
    rows.length ? run(c.from('post_likes').select('post_id').eq('user_id', uid).in('post_id', rows.map((r) => r.id))) : [],
    isAdmin(uid),
  ]);
  const liked = new Set(likedRows.map((l) => l.post_id));
  return rows.map((r) => toPost(r, users, uid, liked, admin));
}

/**
 * Akış. opts: { kind, tag, query, authorId, before (ISO), sort: 'new'|'top' }
 * → { posts, hasMore, isAdmin, banned }
 */
async function listFeed(opts = {}) {
  const uid = await me();
  let q = client().from('posts').select(POST_COLUMNS);
  if (opts.kind != null) q = q.eq('kind', KINDS.has(opts.kind) ? opts.kind : fail('invalidInput'));
  if (opts.tag != null) q = q.contains('tags', [tags([opts.tag])[0]]);
  if (opts.authorId != null) q = q.eq('author_id', uuid(opts.authorId));
  if (opts.query != null && opts.query !== '') {
    const term = text(opts.query, 1, 60).replace(/[%_\\,()."']/g, ' ').trim();
    if (term) q = q.or(`title.ilike.%${term}%,body.ilike.%${term}%`);
  }
  if (opts.sort === 'top') {
    const offset = Number.isSafeInteger(opts.offset) && opts.offset >= 0 && opts.offset < 1000 ? opts.offset : 0;
    q = q.gte('created_at', new Date(Date.now() - 7 * 86400000).toISOString()).order('like_count', { ascending: false }).order('created_at', { ascending: false }).range(offset, offset + PAGE);
  } else {
    if (opts.before != null) {
      if (typeof opts.before !== 'string' || Number.isNaN(Date.parse(opts.before))) fail('invalidInput');
      q = q.lt('created_at', opts.before);
    }
    q = q.order('created_at', { ascending: false }).limit(PAGE + 1);
  }
  const rows = await run(q);
  const page = rows.slice(0, PAGE);
  const { data: ban } = await client().from('community_bans').select('user_id').eq('user_id', uid).maybeSingle();
  return { posts: await hydrate(page, uid), hasMore: rows.length > PAGE, isAdmin: await isAdmin(uid), banned: Boolean(ban) };
}

async function getPost(rawId) {
  const uid = await me();
  const row = (await run(client().from('posts').select(POST_COLUMNS).eq('id', uuid(rawId)).limit(1)))[0] ?? fail('notFound');
  return { post: (await hydrate([row], uid))[0] };
}

// --- Yüklemeler: önce seçilir (önizleme), gönderi paylaşılınca yüklenir ---
const pending = new Map(); // id → { uid, kind: 'image'|'jar', data, meta, expires }
function sweepPending() {
  const now = Date.now();
  for (const [id, p] of pending) if (p.expires < now) pending.delete(id);
}

function encodeImage(image) {
  let img = image;
  const { width, height } = img.getSize();
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height));
  if (scale < 1) img = img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' });
  for (const quality of [86, 76, 64, 50]) {
    const data = img.toJPEG(quality);
    if (data.length <= IMAGE_MAX_BYTES) return { data, size: img.getSize() };
  }
  return fail('imageTooLarge');
}

/** Görsel seç → [{ id, preview, width, height }] (en fazla 4) */
async function pickImages(win, already = 0) {
  const uid = await me();
  const room = MAX_IMAGES - (Number.isSafeInteger(already) ? Math.max(0, already) : 0);
  if (room <= 0) fail('tooManyImages');
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Add images',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  if (canceled || !filePaths?.length) return { canceled: true };
  if (filePaths.length > room) fail('tooManyImages');
  sweepPending();
  const images = [];
  for (const file of filePaths) {
    const stat = await fsp.stat(file).catch(() => null);
    if (!stat?.isFile()) fail('imageInvalid');
    if (stat.size > IMAGE_INPUT_MAX) fail('imageTooLarge');
    const image = nativeImage.createFromBuffer(await fsp.readFile(file));
    if (image.isEmpty()) fail('imageInvalid');
    const { data, size } = encodeImage(image);
    const id = crypto.randomUUID();
    pending.set(id, { uid, kind: 'image', data, expires: Date.now() + PENDING_TTL_MS });
    const thumb = nativeImage.createFromBuffer(data).resize({ width: 320, quality: 'good' });
    images.push({ id, preview: thumb.toDataURL(), width: size.width, height: size.height });
  }
  return { ok: true, images };
}

/** Jar içindeki mod bilgisini okur; mod değilse null */
function readJarInfo(buf) {
  let zip;
  try {
    zip = new AdmZip(buf);
  } catch {
    return null;
  }
  const read = (name) => {
    const e = zip.getEntry(name);
    if (!e || e.header.size > 512 * 1024) return null;
    try {
      return e.getData().toString('utf8');
    } catch {
      return null;
    }
  };
  const json = (name) => {
    try {
      const s = read(name);
      return s ? JSON.parse(s) : null;
    } catch {
      return null;
    }
  };
  const loaders = [];
  let info = {};
  const fabric = json('fabric.mod.json');
  if (fabric?.id) {
    loaders.push('fabric');
    info = { modId: fabric.id, modName: fabric.name, modVersion: fabric.version };
  }
  const quilt = json('quilt.mod.json')?.quilt_loader;
  if (quilt?.id) {
    loaders.push('quilt');
    info.modId ??= quilt.id;
    info.modName ??= quilt.metadata?.name;
    info.modVersion ??= quilt.version;
  }
  for (const [file, loader] of [['META-INF/mods.toml', 'forge'], ['META-INF/neoforge.mods.toml', 'neoforge']]) {
    const toml = read(file);
    if (!toml) continue;
    loaders.push(loader);
    const field = (k) => toml.match(new RegExp(`^\\s*${k}\\s*=\\s*"([^"\\n]{1,80})"`, 'm'))?.[1];
    info.modId ??= field('modId');
    info.modName ??= field('displayName');
    const v = field('version');
    if (v && !v.includes('${')) info.modVersion ??= v;
  }
  if (!loaders.length) return null;
  return {
    loaders: [...new Set(loaders)],
    modId: cleanStr(info.modId, 64),
    modName: cleanStr(info.modName, 80),
    modVersion: cleanStr(typeof info.modVersion === 'string' ? info.modVersion : null, 40),
  };
}

/** .jar seç → { id, fileName, size, sha256, modName, modVersion, loaders } */
async function pickJar(win) {
  const uid = await me();
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose a mod (.jar)',
    properties: ['openFile'],
    filters: [{ name: 'Minecraft mod', extensions: ['jar'] }],
  });
  if (canceled || !filePaths?.[0]) return { canceled: true };
  const stat = await fsp.stat(filePaths[0]).catch(() => null);
  if (!stat?.isFile()) fail('jarInvalid');
  if (stat.size > JAR_MAX_BYTES) fail('jarTooLarge');
  const data = await fsp.readFile(filePaths[0]);
  const info = readJarInfo(data) ?? fail('jarInvalid');
  sweepPending();
  const id = crypto.randomUUID();
  const meta = {
    fileName: path.basename(filePaths[0]).replace(/[^A-Za-z0-9._+-]/g, '_').slice(-80),
    size: data.length,
    sha256: crypto.createHash('sha256').update(data).digest('hex'),
    ...info,
  };
  pending.set(id, { uid, kind: 'jar', data, meta, expires: Date.now() + PENDING_TTL_MS });
  return { ok: true, jar: { id, ...meta } };
}

function discardUpload(id) {
  pending.delete(id);
  return { ok: true };
}

function takePending(id, uid, kind) {
  const p = pending.get(id);
  if (!p || p.uid !== uid || p.kind !== kind || p.expires < Date.now()) fail('uploadExpired');
  return p;
}

/**
 * input: { kind, title, body, tags, imageIds: [], jarId?, pack? (profiles.sharePack çıktısı) }
 */
async function createPost(input) {
  const uid = await me();
  const c = client();
  const kind = KINDS.has(input?.kind) ? input.kind : fail('invalidInput');
  const title = text(input.title, 3, 120);
  const body = input.body == null ? '' : text(input.body, 0, 5000, { multiline: true });
  const postTags = tags(input.tags);
  const imageIds = Array.isArray(input.imageIds) ? input.imageIds : [];
  if (imageIds.length > MAX_IMAGES) fail('tooManyImages');
  if (kind === 'showcase' && !imageIds.length) fail('invalidInput');

  const images = imageIds.map((id) => takePending(id, uid, 'image'));
  let jar = null;
  let pack = null;
  if (kind === 'mod') {
    if (input.jarId) jar = takePending(input.jarId, uid, 'jar');
    else pack = sanitizeSharePack(input.pack) ?? fail('invalidInput');
  }

  const uploaded = [];
  const cleanup = async () => {
    for (const [bucket, p] of uploaded) await c.storage.from(bucket).remove([p]).catch(() => {});
  };
  try {
    const imagePaths = [];
    for (const img of images) {
      const p = `${uid}/${crypto.randomUUID()}.jpg`;
      const { error } = await c.storage.from(IMAGE_BUCKET).upload(p, img.data, { contentType: 'image/jpeg', upsert: false, cacheControl: '3600' });
      if (error) throw mapError(error);
      uploaded.push([IMAGE_BUCKET, p]);
      imagePaths.push(p);
    }
    let attachment = pack;
    if (jar) {
      const p = `${uid}/${crypto.randomUUID()}.jar`;
      const { error } = await c.storage.from(MOD_BUCKET).upload(p, jar.data, /* Silinen/gizlenen mod CDN'de uzun süre kalmasın */ { contentType: 'application/java-archive', upsert: false, cacheControl: '60' });
      if (error) throw mapError(error);
      uploaded.push([MOD_BUCKET, p]);
      attachment = sanitizeJar({ kind: 'jar', path: p, ...jar.meta });
    }
    const row = await run(
      c.from('posts').insert({ kind, title, body, tags: postTags, images: imagePaths, attachment }).select(POST_COLUMNS).single(),
    );
    for (const id of imageIds) pending.delete(id);
    if (input.jarId) pending.delete(input.jarId);
    return { ok: true, post: (await hydrate([row], uid))[0] };
  } catch (err) {
    await cleanup();
    throw mapError(err);
  }
}

async function editPost(rawId, input) {
  await me();
  await run(
    client().rpc('edit_post', {
      p_post: uuid(rawId),
      p_title: text(input?.title, 3, 120),
      p_body: input?.body == null ? '' : text(input.body, 0, 5000, { multiline: true }),
      p_tags: tags(input?.tags),
    }),
  );
  return getPost(rawId);
}

/** Gönderiyi ve dosyalarını siler (yazar ya da yönetici) */
async function deletePost(rawId) {
  await me();
  const c = client();
  const id = uuid(rawId);
  const row = (await run(c.from('posts').select('images, attachment').eq('id', id).limit(1)))[0] ?? fail('notFound');
  const deleted = await run(c.from('posts').delete().eq('id', id).select('id'));
  if (!deleted.length) fail('notAuthor');
  if (row.images?.length) await c.storage.from(IMAGE_BUCKET).remove(row.images).catch(() => {});
  const jar = sanitizeJar(row.attachment);
  if (jar) await c.storage.from(MOD_BUCKET).remove([jar.path]).catch(() => {});
  return { ok: true };
}

async function setLike(rawId, like) {
  const uid = await me();
  const c = client();
  const id = uuid(rawId);
  if (like) {
    const { error } = await c.from('post_likes').insert({ post_id: id });
    if (error && error.code !== '23505') throw mapError(error);
  } else await run(c.from('post_likes').delete().eq('post_id', id).eq('user_id', uid));
  const row = (await run(c.from('posts').select('like_count').eq('id', id).limit(1)))[0];
  return { ok: true, liked: Boolean(like), likeCount: row?.like_count ?? 0 };
}

async function listComments(rawPostId) {
  const uid = await me();
  const rows = await run(
    client().from('post_comments').select('id, post_id, author_id, body, hidden, created_at').eq('post_id', uuid(rawPostId)).order('created_at').limit(COMMENT_PAGE),
  );
  const users = await usersById(rows.map((r) => r.author_id));
  const admin = await isAdmin(uid);
  return {
    comments: rows.map((r) => ({
      id: r.id,
      body: r.body,
      hidden: r.hidden,
      createdAt: r.created_at,
      author: users.get(r.author_id) ?? { id: r.author_id, username: null, avatarUrl: null },
      mine: r.author_id === uid,
      canModerate: admin,
    })),
  };
}

async function addComment(rawPostId, rawBody) {
  await me();
  const row = await run(
    client().from('post_comments').insert({ post_id: uuid(rawPostId), body: text(rawBody, 1, 2000, { multiline: true }) }).select('id').single(),
  );
  return { ok: true, id: row.id };
}

async function deleteComment(rawId) {
  await me();
  const deleted = await run(client().from('post_comments').delete().eq('id', uuid(rawId)).select('id'));
  if (!deleted.length) fail('notAuthor');
  return { ok: true };
}

async function setSolution(rawPostId, rawCommentId) {
  await me();
  await run(client().rpc('set_post_solution', { p_post: uuid(rawPostId), p_comment: rawCommentId == null ? null : uuid(rawCommentId) }));
  return { ok: true };
}

async function report(target, rawReason) {
  await me();
  const reason = text(rawReason, 1, 300);
  const row = target?.commentId ? { comment_id: uuid(target.commentId), reason } : { post_id: uuid(target?.postId), reason };
  const { error } = await client().from('post_reports').insert(row);
  if (error) throw mapError(error);
  return { ok: true };
}

// --- Engelleme ---
async function listBlocked() {
  const uid = await me();
  const rows = await run(client().from('user_blocks').select('blocked_id').eq('blocker_id', uid));
  const users = await usersById(rows.map((r) => r.blocked_id));
  return { users: rows.map((r) => users.get(r.blocked_id) ?? { id: r.blocked_id, username: null, avatarUrl: null }) };
}
async function setBlocked(rawUser, block) {
  const uid = await me();
  const other = uuid(rawUser);
  if (other === uid) fail('invalidInput');
  const c = client();
  if (block) {
    const { error } = await c.from('user_blocks').insert({ blocked_id: other });
    if (error && error.code !== '23505') throw mapError(error);
  } else await run(c.from('user_blocks').delete().eq('blocker_id', uid).eq('blocked_id', other));
  return { ok: true };
}

// --- Yönetici ---
async function adminReports() {
  const uid = await me();
  if (!(await isAdmin(uid))) fail('notAdmin');
  const rows = await run(client().rpc('admin_open_reports'));
  const users = await usersById(rows.flatMap((r) => [r.reporter_id, r.target_author]));
  return {
    reports: rows.map((r) => ({
      id: r.id,
      postId: r.post_id,
      commentId: r.comment_id,
      reason: r.reason,
      createdAt: r.created_at,
      reporter: users.get(r.reporter_id) ?? null,
      author: users.get(r.target_author) ?? null,
      title: r.target_title,
      excerpt: r.target_body,
      hidden: r.target_hidden,
      count: r.report_count,
    })),
  };
}
async function adminHide(target, hidden) {
  await me();
  await run(
    client().rpc('admin_set_hidden', {
      p_post: target?.postId ? uuid(target.postId) : null,
      p_comment: target?.commentId ? uuid(target.commentId) : null,
      p_hidden: Boolean(hidden),
    }),
  );
  return { ok: true };
}
async function adminResolve(rawId) {
  await me();
  await run(client().rpc('admin_resolve_report', { p_report: uuid(rawId) }));
  return { ok: true };
}
async function adminBan(rawUser, reason, ban) {
  await me();
  await run(client().rpc('admin_ban', { p_user: uuid(rawUser), p_reason: reason == null ? null : text(reason, 0, 300), p_ban: Boolean(ban) }));
  return { ok: true };
}

// --- Jar kurulumu: gönderideki modu seçilen profilin mods klasörüne indirir ---
async function installJar(rawPostId, rawProfileId) {
  await me();
  const row = (await run(client().from('posts').select('attachment').eq('id', uuid(rawPostId)).limit(1)))[0] ?? fail('notFound');
  const jar = sanitizeJar(row.attachment) ?? fail('jarInvalid');
  const profile = profiles.listProfiles().find((p) => p.id === rawProfileId) ?? fail('noProfile');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  let data;
  try {
    const res = await net.fetch(publicUrl(MOD_BUCKET, jar.path), { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) fail(res.status === 404 || res.status === 400 ? 'notFound' : 'network');
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > jar.size) fail('verifyFailed');
      chunks.push(Buffer.from(chunk));
    }
    data = Buffer.concat(chunks);
  } catch (err) {
    throw err instanceof CommunityError ? err : new CommunityError('network');
  } finally {
    clearTimeout(timer);
  }
  if (data.length !== jar.size || crypto.createHash('sha256').update(data).digest('hex') !== jar.sha256) fail('verifyFailed');
  if (!readJarInfo(data)) fail('jarInvalid');

  const modsDir = path.join(profile.gameDir, 'mods');
  await fsp.mkdir(modsDir, { recursive: true });
  const base = jar.fileName.toLowerCase().endsWith('.jar') ? jar.fileName.slice(0, -4) : jar.fileName;
  let name = `${base}.jar`;
  for (let i = 2; i < 100; i++) {
    const existing = await fsp.readFile(path.join(modsDir, name)).catch(() => null);
    if (!existing) break;
    if (crypto.createHash('sha256').update(existing).digest('hex') === jar.sha256) return { ok: true, fileName: name, alreadyInstalled: true };
    name = `${base}-${i}.jar`;
  }
  await fsp.writeFile(path.join(modsDir, name), data, { flag: 'wx' });
  return { ok: true, fileName: name, profileName: profile.name };
}

function registerCommunityIpc(trustedWindow) {
  const guard = (handler) => async (event, ...args) => {
    const win = trustedWindow(event);
    if (!win) return { error: 'unauthorized' };
    try {
      return await handler(win, ...args);
    } catch (err) {
      return { error: mapError(err).code };
    }
  };
  const h = (name, fn) => ipcMain.handle(`community:${name}`, guard(fn));
  h('feed', (w, opts) => listFeed(opts));
  h('post', (w, id) => getPost(id));
  h('pickImages', (w, already) => pickImages(w, already));
  h('pickJar', (w) => pickJar(w));
  h('discardUpload', (w, id) => discardUpload(id));
  h('create', (w, input) => createPost(input));
  h('edit', (w, id, input) => editPost(id, input));
  h('delete', (w, id) => deletePost(id));
  h('like', (w, id, like) => setLike(id, like));
  h('comments', (w, id) => listComments(id));
  h('comment', (w, id, body) => addComment(id, body));
  h('deleteComment', (w, id) => deleteComment(id));
  h('solve', (w, postId, commentId) => setSolution(postId, commentId));
  h('report', (w, target, reason) => report(target, reason));
  h('blocked', () => listBlocked());
  h('block', (w, userId, block) => setBlocked(userId, block));
  h('installJar', (w, postId, profileId) => installJar(postId, profileId));
  h('adminReports', () => adminReports());
  h('adminHide', (w, target, hidden) => adminHide(target, hidden));
  h('adminResolve', (w, id) => adminResolve(id));
  h('adminBan', (w, userId, reason, ban) => adminBan(userId, reason, ban));
}

module.exports = { registerCommunityIpc, sanitizeAttachment, readJarInfo };
