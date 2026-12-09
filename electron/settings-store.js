const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

/**
 * userData içinde tutulan küçük, kalıcı JSON ayar deposu.
 * (electron-store v9+ yalnızca ESM olduğu için CommonJS main'de basit bir çözüm tercih edildi.)
 */
let cache = null;

const filePath = () => path.join(app.getPath('userData'), 'haku-settings.json');

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(filePath(), 'utf8'));
    if (typeof cache !== 'object' || cache === null) cache = {};
  } catch {
    cache = {};
  }
  return cache;
}

function get(key, fallback = null) {
  const data = load();
  return key in data ? data[key] : fallback;
}

function set(key, value) {
  const data = load();
  if (value === null || value === undefined) delete data[key];
  else data[key] = value;

  // Yarım yazılmış dosya kalmasın diye önce geçici dosyaya yaz, sonra taşı
  const target = filePath();
  const tmp = `${target}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, target);
}

module.exports = { get, set };
