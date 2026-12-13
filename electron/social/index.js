const { app, dialog, ipcMain, nativeImage } = require('electron');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');

const { getClient, currentSession, resetRestore, isNetworkError } = require('./client');
const { getConfig } = require('./config');
const sessionStore = require('./session-store');
const { sanitizeSharePack, buildWorldPack, sanitizeWorldPack } = require('../game/share-pack');
const modrinth = require('../game/modrinth');
const worldFiles = require('../game/world-files');
const lanHost = require('../game/lan-host');
const activity = require('../game/activity');
const store = require('../settings-store');
const servers = require('../game/servers');
const profiles = require('../game/profiles');

// ---------------------------------------------------------------------------
// Haku hesabı (e-posta + şifre + benzersiz kullanıcı adı) ve arkadaşlık sistemi.
// Tüm Supabase istekleri yalnızca burada, ana süreçte yapılır (renderer CSP'si internete izin vermez).
// Hatalar { error: '<kod>', message: '<İngilizce açıklama>' } olarak döner; arayüz kodu çevirir.
// ---------------------------------------------------------------------------

const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 72; // Supabase (bcrypt) üst sınırı

/** @type {() => Electron.BrowserWindow | null} */
let getWindow = () => null;
function sendToRenderer(channel, payload) {
  const win = getWindow();
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

// Profil fotoğrafı: kare kırpılıp 256×256'ya küçültülür; bucket sınırı 512 KB
const AVATAR_BUCKET = 'avatars';
const AVATAR_SIZE = 256;
const AVATAR_MAX_BYTES = 512 * 1024;
const AVATAR_INPUT_MAX_BYTES = 15 * 1024 * 1024;

// Mesajlar (sınırlar supabase/messages.sql ile aynı)
const MESSAGE_MAX = 1000;
const MESSAGE_PAGE = 50;

const MESSAGES = {
  notConfigured: 'Social service is not configured.',
  notSignedIn: 'You are not signed in.',
  network: "Couldn't reach the Haku service. Check your internet connection.",
  invalidUsername: 'Usernames are 3–20 characters: letters, numbers and underscores.',
  invalidEmail: 'Enter a valid email address.',
  invalidPassword: `Passwords must be ${PASSWORD_MIN}–${PASSWORD_MAX} characters.`,
  invalidInput: 'Invalid request.',
  usernameTaken: 'That username is already taken.',
  emailTaken: 'An account with this email already exists.',
  invalidCredentials: 'Wrong email or password.',
  emailNotConfirmed: 'Confirm your email address first, then sign in.',
  rateLimit: 'Too many attempts. Wait a moment and try again.',
  userNotFound: 'User not found.',
  cannotAddSelf: 'You cannot add yourself.',
  alreadyFriends: 'Already friends.',
  requestPending: 'Request already pending.',
  incomingPending: 'This user already sent you a request. Accept it in Incoming Requests.',
  requestNotFound: 'This request no longer exists.',
  invalidImage: "That file isn't a PNG or JPEG image Haku can read.",
  imageTooLarge: 'That image is too large (max 15 MB).',
  avatarNotSetUp: "Profile pictures aren't set up on the server yet.",
  avatarExpired: 'That photo is no longer available. Choose it again.',
  messagesNotSetUp: "Messaging isn't set up on the server yet.",
  worldsNotSetUp: "Friend worlds aren't set up on the server yet.",
  worldClosed: "This world isn't open anymore.",
  notFriends: 'You can only message your friends.',
  emptyMessage: 'Write a message first.',
  messageTooLong: `Messages can be up to ${MESSAGE_MAX} characters.`,
  packsNotSetUp: "Modpack sharing isn't set up on the server yet.",
  invalidShare: "This modpack can't be shared.",
  unknown: 'Something went wrong. Try again.',
};

class SocialError extends Error {
  constructor(code) {
    super(MESSAGES[code] ?? MESSAGES.unknown);
    this.code = MESSAGES[code] ? code : 'unknown';
  }
}

const fail = (code) => {
  throw new SocialError(code);
};

function requireClient() {
  return getClient() ?? fail('notConfigured');
}

/** Oturum açık değilse notSignedIn; ağ hatasını ayrıca bildir */
async function requireSession() {
  requireClient();
  try {
    return (await currentSession()) ?? fail('notSignedIn');
  } catch (err) {
    if (err instanceof SocialError) throw err;
    throw isNetworkError(err) ? new SocialError('network') : err;
  }
}

/** Supabase auth / PostgREST hatalarını arayüz kodlarına çevir */
function mapError(err) {
  if (!err) return new SocialError('unknown');
  if (err instanceof SocialError) return err;
  if (isNetworkError(err)) return new SocialError('network');
  const code = String(err.code ?? '');
  const msg = String(err.message ?? '');
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return new SocialError('invalidCredentials');
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(msg)) return new SocialError('emailNotConfirmed');
  if (code === 'user_already_exists' || code === 'email_exists' || /already registered/i.test(msg)) return new SocialError('emailTaken');
  if (code === 'weak_password') return new SocialError('invalidPassword');
  if (code === 'email_address_invalid' || code === 'validation_failed') return new SocialError('invalidEmail');
  if (/rate limit|haku_rate_limit/i.test(msg) || code.startsWith('over_') || err.status === 429) return new SocialError('rateLimit');
  // Kayıt sırasında trigger kullanıcı adı çakışmasıyla düşerse
  if (/database error saving new user/i.test(msg)) return new SocialError('usernameTaken');
  console.error('[social]', code, msg);
  return new SocialError('unknown');
}

// --- Girdi doğrulama ---
const str = (v, max = 320) => (typeof v === 'string' && v.length <= max ? v : fail('invalidInput'));
const username = (v) => (USERNAME_RE.test(str(v, 20).trim()) ? v.trim() : fail('invalidUsername'));
const email = (v) => {
  const e = str(v, 254).trim().toLowerCase();
  return EMAIL_RE.test(e) ? e : fail('invalidEmail');
};
const password = (v) => {
  const p = str(v, 200);
  return p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX ? p : fail('invalidPassword');
};
/** friendships.id: UUID ya da pozitif tam sayı */
const friendshipId = (v) => {
  if (typeof v === 'string' && UUID_RE.test(v)) return v;
  if (Number.isSafeInteger(v) && v > 0) return v;
  if (typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v)) return v;
  return fail('invalidInput');
};

// --- Kullanıcı bilgisi ---
// avatar_path sütunu henüz eklenmemişse (supabase/avatars.sql çalıştırılmadı) yalnızca kullanıcı adıyla devam et
const MISSING_COLUMN = '42703';
let avatarsAvailable = true;

/** haku_users satırları: [{ id, username, avatar_path }] */
async function fetchUsers(filter) {
  const c = requireClient();
  if (avatarsAvailable) {
    const { data, error } = await filter(c.from('haku_users').select('id, username, avatar_path'));
    if (!error) return data;
    if (error.code !== MISSING_COLUMN) throw mapError(error);
    avatarsAvailable = false;
  }
  const { data, error } = await filter(c.from('haku_users').select('id, username'));
  if (error) throw mapError(error);
  return data;
}

async function profileOf(userId) {
  const rows = await fetchUsers((q) => q.eq('id', userId).limit(1));
  return rows[0] ?? null;
}

/** Storage'daki dosya yolu → herkese açık resim adresi */
function avatarUrl(avatarPath) {
  if (typeof avatarPath !== 'string' || !avatarPath) return null;
  return `${getConfig().url}/storage/v1/object/public/${AVATAR_BUCKET}/${avatarPath.split('/').map(encodeURIComponent).join('/')}`;
}

const publicUser = (user, profile, fallbackName = null) => ({
  id: user.id,
  email: user.email ?? null,
  username: profile?.username ?? fallbackName,
  avatarUrl: avatarUrl(profile?.avatar_path),
});

// ---------------------------------------------------------------------------
// İşlemler
// ---------------------------------------------------------------------------

async function getSession() {
  if (!getClient()) return { user: null, configured: false };
  let session;
  try {
    session = await currentSession();
  } catch (err) {
    // Çevrimdışı: kayıtlı oturum duruyor ama doğrulanamadı
    if (isNetworkError(err)) return { user: null, configured: true, offline: true };
    throw mapError(err);
  }
  if (!session) return { user: null, configured: true };
  startFriendWorldsRealtime(session).catch(() => {});
  return { user: publicUser(session.user, await profileOf(session.user.id)), configured: true, avatars: avatarsAvailable };
}

async function checkUsername(raw) {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!USERNAME_RE.test(name)) return { username: name, valid: false, available: false };
  const { data, error } = await requireClient().rpc('is_username_available', { p_username: name });
  if (error) throw mapError(error);
  return { username: name, valid: true, available: data === true };
}

async function signUp(input) {
  const c = requireClient();
  const name = username(input?.username);
  const mail = email(input?.email);
  const pass = password(input?.password);

  const check = await checkUsername(name);
  if (!check.available) fail('usernameTaken');

  const { data, error } = await c.auth.signUp({ email: mail, password: pass, options: { data: { username: name } } });
  if (error) throw mapError(error);
  // E-posta onayı açıksa Supabase oturum vermez; kullanıcı mailini onaylayıp giriş yapar.
  // (Onay açıkken var olan bir e-postayla kayıt da hatasız "oturumsuz" döner; bilgi sızdırmamak için aynı yanıt.)
  if (!data.session) return { ok: true, needsEmailConfirmation: true };

  await sessionStore.saveSession(data.session);
  resetRestore();
  publishPresence();
  startFriendWorldsRealtime(data.session).catch(() => {});
  return { ok: true, user: publicUser(data.user, await profileOf(data.user.id), name) };
}

async function signIn(input) {
  const c = requireClient();
  const mail = email(input?.email);
  const pass = str(input?.password, 200);
  if (!pass) fail('invalidCredentials');

  const { data, error } = await c.auth.signInWithPassword({ email: mail, password: pass });
  if (error) throw mapError(error);
  await sessionStore.saveSession(data.session);
  resetRestore();
  publishPresence();
  startFriendWorldsRealtime(data.session).catch(() => {});
  return { ok: true, user: publicUser(data.user, await profileOf(data.user.id)) };
}

async function signOut() {
  // Sesli odadan çık (oturum kapanmadan önce satır silinebilsin)
  await require('./voice').leaveVoice().catch(() => {});
  await withdrawWorld();
  await clearPresence();
  await stopFriendWorldsRealtime();
  const c = getClient();
  if (c) {
    try {
      await currentSession();
      // Yalnızca bu cihazdaki oturum; ağ yoksa da yerelde çıkış yapılır
      await c.auth.signOut({ scope: 'local' });
    } catch {
      // yok say: yerel oturum yine silinir
    }
  }
  await sessionStore.clearSession();
  resetRestore();
  return { ok: true };
}

async function listFriends() {
  const session = await requireSession();
  const me = session.user.id;
  const c = requireClient();

  const { data: rows, error } = await c
    .from('friendships')
    .select('id, requester_id, addressee_id, status, created_at, updated_at')
    .or(`requester_id.eq.${me},addressee_id.eq.${me}`)
    .order('updated_at', { ascending: false });
  if (error) throw mapError(error);

  const otherIds = [...new Set(rows.map((r) => (r.requester_id === me ? r.addressee_id : r.requester_id)))];
  const profiles = new Map();
  if (otherIds.length) {
    for (const u of await fetchUsers((q) => q.in('id', otherIds))) profiles.set(u.id, u);
  }

  const acceptedIds = rows.filter((r) => r.status === 'accepted').map((r) => (r.requester_id === me ? r.addressee_id : r.requester_id));
  const presence = await friendPresence(c, acceptedIds);

  const friends = [];
  const incoming = [];
  const outgoing = [];
  for (const r of rows) {
    const otherId = r.requester_id === me ? r.addressee_id : r.requester_id;
    const item = {
      id: r.id,
      userId: otherId,
      username: profiles.get(otherId)?.username ?? null,
      avatarUrl: avatarUrl(profiles.get(otherId)?.avatar_path),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
    if (r.status === 'accepted') friends.push({ ...item, presence: presence.get(otherId) ?? { state: 'offline' } });
    else if (r.status === 'pending' && r.addressee_id === me) incoming.push(item);
    else if (r.status === 'pending' && r.requester_id === me) outgoing.push(item);
  }
  friends.sort((a, b) => (a.username ?? '').localeCompare(b.username ?? '', 'en', { sensitivity: 'base' }));
  return { friends, incoming, outgoing };
}

async function sendFriendRequest(raw) {
  const session = await requireSession();
  const me = session.user.id;
  const c = requireClient();
  const name = username(raw);

  const { data: target, error } = await c
    .from('haku_users')
    .select('id, username')
    .eq('username_lower', name.toLowerCase())
    .maybeSingle();
  if (error) throw mapError(error);
  if (!target) fail('userNotFound');
  if (target.id === me) fail('cannotAddSelf');

  const { data: existing, error: existingError } = await c
    .from('friendships')
    .select('id, requester_id, status')
    .or(`and(requester_id.eq.${me},addressee_id.eq.${target.id}),and(requester_id.eq.${target.id},addressee_id.eq.${me})`)
    .maybeSingle();
  if (existingError) throw mapError(existingError);
  if (existing?.status === 'accepted') fail('alreadyFriends');
  if (existing) fail(existing.requester_id === me ? 'requestPending' : 'incomingPending');

  const { error: insertError } = await c
    .from('friendships')
    .insert({ requester_id: me, addressee_id: target.id, status: 'pending' });
  // Aynı anda iki taraf istek attıysa çift yönlü unique index düşürür
  if (insertError?.code === '23505') fail('requestPending');
  if (insertError) throw mapError(insertError);
  return { ok: true, username: target.username };
}

async function acceptRequest(rawId) {
  const session = await requireSession();
  const id = friendshipId(rawId);
  const { data, error } = await requireClient()
    .from('friendships')
    .update({ status: 'accepted' })
    .eq('id', id)
    .eq('addressee_id', session.user.id)
    .eq('status', 'pending')
    .select('id');
  if (error) throw mapError(error);
  if (!data?.length) fail('requestNotFound');
  return { ok: true };
}

async function removeFriendship(rawId) {
  const session = await requireSession();
  const me = session.user.id;
  const id = friendshipId(rawId);
  const { data, error } = await requireClient()
    .from('friendships')
    .delete()
    .eq('id', id)
    .or(`requester_id.eq.${me},addressee_id.eq.${me}`)
    .select('id');
  if (error) throw mapError(error);
  if (!data?.length) fail('requestNotFound');
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Profil fotoğrafı
// ---------------------------------------------------------------------------

// Seçilen fotoğraf kırpma penceresi kapanana kadar ana süreçte bekler; renderer yalnızca önizleme ve
// kırpma kutusunu (kaynak piksel cinsinden) görür, dosya yoluna ya da ham dosyaya erişmez.
const AVATAR_PREVIEW_MAX = 1024;
const AVATAR_CROP_MIN = 16;
const AVATAR_PENDING_TTL_MS = 15 * 60 * 1000;
let pendingAvatar = null; // { id, userId, image, width, height, expires }

/** Dosyayı okur ve doğrular → nativeImage */
async function readAvatarImage(file) {
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat?.isFile()) fail('invalidImage');
  if (stat.size > AVATAR_INPUT_MAX_BYTES) fail('imageTooLarge');
  const image = nativeImage.createFromBuffer(await fsp.readFile(file));
  if (image.isEmpty()) fail('invalidImage');
  return image;
}

/** Kare kırpar, 256×256 PNG'ye (gerekirse JPEG) çevirir */
function encodeAvatar(image, crop) {
  const square = image.crop(crop);
  const resized = crop.width > AVATAR_SIZE ? square.resize({ width: AVATAR_SIZE, height: AVATAR_SIZE, quality: 'best' }) : square;
  const png = resized.toPNG();
  if (png.length <= AVATAR_MAX_BYTES) return { data: png, ext: 'png', contentType: 'image/png' };
  return { data: resized.toJPEG(88), ext: 'jpg', contentType: 'image/jpeg' };
}

/** Kırpma kutusunu doğrular; görüntü sınırlarına sığdırır */
function avatarCrop(raw, width, height) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fail('invalidInput'));
  let size = num(raw?.size);
  const maxSide = Math.min(width, height);
  size = Math.min(Math.max(size, Math.min(AVATAR_CROP_MIN, maxSide)), maxSide);
  const x = Math.min(Math.max(num(raw?.x), 0), width - size);
  const y = Math.min(Math.max(num(raw?.y), 0), height - size);
  return { x, y, width: size, height: size };
}

function mapAvatarError(err) {
  const msg = String(err?.message ?? '');
  // Bucket ya da RPC yok: supabase/avatars.sql henüz çalıştırılmamış
  if (/bucket not found/i.test(msg) || err?.code === 'PGRST202' || /set_my_avatar/.test(msg)) return new SocialError('avatarNotSetUp');
  return mapError(err);
}

async function removeStoredAvatar(c, avatarPath) {
  if (!avatarPath) return;
  // En iyi çaba: eski dosya silinemezse yalnızca depoda kalır
  await c.storage.from(AVATAR_BUCKET).remove([avatarPath]).catch(() => {});
}

/**
 * 1. adım: dosya seçtirir, doğrular ve kırpma penceresi için önizleme döner.
 * → { ok, id, preview (data URL), width, height } | { canceled: true }
 */
async function pickAvatar(win) {
  const session = await requireSession();
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Choose a profile picture',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
  });
  if (canceled || !filePaths?.[0]) return { canceled: true };

  const image = await readAvatarImage(filePaths[0]);
  const { width, height } = image.getSize();
  const scale = Math.min(1, AVATAR_PREVIEW_MAX / Math.max(width, height));
  const preview = scale < 1 ? image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'good' }) : image;
  pendingAvatar = { id: crypto.randomUUID(), userId: session.user.id, image, width, height, expires: Date.now() + AVATAR_PENDING_TTL_MS };
  return { ok: true, id: pendingAvatar.id, preview: preview.toDataURL(), width, height };
}

/** 2. adım: seçilen fotoğrafı verilen kare kutudan kırpıp yükler. crop: { x, y, size } kaynak piksel */
async function uploadAvatar(id, rawCrop) {
  const session = await requireSession();
  const c = requireClient();
  const me = session.user.id;
  const pending = pendingAvatar;
  if (!pending || pending.id !== id || pending.userId !== me || pending.expires < Date.now()) fail('avatarExpired');

  const avatar = encodeAvatar(pending.image, avatarCrop(rawCrop, pending.width, pending.height));
  const previous = (await profileOf(me))?.avatar_path ?? null;
  // Her yüklemede yeni ad: önbellekteki eski resim gösterilmesin
  const objectPath = `${me}/avatar-${Date.now()}.${avatar.ext}`;

  const { error: uploadError } = await c.storage
    .from(AVATAR_BUCKET)
    .upload(objectPath, avatar.data, { contentType: avatar.contentType, upsert: false, cacheControl: '3600' });
  if (uploadError) throw mapAvatarError(uploadError);

  const { error: rpcError } = await c.rpc('set_my_avatar', { p_path: objectPath });
  if (rpcError) {
    await removeStoredAvatar(c, objectPath);
    throw mapAvatarError(rpcError);
  }
  if (previous && previous !== objectPath) await removeStoredAvatar(c, previous);
  avatarsAvailable = true;
  if (pendingAvatar === pending) pendingAvatar = null;
  return { ok: true, user: publicUser(session.user, await profileOf(me)) };
}

/** Kırpma penceresi kapatıldı: bekleyen fotoğrafı bellekten at */
function discardAvatar() {
  pendingAvatar = null;
  return { ok: true };
}

async function removeAvatar() {
  const session = await requireSession();
  const c = requireClient();
  const me = session.user.id;
  const previous = (await profileOf(me))?.avatar_path ?? null;
  const { error } = await c.rpc('set_my_avatar', { p_path: null });
  if (error) throw mapAvatarError(error);
  await removeStoredAvatar(c, previous);
  return { ok: true, user: publicUser(session.user, await profileOf(me)) };
}

// ---------------------------------------------------------------------------
// Mesajlar
// ---------------------------------------------------------------------------

const userId = (v) => (typeof v === 'string' && UUID_RE.test(v) ? v.toLowerCase() : fail('invalidInput'));
// Sunucu zamanları mikrosaniyelidir (…13.684781+00:00); Date'e çevirmek milisaniyeye yuvarlar ve
// "after" yoklamasında son mesaj tekrar gelir. Bu yüzden geçerli ISO metni olduğu gibi kullanılır.
const ISO_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const isoTime = (v) => {
  if (v == null) return null;
  return typeof v === 'string' && ISO_TIME_RE.test(v) && !Number.isNaN(Date.parse(v)) ? v : fail('invalidInput');
};

/** Tablo / fonksiyon yok: supabase/messages.sql henüz çalıştırılmamış */
function mapMessageError(err) {
  const code = String(err?.code ?? '');
  const msg = String(err?.message ?? '');
  if (code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || /relation .*messages.* does not exist|my_conversations|mark_conversation_read/i.test(msg)) {
    return new SocialError('messagesNotSetUp');
  }
  // supabase/message_packs.sql çalıştırılmamış: attachment sütunu yok
  if (code === '42703' || code === 'PGRST204' || /attachment/i.test(msg)) return new SocialError('packsNotSetUp');
  // RLS: arkadaş olmayan birine gönderme
  if (code === '42501' || /row-level security/i.test(msg)) return new SocialError('notFriends');
  if (code === '23514') return new SocialError('messageTooLong');
  return mapError(err);
}

const toMessage = (row, me) => ({
  id: row.id,
  fromMe: row.sender_id === me,
  body: row.body,
  createdAt: row.created_at,
  readAt: row.read_at ?? null,
  // Arkadaştan gelen veri: her okumada yeniden doğrulanır
  attachment: row.attachment ? sanitizeSharePack(row.attachment) : null,
});

// message_packs.sql çalıştırılmadıysa attachment sütunu yoktur; mesajlaşma yine de çalışsın
const BASE_COLUMNS = 'id, sender_id, recipient_id, body, created_at, read_at';
let packsAvailable = true;
const messageColumns = () => (packsAvailable ? `${BASE_COLUMNS}, attachment` : BASE_COLUMNS);

/** Konuşma özetleri: [{ friendId, lastBody, lastAt, lastFromMe, unread }] ve toplam okunmamış */
async function listConversations() {
  await requireSession();
  const { data, error } = await requireClient().rpc('my_conversations');
  if (error) throw mapMessageError(error);
  const conversations = (data ?? []).map((r) => ({
    friendId: r.friend_id,
    lastBody: r.last_body,
    lastAt: r.last_at,
    lastFromMe: Boolean(r.last_from_me),
    unread: Number(r.unread) || 0,
  }));
  return { conversations, unreadTotal: conversations.reduce((n, c) => n + c.unread, 0) };
}

/**
 * Bir arkadaşla mesajlar (eskiden yeniye).
 * opts.after: yalnızca bu zamandan sonrakiler (yoklama); opts.before: bu zamandan öncekiler (daha eskileri yükle).
 */
async function getMessages(rawFriendId, opts = {}) {
  const session = await requireSession();
  const me = session.user.id;
  const friend = userId(rawFriendId);
  const after = isoTime(opts?.after);
  const before = isoTime(opts?.before);

  const query = () => {
    let q = requireClient()
      .from('messages')
      .select(messageColumns())
      .or(`and(sender_id.eq.${me},recipient_id.eq.${friend}),and(sender_id.eq.${friend},recipient_id.eq.${me})`);
    if (after) q = q.gt('created_at', after);
    if (before) q = q.lt('created_at', before);
    // Yoklamada eskiden yeniye, ilk yüklemede/geçmişte en yeni 50 (sonra ters çevrilir)
    return after ? q.order('created_at', { ascending: true }).limit(200) : q.order('created_at', { ascending: false }).limit(MESSAGE_PAGE);
  };

  let { data, error } = await query();
  if (error && packsAvailable && mapMessageError(error).code === 'packsNotSetUp') {
    packsAvailable = false;
    ({ data, error } = await query());
  }
  if (error) throw mapMessageError(error);
  const rows = after ? data : [...data].reverse();
  return { messages: rows.map((r) => toMessage(r, me)), hasMore: !after && data.length === MESSAGE_PAGE };
}

/** rawAttachment: isteğe bağlı mod paketi (profiles.sharePack çıktısı) */
async function sendMessage(rawFriendId, rawBody, rawAttachment) {
  const session = await requireSession();
  const me = session.user.id;
  const friend = userId(rawFriendId);
  if (typeof rawBody !== 'string') fail('invalidInput');
  let attachment = null;
  if (rawAttachment != null) {
    attachment = sanitizeSharePack(rawAttachment);
    if (!attachment) fail('invalidShare');
  }
  // Satır sonları korunur; baştaki/sondaki boşluk atılır
  const body = rawBody.replace(/\r\n?/g, '\n').trim();
  if (!body) fail('emptyMessage');
  if (body.length > MESSAGE_MAX) fail('messageTooLong');

  const row = { sender_id: me, recipient_id: friend, body };
  if (attachment) row.attachment = attachment;
  const { data, error } = await requireClient()
    .from('messages')
    .insert(row)
    .select(attachment ? `${BASE_COLUMNS}, attachment` : BASE_COLUMNS)
    .single();
  if (error) throw mapMessageError(error);
  // Sunucu kurulduysa (sonradan SQL çalıştırıldıysa) okumada da eki iste
  if (attachment) packsAvailable = true;
  return { ok: true, message: toMessage(data, me) };
}

async function markRead(rawFriendId) {
  await requireSession();
  const { data, error } = await requireClient().rpc('mark_conversation_read', { p_friend: userId(rawFriendId) });
  if (error) throw mapMessageError(error);
  return { ok: true, marked: Number(data) || 0 };
}

// ---------------------------------------------------------------------------
// IPC: window.haku.social.*
// ---------------------------------------------------------------------------

function toResult(err) {
  const e = mapError(err);
  return { error: e.code, message: e.message };
}

// ---------------------------------------------------------------------------
// Arkadaş dünyaları: e4mc ile internete açılan LAN dünyasının adresi arkadaşlara ilan edilir
// ---------------------------------------------------------------------------

const WORLD_TTL_MS = 3 * 60 * 1000; // bu süredir yenilenmeyen ilan gösterilmez (launcher çöktüyse)
const WORLD_HEARTBEAT_MS = 60 * 1000;
const WORLD_RETRY_DELAYS_MS = [2000, 5000, 12000];
const HEARTBEAT_FAIL_THRESHOLD = 2;
const WORLD_RT_DEBOUNCE_MS = 250;
const WORLD_LOADERS = new Set(['vanilla', 'fabric', 'quilt', 'forge', 'neoforge']);
const VERSION_RE = /^[A-Za-z0-9._+ -]{1,64}$/;
let announced = null; // { userId, row }
let heartbeat = null;
let heartbeatFailures = 0;
let hostingState = { status: 'idle', error: null, userId: null, row: null };
let announceGen = 0;
let retryTimer = null;
let retryCancel = null;
let worldsChannel = null;
let worldsRealtimeUserId = null;
let worldsRealtimeConnected = false;
let worldsNotifyTimer = null;
const knownWorldMeta = new Map();
// İlan / geri çekme sırayla çalışır: çabuk açılıp kapanan dünyada geri çekme ilandan önce bitmesin
let worldQueue = Promise.resolve();
const queueWorld = (fn) => {
  worldQueue = worldQueue.then(fn, fn).catch(() => {});
  return worldQueue;
};

const worldMetaSig = (row) => `${row?.address ?? ''}|${row?.mc_version ?? ''}|${row?.loader ?? ''}|${row?.profile_name ?? ''}`;

function emitFriendWorldsEvent(changed) {
  sendToRenderer('social:friendWorldsChanged', {
    changed: Boolean(changed),
    realtimeConnected: worldsRealtimeConnected,
    upload: worldUpload,
  });
}

function scheduleFriendWorldsNotify() {
  clearTimeout(worldsNotifyTimer);
  worldsNotifyTimer = setTimeout(() => {
    worldsNotifyTimer = null;
    emitFriendWorldsEvent(true);
  }, WORLD_RT_DEBOUNCE_MS);
  worldsNotifyTimer.unref?.();
}

function setHostingState(next) {
  const changed =
    hostingState.status !== next.status ||
    hostingState.error !== next.error ||
    hostingState.userId !== next.userId ||
    hostingState.row?.address !== next.row?.address;
  hostingState = next;
  if (changed) emitFriendWorldsEvent(true);
}

function isMeaningfulWorldChange(payload, me) {
  const type = payload?.eventType;
  const hostId = payload?.new?.host_id ?? payload?.old?.host_id;
  if (hostId && hostId === me) return false;
  if (type === 'INSERT') {
    if (hostId) knownWorldMeta.set(hostId, worldMetaSig(payload.new));
    return true;
  }
  if (type === 'DELETE') {
    if (hostId) knownWorldMeta.delete(hostId);
    return true;
  }
  if (type === 'UPDATE') {
    if (!hostId) return false;
    const sig = worldMetaSig(payload.new);
    if (knownWorldMeta.get(hostId) === sig) return false;
    knownWorldMeta.set(hostId, sig);
    return true;
  }
  return false;
}

async function stopFriendWorldsRealtime() {
  clearTimeout(worldsNotifyTimer);
  worldsNotifyTimer = null;
  const prev = worldsChannel;
  worldsChannel = null;
  worldsRealtimeUserId = null;
  knownWorldMeta.clear();
  if (worldsRealtimeConnected) {
    worldsRealtimeConnected = false;
    emitFriendWorldsEvent(false);
  }
  if (prev) {
    const c = getClient();
    if (c && typeof c.removeChannel === 'function') await c.removeChannel(prev).catch(() => {});
  }
}

async function startFriendWorldsRealtime(sessionArg = null) {
  const c = getClient();
  if (!c || typeof c.channel !== 'function') return;
  const session = sessionArg ?? (await currentSession().catch(() => null));
  if (!session?.user?.id || !session?.access_token) return;
  const me = session.user.id;
  if (worldsChannel && worldsRealtimeUserId === me) return;
  await stopFriendWorldsRealtime();
  worldsRealtimeUserId = me;
  await c.realtime?.setAuth?.(session.access_token)?.catch?.(() => {});
  const ch = c.channel(`friend-worlds:${me}`);
  worldsChannel = ch;
  ch.on('postgres_changes', { event: '*', schema: 'public', table: 'friend_worlds' }, (payload) => {
    if (worldsChannel !== ch) return;
    if (isMeaningfulWorldChange(payload, me)) scheduleFriendWorldsNotify();
  });
  ch.subscribe((status) => {
    if (worldsChannel !== ch) return;
    const connected = status === 'SUBSCRIBED';
    if (worldsRealtimeConnected !== connected) {
      worldsRealtimeConnected = connected;
      emitFriendWorldsEvent(false);
    }
  });
}

function cancelPendingRetry() {
  announceGen++;
  clearTimeout(retryTimer);
  retryTimer = null;
  if (retryCancel) {
    const cancel = retryCancel;
    retryCancel = null;
    cancel(false);
  }
}

function waitRetry(ms, gen) {
  if (gen !== announceGen) return Promise.resolve(false);
  return new Promise((resolve) => {
    retryCancel = resolve;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (retryCancel === resolve) retryCancel = null;
      resolve(gen === announceGen);
    }, ms);
    retryTimer.unref?.();
  });
}

function mapWorldError(err) {
  const code = String(err?.code ?? '');
  if (code === '42P01' || code === 'PGRST205' || /friend_worlds/.test(String(err?.message ?? ''))) return new SocialError('worldsNotSetUp');
  return mapError(err);
}

const worldErrorCode = (err) => mapWorldError(err).code;
const isRetryableWorldError = (code) => code !== 'worldsNotSetUp' && code !== 'unauthorized' && code !== 'sessionExpired';

// Sunucuda friend_worlds.pack sütunu yoksa (eski SQL) paket gönderilmez; dünya yine ilan edilir
let worldPackColumn = true;
const isMissingColumn = (error) => error?.code === 'PGRST204' || error?.code === MISSING_COLUMN || /'pack' column/i.test(String(error?.message ?? ''));

async function upsertWorldRow(client, row) {
  try {
    const payload = worldPackColumn ? row : withoutPack(row);
    let { error } = await client.from('friend_worlds').upsert(payload, { onConflict: 'host_id' });
    if (error && worldPackColumn && isMissingColumn(error)) {
      worldPackColumn = false;
      ({ error } = await client.from('friend_worlds').upsert(withoutPack(row), { onConflict: 'host_id' }));
    }
    if (error) return { ok: false, code: worldErrorCode(error) };
    return { ok: true };
  } catch (err) {
    return { ok: false, code: worldErrorCode(err) };
  }
}

function withoutPack(row) {
  const { pack, ...rest } = row;
  return rest;
}

// pack jsonb sütunu 64 KB ile sınırlı
const WORLD_PACK_MAX_CHARS = 60000;
/** Modrinth dışı dosyalar yüklenirken { done, count }, yoksa null */
let worldUpload = null;

function setWorldUpload(next) {
  worldUpload = next;
  emitFriendWorldsEvent(false); // yalnızca ilerleme: liste yeniden çekilmez
}

/**
 * Dünyası açılan profilin paketi: katılan arkadaş bununla aynı loader sürümünü, Modrinth içeriğini
 * ve diğer dosyaları kurar. Profilsiz (vanilla sürüm) başlatmada ya da hata olursa null.
 * → { pack, extras } — extras: yüklenmeyi bekleyen dosyalar (yoksa null)
 */
async function worldPackFor(world) {
  if (!world?.profileId) return { pack: null, extras: null };
  try {
    const profile = profiles.getProfile(world.profileId);
    const dir = profiles.profileDir(profile.id);
    const items = await modrinth.installedItems(dir);
    const folders = { mod: 'mods', resourcepack: 'resourcepacks', shader: 'shaderpacks' };
    const managed = new Set(items.map((it) => `${folders[it.type]}/${it.fileName}`));
    const extras = await worldFiles.collect(dir, managed);
    const pending = extras.files.length > 0 || Boolean(extras.config);
    const pack = buildWorldPack(profile, items, extras.skipped + (pending ? 0 : extras.files.length));
    if (!pack) return { pack: null, extras: null };
    return { pack: pending ? { ...pack, uploading: true } : pack, extras: pending ? extras : null };
  } catch {
    return { pack: null, extras: null };
  }
}

/**
 * Dosyaları arkada yükler (dünya bu sırada ilan edilmiş durumda), bitince ilanı günceller.
 * gen değiştiyse (dünya kapandı / yeniden açıldı) sessizce bırakır.
 */
async function shareWorldFiles(client, row, extras, gen) {
  const current = () => gen === announceGen;
  const count = extras.files.length + (extras.config ? 1 : 0);
  setWorldUpload({ done: 0, count });
  let uploaded;
  try {
    uploaded = await worldFiles.upload(client, row.host_id, extras, {
      isCurrent: current,
      onProgress: (done, total) => current() && setWorldUpload({ done, count: total }),
    });
  } catch (err) {
    console.error('[social] world files upload', err?.message);
    uploaded = { files: [], config: null, failed: extras.files.length };
  }
  if (!uploaded || !current()) return;
  const { uploading, ...base } = row.pack;
  let pack = { ...base, unsynced: base.unsynced + uploaded.failed, files: uploaded.files, config: uploaded.config };
  if (JSON.stringify(pack).length > WORLD_PACK_MAX_CHARS) pack = { ...base, unsynced: base.unsynced + extras.files.length };
  await queueWorld(async () => {
    if (!current()) return;
    row.pack = pack; // sonraki kalp atışları da aynı satırı yazar
    await upsertWorldRow(client, row);
    setWorldUpload(null);
  });
}

const cleanProfileName = (v) => {
  if (typeof v !== 'string') return null;
  const name = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 48);
  return name || null;
};

function announceWorld(world, opts = {}) {
  cancelPendingRetry();
  const gen = announceGen;
  return queueWorld(async () => {
    if (gen !== announceGen) return;
    clearInterval(heartbeat);
    heartbeat = null;
    announced = null;
    heartbeatFailures = 0;
    worldUpload = null;
    if (!getClient() || !lanHost.isE4mcAddress(world?.address)) {
      setHostingState({ status: 'idle', error: null, userId: null, row: null });
      return;
    }
    let session;
    try {
      session = await currentSession();
    } catch {
      setHostingState({ status: 'idle', error: null, userId: null, row: null });
      return;
    }
    if (!session || gen !== announceGen) {
      if (!session) setHostingState({ status: 'idle', error: null, userId: null, row: null });
      return;
    }
    const c = getClient();
    const { pack, extras } = await worldPackFor(world);
    const row = {
      host_id: session.user.id,
      address: world.address,
      mc_version: VERSION_RE.test(world.mcVersion ?? '') ? world.mcVersion : 'unknown',
      loader: WORLD_LOADERS.has(world.loader) ? world.loader : 'vanilla',
      profile_name: cleanProfileName(world.profileName),
      pack,
    };
    if (gen !== announceGen) return;
    setHostingState({ status: 'announcing', error: null, userId: session.user.id, row });

    const delays = Array.isArray(opts.retryDelays) ? opts.retryDelays : WORLD_RETRY_DELAYS_MS;
    const heartbeatMs = opts.heartbeatMs ?? WORLD_HEARTBEAT_MS;

    for (let attempt = 0; attempt <= delays.length; attempt++) {
      if (gen !== announceGen) return;
      const res = await upsertWorldRow(c, row);
      if (gen !== announceGen) return;

      if (res.ok) {
        announced = { userId: session.user.id, row };
        heartbeatFailures = 0;
        setHostingState({ status: 'hosted', error: null, userId: session.user.id, row });
        heartbeat = setInterval(async () => {
          if (gen !== announceGen) return;
          const hb = await upsertWorldRow(c, row);
          if (gen !== announceGen) return;
          if (hb.ok) {
            heartbeatFailures = 0;
            if (hostingState.status !== 'hosted') {
              setHostingState({ status: 'hosted', error: null, userId: session.user.id, row });
            }
          } else {
            heartbeatFailures++;
            if (heartbeatFailures >= HEARTBEAT_FAIL_THRESHOLD) {
              setHostingState({ status: 'failed', error: hb.code, userId: session.user.id, row });
            }
          }
        }, heartbeatMs);
        heartbeat.unref?.();
        // Beklenmez: dünya kapatma ilanın arkasında yüklemeyi beklemesin
        if (extras && worldPackColumn) shareWorldFiles(c, row, extras, gen).catch(() => {});
        return;
      }

      if (!isRetryableWorldError(res.code) || attempt === delays.length) {
        setHostingState({ status: 'failed', error: res.code, userId: session.user.id, row });
        return;
      }

      const proceed = await waitRetry(delays[attempt], gen);
      if (!proceed) return;
    }
  });
}

function withdrawWorld() {
  cancelPendingRetry();
  return queueWorld(async () => {
    clearInterval(heartbeat);
    heartbeat = null;
    heartbeatFailures = 0;
    worldUpload = null;
    setHostingState({ status: 'idle', error: null, userId: null, row: null });
    const previous = announced;
    announced = null;
    const c = getClient();
    if (!previous || !c) return;
    await c.from('friend_worlds').delete().eq('host_id', previous.userId).then(() => {}, () => {});
  });
}

/** Arkadaşların şu an açık dünyaları. → { worlds: [...], hosting: { address, profileName } | null, hostingStatus, hostingError } */
async function listFriendWorlds() {
  const session = await requireSession();
  const me = session.user.id;
  startFriendWorldsRealtime(session).catch(() => {});
  const c = requireClient();
  const { data, error } = await c
    .from('friend_worlds')
    .select('host_id, address, mc_version, loader, profile_name, updated_at')
    .neq('host_id', me)
    .order('updated_at', { ascending: false })
    .limit(50);
  if (error) throw mapWorldError(error);

  const fresh = data.filter(
    (row) =>
      UUID_RE.test(row.host_id) &&
      lanHost.isE4mcAddress(row.address) &&
      VERSION_RE.test(row.mc_version) &&
      WORLD_LOADERS.has(row.loader) &&
      Date.now() - Date.parse(row.updated_at) < WORLD_TTL_MS,
  );
  knownWorldMeta.clear();
  for (const row of fresh) knownWorldMeta.set(row.host_id, worldMetaSig(row));
  const users = new Map();
  if (fresh.length) for (const u of await fetchUsers((q) => q.in('id', fresh.map((row) => row.host_id)))) users.set(u.id, u);

  const worlds = fresh
    .filter((row) => users.get(row.host_id)?.username)
    .map((row) => ({
      hostId: row.host_id,
      username: users.get(row.host_id).username,
      avatarUrl: avatarUrl(users.get(row.host_id).avatar_path),
      address: row.address,
      mcVersion: row.mc_version,
      loader: row.loader,
      profileName: cleanProfileName(row.profile_name),
      updatedAt: row.updated_at,
    }));
  const mine = announced?.userId === me ? { address: announced.row.address, profileName: announced.row.profile_name } : null;
  const isMine = hostingState.userId === me;
  const hostingStatus = isMine ? hostingState.status : 'idle';
  const hostingError = isMine ? hostingState.error : null;
  return { worlds, hosting: mine, hostingStatus, hostingError, upload: isMine ? worldUpload : null, realtimeConnected: worldsRealtimeConnected };
}

/**
 * Tek tıkla katılma için tek bir arkadaşın açık dünyası ve paketi.
 * → { world: { hostId, username, address, mcVersion, loader, profileName }, pack | null }
 * Görünürlük sunucudaki RLS ile sınırlı: yalnızca kabul edilmiş arkadaşların ilanı okunabilir.
 */
async function getFriendWorld(rawHostId) {
  const hostId = typeof rawHostId === 'string' && UUID_RE.test(rawHostId) ? rawHostId.toLowerCase() : fail('invalidInput');
  const session = await requireSession();
  if (hostId === session.user.id) fail('invalidInput');
  const c = requireClient();
  const base = 'host_id, address, mc_version, loader, profile_name, updated_at';
  let { data, error } = await c.from('friend_worlds').select(worldPackColumn ? `${base}, pack` : base).eq('host_id', hostId).maybeSingle();
  if (error && worldPackColumn && isMissingColumn(error)) {
    worldPackColumn = false;
    ({ data, error } = await c.from('friend_worlds').select(base).eq('host_id', hostId).maybeSingle());
  }
  if (error) throw mapWorldError(error);
  const row = data;
  const valid =
    row &&
    lanHost.isE4mcAddress(row.address) &&
    VERSION_RE.test(row.mc_version) &&
    WORLD_LOADERS.has(row.loader) &&
    Date.now() - Date.parse(row.updated_at) < WORLD_TTL_MS;
  if (!valid) fail('worldClosed');
  const [user] = await fetchUsers((q) => q.eq('id', hostId));
  if (!user?.username) fail('worldClosed');
  const pack = row.pack ? sanitizeWorldPack(row.pack) : null;
  return {
    world: {
      hostId,
      username: user.username,
      address: row.address,
      mcVersion: row.mc_version,
      loader: row.loader,
      profileName: cleanProfileName(row.profile_name),
    },
    // Paket ilanla aynı sürüm/loader'ı anlatmıyorsa yok say
    pack: pack && pack.mcVersion === row.mc_version && pack.loader === row.loader ? pack : null,
  };
}

/** Katılan tarafta ev sahibinin Modrinth dışı dosyalarını indirir (arkadaşlık sunucuda RLS ile denetlenir) */
async function downloadWorldFiles(hostId, pack, gameDir, opts) {
  await requireSession();
  return worldFiles.download(requireClient(), hostId, pack, gameDir, opts);
}

/** İlan başarısız olduğunda açık dünyayı kullanıcı isteğiyle yeniden ilan eder */
async function retryAnnounceWorld(opts = {}) {
  const session = await requireSession();
  requireClient();
  const world = lanHost.current();
  if (!world || !lanHost.isE4mcAddress(world.address)) {
    return { ok: false, hostingStatus: 'idle', hostingError: null };
  }
  await announceWorld(world, opts);
  const isMine = hostingState.userId === session.user.id;
  const hostingStatus = isMine ? hostingState.status : 'idle';
  const hostingError = isMine ? hostingState.error : null;
  return { ok: hostingStatus === 'hosted', hostingStatus, hostingError };
}

// ---------------------------------------------------------------------------
// Squads: 3–10 kişilik sabit arkadaş grupları (supabase/squads.sql). Grup sohbeti, mod paketi ve
// dünya/sunucu duyurusu. Yetki kuralları sunucuda; burada girdiler ayrıca doğrulanır.
// ---------------------------------------------------------------------------

const SQUAD_MIN = 3;
const SQUAD_MAX = 10;
const SQUAD_ERRORS = {
  haku_squad_size: 'squadSize',
  haku_squad_limit: 'squadLimit',
  haku_squad_member_limit: 'squadMemberLimit',
  haku_squad_not_friends: 'squadNotFriends',
  haku_squad_not_owner: 'squadNotOwner',
  haku_squad_not_member: 'squadNotMember',
  haku_squad_name: 'squadName',
  haku_squad_use_leave: 'invalidInput',
};

function mapSquadError(err) {
  const code = String(err?.code ?? '');
  const msg = String(err?.message ?? '');
  for (const [marker, ui] of Object.entries(SQUAD_ERRORS)) if (msg.includes(marker)) return new SocialError(ui);
  if (code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || (/squad/i.test(msg) && /does not exist|could not find/i.test(msg))) {
    return new SocialError('squadsNotSetUp');
  }
  if (code === '42501' || /row-level security/i.test(msg)) return new SocialError('squadNotMember');
  if (code === '23514') return new SocialError('messageTooLong');
  return mapError(err);
}

const squadId = (v) => (typeof v === 'string' && UUID_RE.test(v) ? v.toLowerCase() : fail('invalidInput'));
const userIds = (v, max) => {
  if (!Array.isArray(v) || v.length > max) fail('invalidInput');
  return [...new Set(v.map(userId))];
};
const squadName = (v) => {
  if (typeof v !== 'string') fail('squadName');
  const name = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return name.length >= 1 && name.length <= 32 ? name : fail('squadName');
};

/** Dünya / sunucu duyurusu: { kind: 'world', type: 'lan'|'server', address, mcVersion, loader, name } */
function sanitizeWorldShare(raw) {
  if (!raw || typeof raw !== 'object' || raw.kind !== 'world') return null;
  const mcVersion = typeof raw.mcVersion === 'string' && VERSION_RE.test(raw.mcVersion) ? raw.mcVersion : null;
  const loader = WORLD_LOADERS.has(raw.loader) ? raw.loader : null;
  const name = cleanProfileName(raw.name);
  if (raw.type === 'lan') {
    const address = typeof raw.address === 'string' ? raw.address.toLowerCase() : '';
    if (!lanHost.isE4mcAddress(address) || !mcVersion || !loader) return null;
    return { kind: 'world', type: 'lan', address, mcVersion, loader, name };
  }
  if (raw.type === 'server') {
    const parsed = servers.parseAddress(raw.address);
    if (!parsed) return null;
    // İkisi birlikte bilinmiyorsa sürüm bilgisi gösterilmez
    return { kind: 'world', type: 'server', address: servers.formatAddress(parsed), mcVersion: loader ? mcVersion : null, loader: mcVersion ? loader : null, name };
  }
  return null;
}

/** Grup mesajı eki: mod paketi ya da dünya duyurusu; geçersizse null */
function sanitizeSquadAttachment(raw) {
  if (raw?.kind === 'world') return sanitizeWorldShare(raw);
  return sanitizeSharePack(raw);
}

/** Duyurulabilecekler: şu an açık LAN dünyan (e4mc) ve kayıtlı sunucuların */
function shareableWorlds() {
  const hosted = lanHost.current();
  const profileInfo = (id) => {
    try {
      const p = id ? profiles.getProfile(id) : null;
      return p ? { mcVersion: p.mcVersion, loader: p.loader, profileName: p.name } : {};
    } catch {
      return {};
    }
  };
  const hosting = hosted?.address
    ? sanitizeWorldShare({ kind: 'world', type: 'lan', address: hosted.address, mcVersion: hosted.mcVersion, loader: hosted.loader, name: hosted.profileName })
    : null;
  const saved = servers
    .listServers()
    .map((s) => {
      const p = profileInfo(s.profileId);
      return sanitizeWorldShare({ kind: 'world', type: 'server', address: s.address, mcVersion: p.mcVersion, loader: p.loader, name: s.name });
    })
    .filter(Boolean);
  return { hosting, servers: saved };
}

const SQUAD_MESSAGE_COLUMNS = 'id, squad_id, sender_id, body, attachment, created_at';

const toSquadMessage = (row, me) => ({
  id: row.id,
  senderId: row.sender_id,
  fromMe: row.sender_id === me,
  body: row.body,
  createdAt: row.created_at,
  // Başka üyeden gelen veri: her okumada yeniden doğrulanır
  attachment: row.attachment ? sanitizeSquadAttachment(row.attachment) : null,
});

/** Gruplarım → { squads: [{ id, name, ownerId, isOwner, members: [{ userId, username, avatarUrl }], lastBody, lastAt, lastSenderId, unread }], unreadTotal } */
async function listSquads() {
  const session = await requireSession();
  const me = session.user.id;
  const { data, error } = await requireClient().rpc('my_squads');
  if (error) throw mapSquadError(error);
  const ids = [...new Set(data.flatMap((r) => (Array.isArray(r.member_ids) ? r.member_ids : [])).filter((id) => UUID_RE.test(id)))];
  const users = new Map();
  if (ids.length) for (const u of await fetchUsers((q) => q.in('id', ids))) users.set(u.id, u);
  const squads = data
    .filter((r) => UUID_RE.test(r.squad_id))
    .map((r) => ({
      id: r.squad_id,
      name: r.name,
      ownerId: r.owner_id,
      isOwner: r.owner_id === me,
      createdAt: r.created_at,
      members: (r.member_ids ?? []).map((id) => ({
        userId: id,
        username: users.get(id)?.username ?? null,
        avatarUrl: avatarUrl(users.get(id)?.avatar_path),
      })),
      lastBody: r.last_body ?? null,
      lastAt: r.last_at ?? null,
      lastSenderId: r.last_sender ?? null,
      unread: Number(r.unread) || 0,
    }))
    .sort((a, b) => (b.lastAt ?? b.createdAt).localeCompare(a.lastAt ?? a.createdAt));
  return { squads, unreadTotal: squads.reduce((n, s) => n + s.unread, 0) };
}

async function createSquad(rawName, rawMembers) {
  await requireSession();
  const name = squadName(rawName);
  const members = userIds(rawMembers, SQUAD_MAX - 1);
  if (members.length < SQUAD_MIN - 1) fail('squadSize');
  const { data, error } = await requireClient().rpc('create_squad', { p_name: name, p_members: members });
  if (error) throw mapSquadError(error);
  return { ok: true, id: data };
}

async function addSquadMembers(rawSquad, rawMembers) {
  await requireSession();
  const members = userIds(rawMembers, SQUAD_MAX - 1);
  if (!members.length) fail('invalidInput');
  const { data, error } = await requireClient().rpc('add_squad_members', { p_squad: squadId(rawSquad), p_members: members });
  if (error) throw mapSquadError(error);
  return { ok: true, added: Number(data) || 0 };
}

async function removeSquadMember(rawSquad, rawUser) {
  await requireSession();
  const { error } = await requireClient().rpc('remove_squad_member', { p_squad: squadId(rawSquad), p_user: userId(rawUser) });
  if (error) throw mapSquadError(error);
  return { ok: true };
}

async function leaveSquad(rawSquad) {
  await requireSession();
  const { error } = await requireClient().rpc('leave_squad', { p_squad: squadId(rawSquad) });
  if (error) throw mapSquadError(error);
  return { ok: true };
}

async function renameSquad(rawSquad, rawName) {
  await requireSession();
  const { error } = await requireClient().rpc('rename_squad', { p_squad: squadId(rawSquad), p_name: squadName(rawName) });
  if (error) throw mapSquadError(error);
  return { ok: true };
}

async function deleteSquad(rawSquad) {
  await requireSession();
  const { error } = await requireClient().rpc('delete_squad', { p_squad: squadId(rawSquad) });
  if (error) throw mapSquadError(error);
  return { ok: true };
}

/** Grup mesajları (eskiden yeniye); opts: { after?, before? } (sohbetle aynı) */
async function getSquadMessages(rawSquad, opts = {}) {
  const session = await requireSession();
  const me = session.user.id;
  const id = squadId(rawSquad);
  const after = isoTime(opts?.after);
  const before = isoTime(opts?.before);
  let q = requireClient().from('squad_messages').select(SQUAD_MESSAGE_COLUMNS).eq('squad_id', id);
  if (after) q = q.gt('created_at', after);
  if (before) q = q.lt('created_at', before);
  q = after ? q.order('created_at', { ascending: true }).limit(200) : q.order('created_at', { ascending: false }).limit(MESSAGE_PAGE);
  const { data, error } = await q;
  if (error) throw mapSquadError(error);
  const rows = after ? data : [...data].reverse();
  return { messages: rows.map((r) => toSquadMessage(r, me)), hasMore: !after && data.length === MESSAGE_PAGE };
}

async function sendSquadMessage(rawSquad, rawBody, rawAttachment) {
  const session = await requireSession();
  const me = session.user.id;
  const id = squadId(rawSquad);
  if (typeof rawBody !== 'string') fail('invalidInput');
  let attachment = null;
  if (rawAttachment != null) {
    attachment = sanitizeSquadAttachment(rawAttachment);
    if (!attachment) fail('invalidShare');
  }
  const body = rawBody.replace(/\r\n?/g, '\n').trim();
  if (!body) fail('emptyMessage');
  if (body.length > MESSAGE_MAX) fail('messageTooLong');
  const row = { squad_id: id, sender_id: me, body };
  if (attachment) row.attachment = attachment;
  const { data, error } = await requireClient().from('squad_messages').insert(row).select(SQUAD_MESSAGE_COLUMNS).single();
  if (error) throw mapSquadError(error);
  return { ok: true, message: toSquadMessage(data, me) };
}

async function markSquadRead(rawSquad) {
  await requireSession();
  const { error } = await requireClient().rpc('mark_squad_read', { p_squad: squadId(rawSquad) });
  if (error) throw mapSquadError(error);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Canlı durum (presence): çevrimiçi / oynuyor; neyin görüneceğini kullanıcı seçer
// ---------------------------------------------------------------------------

const PRESENCE_KEY = 'presence';
const PRESENCE_DEFAULTS = Object.freeze({ enabled: true, showGame: true, showServer: false });
const PRESENCE_HEARTBEAT_MS = 60 * 1000;
const PRESENCE_TTL_MS = 3 * 60 * 1000;
const SERVER_RE = /^[a-z0-9.-]{1,255}(:[0-9]{1,5})?$/;
let presencePublished = false; // sunucuda bizim satırımız var mı (kapanışta silinsin)
let presenceAvailable = true; // supabase/presence.sql çalıştırılmamışsa sessizce kapalı
let presenceTimer = null;
let presenceQueue = Promise.resolve();
const queuePresence = (fn) => {
  presenceQueue = presenceQueue.then(fn, fn).catch(() => {});
  return presenceQueue;
};

function getPresenceSettings() {
  const raw = store.get(PRESENCE_KEY) ?? {};
  const bool = (v, d) => (typeof v === 'boolean' ? v : d);
  return {
    enabled: bool(raw.enabled, PRESENCE_DEFAULTS.enabled),
    showGame: bool(raw.showGame, PRESENCE_DEFAULTS.showGame),
    showServer: bool(raw.showServer, PRESENCE_DEFAULTS.showServer),
  };
}

async function setPresenceSettings(partial) {
  const next = { ...getPresenceSettings() };
  for (const key of ['enabled', 'showGame', 'showServer']) {
    if (typeof partial?.[key] === 'boolean') next[key] = partial[key];
  }
  store.set(PRESENCE_KEY, next);
  await publishPresence();
  return { ok: true, settings: next };
}

const isPresenceMissing = (err) => {
  const code = String(err?.code ?? '');
  return code === '42P01' || code === 'PGRST205' || /presence/.test(String(err?.message ?? '')) && code.startsWith('PGRST');
};

/** Gizlilik ayarlarına göre gönderilecek satır (yalnızca izin verilen alanlar) */
function presenceRow(userId, prefs) {
  const game = activity.current();
  const row = { user_id: userId, status: game ? 'playing' : 'online', mc_version: null, loader: null, profile_name: null, server: null, hosting: false };
  if (game && prefs.showGame) {
    row.mc_version = VERSION_RE.test(game.mcVersion ?? '') ? game.mcVersion : null;
    row.loader = WORLD_LOADERS.has(game.loader) ? game.loader : null;
    row.profile_name = cleanProfileName(game.profileName);
    row.hosting = Boolean(lanHost.current());
    if (prefs.showServer && game.server && SERVER_RE.test(game.server)) row.server = game.server;
  }
  return row;
}

/** Durumu sunucuya yazar (kapalıysa siler). Ağ hataları sessiz: bir sonraki nabız tekrar dener. */
function publishPresence() {
  return queuePresence(async () => {
    const c = getClient();
    if (!c || !presenceAvailable) return;
    let session;
    try {
      session = await currentSession();
    } catch {
      return;
    }
    if (!session) return;
    const prefs = getPresenceSettings();
    if (!prefs.enabled) {
      const { error } = await c.from('presence').delete().eq('user_id', session.user.id);
      if (!error) presencePublished = false;
      return;
    }
    const { error } = await c.from('presence').upsert(presenceRow(session.user.id, prefs), { onConflict: 'user_id' });
    if (error && isPresenceMissing(error)) presenceAvailable = false;
    else if (!error) presencePublished = true;
  });
}

/** Çıkış / kapanış: satırı sil (arkadaşlar hemen çevrimdışı görür) */
function clearPresence() {
  return queuePresence(async () => {
    const c = getClient();
    if (!c || !presencePublished) return;
    try {
      const session = await currentSession();
      if (session) await c.from('presence').delete().eq('user_id', session.user.id);
    } catch {
      // yok say: 3 dk sonra zaten çevrimdışı görünür
    }
    presencePublished = false;
  });
}

/** Arkadaşların durumları: Map<userId, presence> (tablo yoksa boş) */
async function friendPresence(c, ids) {
  const out = new Map();
  if (!ids.length || !presenceAvailable) return out;
  const { data, error } = await c
    .from('presence')
    .select('user_id, status, mc_version, loader, profile_name, server, hosting, updated_at')
    .in('user_id', ids);
  if (error) {
    if (isPresenceMissing(error)) presenceAvailable = false;
    return out;
  }
  for (const row of data ?? []) {
    if (Date.now() - Date.parse(row.updated_at) > PRESENCE_TTL_MS) continue;
    const playing = row.status === 'playing';
    out.set(row.user_id, {
      state: playing ? 'playing' : 'online',
      mcVersion: playing && VERSION_RE.test(row.mc_version ?? '') ? row.mc_version : null,
      loader: playing && WORLD_LOADERS.has(row.loader) ? row.loader : null,
      profileName: playing ? cleanProfileName(row.profile_name) : null,
      server: playing && typeof row.server === 'string' && SERVER_RE.test(row.server.toLowerCase()) ? row.server.toLowerCase() : null,
      hosting: playing && row.hosting === true,
    });
  }
  return out;
}

function watchPresence() {
  activity.events.on('change', () => publishPresence());
  lanHost.events.on('hosted', () => publishPresence());
  lanHost.events.on('closed', () => publishPresence());
  presenceTimer = setInterval(() => publishPresence(), PRESENCE_HEARTBEAT_MS);
  presenceTimer.unref?.();
  publishPresence();
}

function watchHostedWorlds() {
  lanHost.events.on('hosted', (world) => announceWorld(world));
  lanHost.events.on('closed', () => withdrawWorld());
  // Uygulama kapanırken ilan geri çekilsin (en fazla 3 sn beklenir)
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    if (!announced && !presencePublished) {
      stopFriendWorldsRealtime().catch(() => {});
      return;
    }
    event.preventDefault();
    quitting = true;
    clearInterval(presenceTimer);
    Promise.race([
      Promise.all([withdrawWorld(), clearPresence(), stopFriendWorldsRealtime()]),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]).finally(() => app.quit());
  });
}

function registerSocialIpc(trustedWindow, windowGetter = () => null) {
  getWindow = typeof windowGetter === 'function' ? windowGetter : () => null;
  watchHostedWorlds();
  watchPresence();
  const guard = (handler) => async (event, ...args) => {
    if (!trustedWindow(event)) return { error: 'unauthorized' };
    try {
      return await handler(...args);
    } catch (err) {
      return toResult(err);
    }
  };

  ipcMain.handle('social:getSession', guard(getSession));
  ipcMain.handle('social:checkUsername', guard(checkUsername));
  ipcMain.handle('social:signUp', guard(signUp));
  ipcMain.handle('social:signIn', guard(signIn));
  ipcMain.handle('social:signOut', guard(signOut));
  ipcMain.handle('social:listFriends', guard(listFriends));
  ipcMain.handle('social:sendFriendRequest', guard(sendFriendRequest));
  ipcMain.handle('social:acceptRequest', guard(acceptRequest));
  ipcMain.handle('social:removeFriendship', guard(removeFriendship));
  // Dosya seçme penceresi IPC'yi gönderen pencereye bağlanır
  ipcMain.handle('social:pickAvatar', async (event) => {
    const win = trustedWindow(event);
    if (!win) return { error: 'unauthorized' };
    try {
      return await pickAvatar(win);
    } catch (err) {
      return toResult(err);
    }
  });
  ipcMain.handle('social:uploadAvatar', guard(uploadAvatar));
  ipcMain.handle('social:discardAvatar', guard(discardAvatar));
  ipcMain.handle('social:removeAvatar', guard(removeAvatar));
  ipcMain.handle('social:listConversations', guard(listConversations));
  ipcMain.handle('social:getMessages', guard(getMessages));
  ipcMain.handle('social:sendMessage', guard(sendMessage));
  ipcMain.handle('social:markRead', guard(markRead));
  ipcMain.handle('social:listFriendWorlds', guard(listFriendWorlds));
  ipcMain.handle('social:retryAnnounceWorld', guard(() => retryAnnounceWorld()));
  ipcMain.handle('social:getPresenceSettings', guard(async () => ({ settings: getPresenceSettings(), available: presenceAvailable })));
  ipcMain.handle('social:setPresenceSettings', guard(setPresenceSettings));
  ipcMain.handle('social:listSquads', guard(listSquads));
  ipcMain.handle('social:createSquad', guard(createSquad));
  ipcMain.handle('social:addSquadMembers', guard(addSquadMembers));
  ipcMain.handle('social:removeSquadMember', guard(removeSquadMember));
  ipcMain.handle('social:leaveSquad', guard(leaveSquad));
  ipcMain.handle('social:renameSquad', guard(renameSquad));
  ipcMain.handle('social:deleteSquad', guard(deleteSquad));
  ipcMain.handle('social:getSquadMessages', guard(getSquadMessages));
  ipcMain.handle('social:sendSquadMessage', guard(sendSquadMessage));
  ipcMain.handle('social:markSquadRead', guard(markSquadRead));
  ipcMain.handle('social:shareableWorlds', guard(async () => shareableWorlds()));
}

module.exports = {
  registerSocialIpc,
  getSession,
  checkUsername,
  signUp,
  signIn,
  signOut,
  listFriends,
  sendFriendRequest,
  acceptRequest,
  removeFriendship,
  pickAvatar,
  uploadAvatar,
  discardAvatar,
  removeAvatar,
  listFriendWorlds,
  getFriendWorld,
  downloadWorldFiles,
  announceWorld,
  withdrawWorld,
  retryAnnounceWorld,
  startFriendWorldsRealtime,
  stopFriendWorldsRealtime,
  isMeaningfulWorldChange,
  getPresenceSettings,
  setPresenceSettings,
  publishPresence,
  listConversations,
  getMessages,
  sendMessage,
  markRead,
  listSquads,
  createSquad,
  addSquadMembers,
  removeSquadMember,
  leaveSquad,
  renameSquad,
  deleteSquad,
  getSquadMessages,
  sendSquadMessage,
  markSquadRead,
  sanitizeSquadAttachment,
  shareableWorlds,
};
