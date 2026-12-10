const { app, ipcMain } = require('electron');

// ---------------------------------------------------------------------------
// Otomatik güncelleme: herkese açık GitHub reposunun Releases bölümünden (electron-updater).
// Repo açık olduğu için izin/token gerekmez.
// ---------------------------------------------------------------------------

const OWNER = 'zv7f2p98xb-lang';
const REPO = 'haku-launcher';
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 saatte bir
const FIRST_CHECK_DELAY_MS = 8000;

/** { state, version, newVersion?, percent?, error? } — state:
 *  'unsupported' | 'idle' | 'checking' | 'upToDate' | 'downloading' | 'downloaded' | 'error' */
let status = { state: app.isPackaged ? 'idle' : 'unsupported', version: app.getVersion() };
let updater = null;
let notify = () => {};

function setStatus(patch) {
  status = { version: app.getVersion(), ...patch };
  notify(status);
}

function classify(err) {
  const msg = String(err?.message ?? err);
  if (/\b(403|429)\b|rate limit/i.test(msg)) return 'rateLimit';
  if (/\b404\b|No published versions|Unable to find latest version/i.test(msg)) return 'noRelease';
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|net::/i.test(msg)) return 'network';
  console.error('[updater]', msg);
  return 'unknown';
}

function getUpdater() {
  if (updater) return updater;
  ({ autoUpdater: updater } = require('electron-updater'));
  updater.setFeedURL({ provider: 'github', owner: OWNER, repo: REPO });
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true; // indirilen güncelleme launcher kapanınca da kurulur
  updater.logger = null;

  updater.on('checking-for-update', () => setStatus({ state: 'checking' }));
  updater.on('update-not-available', () => setStatus({ state: 'upToDate' }));
  updater.on('update-available', (info) => setStatus({ state: 'downloading', newVersion: info.version, percent: 0 }));
  updater.on('download-progress', (p) =>
    setStatus({ state: 'downloading', newVersion: status.newVersion, percent: Math.round(p.percent ?? 0) }),
  );
  updater.on('update-downloaded', (info) => setStatus({ state: 'downloaded', newVersion: info.version }));
  updater.on('error', (err) => setStatus({ state: 'error', error: classify(err) }));
  return updater;
}

let checking = false;
async function check() {
  if (!app.isPackaged || checking) return status;
  if (status.state === 'downloading' || status.state === 'downloaded') return status;
  checking = true;
  try {
    setStatus({ state: 'checking' });
    const result = await getUpdater().checkForUpdates();
    // İndirme hatası zaten 'error' olayıyla bildirilir; söz yakalanmadan kalmasın
    result?.downloadPromise?.catch(() => {});
  } catch (err) {
    setStatus({ state: 'error', error: classify(err) });
  } finally {
    checking = false;
  }
  return status;
}

function registerUpdaterIpc(trustedWindow, getWindow) {
  notify = (payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('updates:status', payload);
  };

  ipcMain.handle('updates:status', (event) => (trustedWindow(event) ? status : { error: 'unauthorized' }));
  ipcMain.handle('updates:check', (event) => (trustedWindow(event) ? check() : { error: 'unauthorized' }));
  ipcMain.handle('updates:install', (event) => {
    if (!trustedWindow(event) || status.state !== 'downloaded') return { error: 'unavailable' };
    // Pencereler kapanırken kapanma olaylarının işlenmesi için bir sonraki turda kur
    setImmediate(() => getUpdater().quitAndInstall(false, true));
    return { ok: true };
  });

  if (app.isPackaged) {
    setTimeout(check, FIRST_CHECK_DELAY_MS);
    setInterval(check, CHECK_INTERVAL_MS).unref?.();
  }
}

module.exports = { registerUpdaterIpc };
