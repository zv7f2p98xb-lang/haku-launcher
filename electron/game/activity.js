// Açık oyunun ne yaptığı (canlı durum için): hangi sürüm/profil, tek oyunculu mu, hangi sunucuya bağlı.
// Sunucu, Minecraft'ın kendi kaydındaki "Connecting to <host>, <port>" satırından okunur.
const { EventEmitter } = require('node:events');

const SERVER_RE = /^[A-Za-z0-9.-]{1,255}$/;
const events = new EventEmitter();
let current = null; // { mcVersion, loader, profileName, server, singleplayer }

const snapshot = () => (current ? { ...current } : null);
const emit = () => events.emit('change', snapshot());

function start({ mcVersion, loader, profileName }) {
  current = { mcVersion, loader, profileName: profileName ?? null, server: null, singleplayer: false };
  emit();
}

function setServer(server, singleplayer) {
  if (!current || (current.server === server && current.singleplayer === singleplayer)) return;
  current = { ...current, server, singleplayer };
  emit();
}

function feed(chunk) {
  if (!current) return;
  for (const line of String(chunk).split(/\r?\n/)) {
    const connect = /Connecting to ([A-Za-z0-9.-]+), (\d{1,5})\s*$/.exec(line);
    if (connect && SERVER_RE.test(connect[1])) {
      const port = Number(connect[2]);
      setServer(port === 25565 ? connect[1].toLowerCase() : `${connect[1].toLowerCase()}:${port}`, false);
    } else if (/Starting integrated minecraft server/i.test(line)) {
      setServer(null, true);
    } else if (/\bStopping server\b/.test(line)) {
      setServer(null, false);
    }
  }
}

function stop() {
  if (!current) return;
  current = null;
  emit();
}

module.exports = { events, start, feed, stop, current: snapshot };
