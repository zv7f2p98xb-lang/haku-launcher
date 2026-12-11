const { app, ipcMain } = require('electron');
const { getClient, currentSession, isNetworkError } = require('./client');
const { getConfig } = require('./config');

/**
 * Sesli sohbet (supabase/voice.sql).
 * Ses WebRTC ile doğrudan kullanıcılar arasında gider (renderer'da). Bu modül yalnızca:
 *  - odaya katılma/ayrılma (voice_sessions satırı + Realtime özel kanalı),
 *  - bağlantı kurulum mesajlarını (offer/answer/ICE) kanal üzerinden iletme,
 *  - odadakiler listesini (Realtime presence) renderer'a bildirme işlerini yapar.
 * Oda adları: voice:sq:<squad> ve voice:dm:<küçük uuid>:<büyük uuid>. Erişimi RLS (voice_room_allowed) denetler.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEARTBEAT_MS = 20 * 1000;
const SESSION_TTL_MS = 60 * 1000;
const JOIN_TIMEOUT_MS = 15 * 1000;
const SDP_MAX = 30000;
const MAX_PEERS = 10;

class VoiceError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}
const fail = (code) => {
  throw new VoiceError(code);
};

function mapError(err) {
  if (err instanceof VoiceError) return err;
  if (isNetworkError(err)) return new VoiceError('network');
  const code = String(err?.code ?? '');
  const msg = String(err?.message ?? '');
  if (code === '42P01' || code === 'PGRST205') return new VoiceError('notSetUp');
  if (code === '42501' || /row-level security/i.test(msg)) return new VoiceError('notAllowed');
  console.error('[voice]', code, msg);
  return new VoiceError('unknown');
}

const uuid = (v) => (typeof v === 'string' && UUID_RE.test(v) ? v.toLowerCase() : fail('invalidInput'));

/** Renderer'ın hedefi → oda adı. target: { type: 'squad', squadId } | { type: 'dm', friendId } */
function roomFor(target, me) {
  if (target?.type === 'squad') return `voice:sq:${uuid(target.squadId)}`;
  if (target?.type === 'dm') {
    const other = uuid(target.friendId);
    if (other === me) fail('invalidInput');
    const [a, b] = [me, other].sort();
    return `voice:dm:${a}:${b}`;
  }
  return fail('invalidInput');
}

/** Oda adı → renderer'ın anladığı hedef */
function targetOf(room, me) {
  const p = room.split(':');
  if (p[1] === 'sq') return { type: 'squad', squadId: p[2] };
  if (p[1] === 'dm') return { type: 'dm', friendId: p[2] === me ? p[3] : p[2] };
  return null;
}

const avatarUrl = (p) =>
  typeof p === 'string' && p ? `${getConfig().url}/storage/v1/object/public/avatars/${p.split('/').map(encodeURIComponent).join('/')}` : null;

const userCache = new Map(); // id → { id, username, avatarUrl }
async function usersById(ids) {
  const missing = ids.filter((id) => !userCache.has(id));
  if (missing.length) {
    const { data } = await getClient().from('haku_users').select('id, username, avatar_path').in('id', missing);
    for (const r of data ?? []) userCache.set(r.id, { id: r.id, username: r.username, avatarUrl: avatarUrl(r.avatar_path) });
  }
  return ids.map((id) => userCache.get(id) ?? { id, username: null, avatarUrl: null });
}

// --- Oda durumu (tek oda) ---
let current = null; // { room, me, channel, muted, heartbeat, peers: Map }
let sendToRenderer = () => {};
let windowRef = null;

function emitState(extra = {}) {
  sendToRenderer('voice:state', current ? { status: current.status, room: current.room, target: targetOf(current.room, current.me), muted: current.muted, ...extra } : { status: 'idle', ...extra });
}

async function emitPeers() {
  if (!current) return;
  const state = current.channel.presenceState();
  const ids = Object.keys(state).filter((k) => UUID_RE.test(k) && k !== current.me).slice(0, MAX_PEERS);
  const users = await usersById(ids);
  current.peers = new Map(ids.map((id) => [id, true]));
  sendToRenderer('voice:peers', {
    room: current.room,
    peers: users.map((u) => ({ ...u, muted: Boolean(state[u.id]?.[0]?.muted) })),
  });
}

async function heartbeat() {
  if (!current) return;
  const { error } = await getClient().from('voice_sessions').upsert({ user_id: current.me, room: current.room, muted: current.muted });
  if (error) console.error('[voice] heartbeat', error.message);
}

function setThrottling(inVoice) {
  // Oyun açıkken pencere gizlenebilir; arka planda ses ve zamanlayıcılar yavaşlamasın
  if (windowRef && !windowRef.isDestroyed()) windowRef.webContents.setBackgroundThrottling(!inVoice);
}

async function leave() {
  const prev = current;
  if (!prev) return { ok: true };
  current = null;
  clearInterval(prev.heartbeat);
  setThrottling(false);
  emitState();
  const c = getClient();
  await Promise.allSettled([c.removeChannel(prev.channel), c.from('voice_sessions').delete().eq('user_id', prev.me)]);
  return { ok: true };
}

async function join(target) {
  const session = (await currentSession().catch((e) => fail(isNetworkError(e) ? 'network' : 'unknown'))) ?? fail('notSignedIn');
  const me = session.user.id;
  const room = roomFor(target, me);
  if (current?.room === room) return { ok: true, room, me, target: targetOf(room, me) };
  await leave();
  const c = getClient();

  // Önce oturum satırı: RLS odaya girme hakkını burada denetler
  const { error } = await c.from('voice_sessions').upsert({ user_id: me, room, muted: false });
  if (error) throw mapError(error);

  await c.realtime.setAuth(session.access_token);
  const channel = c.channel(room, { config: { private: true, broadcast: { self: false, ack: false }, presence: { key: me } } });
  const state = { room, me, channel, muted: false, status: 'connecting', heartbeat: null, peers: new Map() };
  current = state;
  emitState();

  channel
    .on('presence', { event: 'sync' }, () => current === state && emitPeers().catch(() => {}))
    .on('broadcast', { event: 'sig' }, ({ payload }) => {
      if (current !== state || !payload || payload.to !== me || !UUID_RE.test(payload.from ?? '')) return;
      if (!state.peers.has(payload.from)) return;
      const signal = sanitizeSignal(payload.signal);
      if (signal) sendToRenderer('voice:signal', { from: payload.from, signal });
    });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new VoiceError('timeout')), JOIN_TIMEOUT_MS);
    channel.subscribe(async (status, err) => {
      if (current !== state) return;
      if (status === 'SUBSCRIBED') {
        clearTimeout(timer);
        state.status = 'connected';
        await channel.track({ muted: state.muted, at: Date.now() });
        emitState();
        resolve();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        // Bağlıyken düşerse istemci kendisi yeniden bağlanır; ilk katılımda hata
        if (state.status === 'connecting') {
          clearTimeout(timer);
          reject(new VoiceError(/unauthorized|permission/i.test(String(err?.message ?? '')) ? 'notAllowed' : 'network'));
        } else {
          state.status = 'reconnecting';
          emitState();
        }
      }
    });
  }).catch(async (err) => {
    if (current === state) await leave();
    throw err;
  });

  state.heartbeat = setInterval(() => heartbeat().catch(() => {}), HEARTBEAT_MS);
  setThrottling(true);
  return { ok: true, room, me, target: targetOf(room, me) };
}

function sanitizeSignal(s) {
  if (!s || typeof s !== 'object') return null;
  if ((s.type === 'offer' || s.type === 'answer') && typeof s.sdp === 'string' && s.sdp.length <= SDP_MAX) return { type: s.type, sdp: s.sdp };
  if (s.type === 'ice') {
    const c = s.candidate;
    if (c === null) return { type: 'ice', candidate: null };
    if (!c || typeof c.candidate !== 'string' || c.candidate.length > 2000) return null;
    return {
      type: 'ice',
      candidate: {
        candidate: c.candidate,
        sdpMid: typeof c.sdpMid === 'string' && c.sdpMid.length <= 64 ? c.sdpMid : null,
        sdpMLineIndex: Number.isInteger(c.sdpMLineIndex) && c.sdpMLineIndex >= 0 && c.sdpMLineIndex < 16 ? c.sdpMLineIndex : null,
      },
    };
  }
  if (s.type === 'bye') return { type: 'bye' };
  return null;
}

async function signal(to, raw) {
  if (!current || current.status === 'connecting') fail('notInRoom');
  const peer = uuid(to);
  if (!current.peers.has(peer)) fail('invalidInput');
  const sig = sanitizeSignal(raw) ?? fail('invalidInput');
  const res = await current.channel.send({ type: 'broadcast', event: 'sig', payload: { from: current.me, to: peer, signal: sig } });
  return res === 'ok' ? { ok: true } : { error: 'network' };
}

async function setMuted(muted) {
  if (!current) fail('notInRoom');
  current.muted = Boolean(muted);
  await current.channel.track({ muted: current.muted, at: Date.now() }).catch(() => {});
  heartbeat().catch(() => {});
  emitState();
  return { ok: true, muted: current.muted };
}

/** Görebildiğim odalardaki aktif kişiler → { rooms: [{ room, target, users: [...] }] } */
async function listRooms() {
  const session = await currentSession().catch(() => null);
  if (!session) return { rooms: [] };
  const me = session.user.id;
  const since = new Date(Date.now() - SESSION_TTL_MS).toISOString();
  const { data, error } = await getClient().from('voice_sessions').select('user_id, room, muted, joined_at').gte('heartbeat_at', since).limit(500);
  if (error) throw mapError(error);
  const users = await usersById([...new Set(data.map((r) => r.user_id))]);
  const byId = new Map(users.map((u) => [u.id, u]));
  const rooms = new Map();
  for (const r of data) {
    if (!rooms.has(r.room)) rooms.set(r.room, { room: r.room, target: targetOf(r.room, me), users: [] });
    rooms.get(r.room).users.push({ ...byId.get(r.user_id), muted: r.muted, joinedAt: r.joined_at, me: r.user_id === me });
  }
  return { rooms: [...rooms.values()] };
}

function registerVoiceIpc(trustedWindow, getWindow) {
  sendToRenderer = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  const guard = (handler) => async (event, ...args) => {
    const win = trustedWindow(event);
    if (!win) return { error: 'unauthorized' };
    windowRef = win;
    try {
      return await handler(...args);
    } catch (err) {
      return { error: mapError(err).code };
    }
  };
  ipcMain.handle('voice:join', guard((target) => join(target)));
  ipcMain.handle('voice:leave', guard(() => leave()));
  ipcMain.handle('voice:signal', guard((to, s) => signal(to, s)));
  ipcMain.handle('voice:setMuted', guard((m) => setMuted(m)));
  ipcMain.handle('voice:rooms', guard(() => listRooms()));
  ipcMain.handle('voice:state', guard(async () => (current ? { status: current.status, room: current.room, target: targetOf(current.room, current.me), muted: current.muted, me: current.me } : { status: 'idle' })));

  // Kapanırken odadan çık (en fazla 2 sn)
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting || !current) return;
    event.preventDefault();
    quitting = true;
    Promise.race([leave(), new Promise((r) => setTimeout(r, 2000))]).finally(() => app.quit());
  });
}

module.exports = { registerVoiceIpc, leaveVoice: leave, roomFor, sanitizeSignal };
