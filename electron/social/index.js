const { ipcMain } = require('electron');

const { getClient, currentSession, resetRestore, isNetworkError } = require('./client');
const sessionStore = require('./session-store');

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
  if (/rate limit/i.test(msg) || code.startsWith('over_') || err.status === 429) return new SocialError('rateLimit');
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
async function usernameOf(userId) {
  const { data, error } = await requireClient().from('haku_users').select('username').eq('id', userId).maybeSingle();
  if (error) throw mapError(error);
  return data?.username ?? null;
}

const publicUser = (user, name) => ({ id: user.id, email: user.email ?? null, username: name });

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
  return { user: publicUser(session.user, await usernameOf(session.user.id)), configured: true };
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
  return { ok: true, user: publicUser(data.user, (await usernameOf(data.user.id)) ?? name) };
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
  return { ok: true, user: publicUser(data.user, await usernameOf(data.user.id)) };
}

async function signOut() {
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
  const names = new Map();
  if (otherIds.length) {
    const { data: users, error: usersError } = await c.from('haku_users').select('id, username').in('id', otherIds);
    if (usersError) throw mapError(usersError);
    for (const u of users) names.set(u.id, u.username);
  }

  const friends = [];
  const incoming = [];
  const outgoing = [];
  for (const r of rows) {
    const otherId = r.requester_id === me ? r.addressee_id : r.requester_id;
    const item = {
      id: r.id,
      userId: otherId,
      username: names.get(otherId) ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
    if (r.status === 'accepted') friends.push(item);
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
// IPC: window.haku.social.*
// ---------------------------------------------------------------------------

function toResult(err) {
  const e = mapError(err);
  return { error: e.code, message: e.message };
}

function registerSocialIpc(trustedWindow) {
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
};
