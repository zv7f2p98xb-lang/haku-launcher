const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

// ---------------------------------------------------------------------------
// Haku hesabı oturumu (access/refresh token) — Windows'un kullanıcıya özel şifrelemesiyle
// (Electron safeStorage / DPAPI) haku-social.dat dosyasında. Desen haku-accounts.dat ile aynı.
// Şifreleme yoksa oturum yalnızca bu çalışma boyunca bellekte tutulur, diske düz yazılmaz.
// ---------------------------------------------------------------------------

const FILE = () => path.join(app.getPath('userData'), 'haku-social.dat');
const canEncrypt = () => safeStorage.isEncryptionAvailable();
let memorySession = null;

/** @returns {{ access_token: string, refresh_token: string } | null} */
function loadSession() {
  if (!canEncrypt()) return memorySession;
  try {
    const data = JSON.parse(safeStorage.decryptString(fs.readFileSync(FILE())));
    if (typeof data?.access_token === 'string' && typeof data?.refresh_token === 'string') return data;
  } catch {
    // dosya yok ya da çözülemedi → oturum yok
  }
  return null;
}

async function saveSession(session) {
  if (!session?.access_token || !session?.refresh_token) return;
  const data = { access_token: session.access_token, refresh_token: session.refresh_token };
  if (!canEncrypt()) {
    memorySession = data;
    return;
  }
  const file = FILE();
  await fsp.writeFile(`${file}.tmp`, safeStorage.encryptString(JSON.stringify(data)));
  await fsp.rename(`${file}.tmp`, file);
}

async function clearSession() {
  memorySession = null;
  await fsp.rm(FILE(), { force: true });
}

module.exports = { loadSession, saveSession, clearSession, canEncrypt };
