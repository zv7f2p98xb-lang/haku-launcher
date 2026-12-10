const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');

const store = require('../settings-store');
const { GameError } = require('./versions');

// ---------------------------------------------------------------------------
// Hızlı Sunucu Girişi: favori sunucu listesi (haku-settings.json → "servers") ve durum sorgusu
// ---------------------------------------------------------------------------

const STORE_KEY = 'servers';
const MAX_SERVERS = 30;
const PING_TIMEOUT_MS = 5000;

/** "play.example.com", "1.2.3.4:25566", "[::1]:25565" → { host, port } ; geçersizse null */
function parseAddress(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim().toLowerCase();
  if (!value || value.length > 260) return null;
  let host;
  let port = null;
  const v6 = value.match(/^\[([0-9a-f:.]+)\](?::(\d{1,5}))?$/);
  if (v6) {
    [, host, port] = v6;
    if (net.isIPv6(host) === false) return null;
  } else {
    const m = value.match(/^([a-z0-9.-]+)(?::(\d{1,5}))?$/);
    if (!m) return null;
    [, host, port] = m;
    const labels = host.split('.');
    if (host.length > 253 || labels.some((l) => !l || l.length > 63 || l.startsWith('-') || l.endsWith('-'))) return null;
  }
  const portNum = port ? Number(port) : null;
  if (portNum !== null && (portNum < 1 || portNum > 65535)) return null;
  return { host, port: portNum };
}

/** Oyuna verilecek "host:port" (port yoksa yalnızca host; oyun SRV kaydını kendisi çözer) */
function formatAddress({ host, port }) {
  const h = host.includes(':') ? `[${host}]` : host;
  return port ? `${h}:${port}` : h;
}

function sanitizeName(name, fallback) {
  const clean = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32) : '';
  return clean || fallback;
}

function listServers() {
  const raw = store.get(STORE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => typeof s?.id === 'string' && /^[a-z0-9]{12}$/.test(s.id) && parseAddress(s.address))
    .map((s) => ({
      id: s.id,
      name: sanitizeName(s.name, s.address),
      address: formatAddress(parseAddress(s.address)),
      profileId: typeof s.profileId === 'string' ? s.profileId : null,
      addedAt: Number(s.addedAt) || 0,
      lastJoined: Number(s.lastJoined) || null,
    }));
}

function addServer({ name, address, profileId } = {}) {
  const parsed = parseAddress(address);
  if (!parsed) throw new GameError('invalidServerAddress');
  const servers = listServers();
  if (servers.length >= MAX_SERVERS) throw new GameError('tooManyServers');
  const formatted = formatAddress(parsed);
  if (servers.some((s) => s.address === formatted)) throw new GameError('serverExists');
  const server = {
    id: crypto.randomBytes(9).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(12, '0').slice(0, 12),
    name: sanitizeName(name, formatted),
    address: formatted,
    profileId: typeof profileId === 'string' ? profileId : null,
    addedAt: Date.now(),
    lastJoined: null,
  };
  store.set(STORE_KEY, [...servers, server]);
  return { server, servers: listServers() };
}

function updateServer(id, patch = {}) {
  const servers = listServers();
  const server = servers.find((s) => s.id === id);
  if (!server) throw new GameError('serverNotFound');
  if ('name' in patch) server.name = sanitizeName(patch.name, server.address);
  if ('address' in patch) {
    const parsed = parseAddress(patch.address);
    if (!parsed) throw new GameError('invalidServerAddress');
    const formatted = formatAddress(parsed);
    if (servers.some((s) => s.id !== id && s.address === formatted)) throw new GameError('serverExists');
    server.address = formatted;
  }
  if ('profileId' in patch) server.profileId = typeof patch.profileId === 'string' ? patch.profileId : null;
  if ('lastJoined' in patch) server.lastJoined = Number(patch.lastJoined) || null;
  store.set(STORE_KEY, servers);
  return { server, servers: listServers() };
}

function removeServer(id) {
  const servers = listServers();
  if (!servers.some((s) => s.id === id)) throw new GameError('serverNotFound');
  store.set(STORE_KEY, servers.filter((s) => s.id !== id));
  return { servers: listServers() };
}

function getServer(id) {
  const server = listServers().find((s) => s.id === id);
  if (!server) throw new GameError('serverNotFound');
  return server;
}

// ---------------------------------------------------------------------------
// Sunucu durumu (Server List Ping, 1.7+ protokolü)
// ---------------------------------------------------------------------------

function varint(n) {
  const out = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}

function readVarint(buf, offset) {
  let value = 0;
  let shift = 0;
  for (let i = 0; i < 5; i++) {
    if (offset + i >= buf.length) return null;
    const b = buf[offset + i];
    value |= (b & 0x7f) << shift;
    if (!(b & 0x80)) return { value, size: i + 1 };
    shift += 7;
  }
  throw new Error('varint too long');
}

const packet = (...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([varint(body.length), body]);
};

async function resolveTarget({ host, port }) {
  if (port || net.isIP(host)) return { host, port: port ?? 25565 };
  try {
    const [srv] = await dns.resolveSrv(`_minecraft._tcp.${host}`);
    if (srv?.name) return { host: srv.name, port: srv.port };
  } catch {
    /* SRV kaydı yok */
  }
  return { host, port: 25565 };
}

/** MOTD'yi (metin ya da sohbet bileşeni) düz metne çevirir */
function flattenMotd(desc) {
  if (typeof desc === 'string') return desc;
  if (!desc || typeof desc !== 'object') return '';
  let text = typeof desc.text === 'string' ? desc.text : '';
  if (typeof desc.translate === 'string' && !text) text = desc.translate;
  if (Array.isArray(desc.extra)) text += desc.extra.map(flattenMotd).join('');
  return text;
}

function pingServer(address) {
  const parsed = parseAddress(address);
  if (!parsed) return Promise.reject(new GameError('invalidServerAddress'));
  return resolveTarget(parsed).then(
    (target) =>
      new Promise((resolve) => {
        const started = Date.now();
        const socket = net.createConnection({ host: target.host, port: target.port });
        let data = Buffer.alloc(0);
        let done = false;
        const finish = (result) => {
          if (done) return;
          done = true;
          socket.destroy();
          resolve(result);
        };
        socket.setTimeout(PING_TIMEOUT_MS, () => finish({ online: false }));
        socket.on('error', () => finish({ online: false }));
        socket.on('connect', () => {
          const hostBuf = Buffer.from(parsed.host, 'utf8');
          const portBuf = Buffer.alloc(2);
          portBuf.writeUInt16BE(target.port);
          // Handshake (protokol -1 = durum sorgusu) + Status Request
          socket.write(packet(varint(0), varint(-1 >>> 0), varint(hostBuf.length), hostBuf, portBuf, varint(1)));
          socket.write(packet(varint(0)));
        });
        socket.on('data', (chunk) => {
          data = Buffer.concat([data, chunk]);
          if (data.length > 512 * 1024) return finish({ online: false });
          try {
            const len = readVarint(data, 0);
            if (!len || data.length < len.size + len.value) return;
            let off = len.size;
            const id = readVarint(data, off);
            off += id.size;
            const strLen = readVarint(data, off);
            off += strLen.size;
            const json = JSON.parse(data.toString('utf8', off, off + strLen.value));
            const favicon = typeof json.favicon === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/.test(json.favicon) && json.favicon.length < 64 * 1024 ? json.favicon : null;
            finish({
              online: true,
              latency: Date.now() - started,
              version: typeof json.version?.name === 'string' ? json.version.name.slice(0, 64) : null,
              protocol: Number(json.version?.protocol) || null,
              players: { online: Number(json.players?.online) || 0, max: Number(json.players?.max) || 0 },
              motd: flattenMotd(json.description).replace(/§./g, '').slice(0, 200),
              favicon,
            });
          } catch {
            finish({ online: false });
          }
        });
      }),
  );
}

module.exports = { parseAddress, formatAddress, listServers, addServer, updateServer, removeServer, getServer, pingServer };
