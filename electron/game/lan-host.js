// Açık oyunun çıktısını izler: e4mc dünyayı internete açınca adresi yakalar, kapanınca bildirir.
// Sosyal modül bu olaylarla adresi arkadaşlara ilan eder (bkz. electron/social/index.js).
const { EventEmitter } = require('node:events');

const E4MC_PROJECT_ID = 'qANg5Jrr';
const E4MC_ADDRESS_RE = /^[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.e4mc\.link$/;
const E4MC_LOG_RE = /(?:Domain assigned:|Local game hosted on domain)\s*\[?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.e4mc\.link)(?![A-Za-z0-9-]|(?:\.[A-Za-z0-9-]))/i;
const MOD_LOADERS = new Set(['fabric', 'quilt', 'forge', 'neoforge']);
const MAX_REMAINDER = 4096;

const isE4mcAddress = (v) => typeof v === 'string' && v.length <= 253 && E4MC_ADDRESS_RE.test(v);

const events = new EventEmitter();
let context = null; // { profileId, profileName, mcVersion, loader }
let hosted = null; // { address, ...context }
let remainder = '';

/** Oyun başladı: hangi profil/sürüm olduğunu hatırla */
function start(ctx) {
  stop();
  context = ctx;
}

/** Oyun çıktısından bir parça (birden çok satır veya yarım satır olabilir) */
function feed(chunk) {
  if (!context) return;
  const lines = (remainder + String(chunk)).split(/\r?\n/);
  remainder = lines.pop() ?? '';
  if (remainder.length > MAX_REMAINDER) remainder = remainder.slice(-MAX_REMAINDER);
  for (const line of lines) {
    const assigned = E4MC_LOG_RE.exec(line);
    if (assigned) {
      const address = assigned[1].toLowerCase();
      if (isE4mcAddress(address) && hosted?.address !== address) {
        hosted = { ...context, address };
        events.emit('hosted', hosted);
      }
      continue;
    }
    // e4mc'yi durdurma ya da dünyadan çıkma (entegre sunucu kapanır)
    if (hosted && (/Local game no longer publicly hosted/.test(line) || /\bStopping server\b/.test(line))) {
      hosted = null;
      events.emit('closed');
    }
  }
}

/** Oyun kapandı */
function stop() {
  context = null;
  remainder = '';
  if (hosted) {
    hosted = null;
    events.emit('closed');
  }
}

const current = () => hosted;

module.exports = { events, start, feed, stop, current, isE4mcAddress, E4MC_PROJECT_ID, MOD_LOADERS };
