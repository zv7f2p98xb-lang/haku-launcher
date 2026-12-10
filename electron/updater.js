const { app, ipcMain, net } = require('electron');

// ---------------------------------------------------------------------------
// Otomatik güncelleme: herkese açık GitHub reposunun Releases bölümünden (electron-updater).
// Repo açık olduğu için izin/token gerekmez.
//
// Akış: açılışta, internet geri geldiğinde ve saatte bir kendiliğinden kontrol edilir; yeni sürüm
// arka planda indirilir. KURULUM kullanıcıya sorulmadan yapılmaz: arayüz bir onay penceresi gösterir,
// "Update now" denirse kurulur. "Later" denirse bir sonraki açılışta yeniden sorulur;
// Haku kapanırken de sessizce kurulmaz.
// ---------------------------------------------------------------------------

const OWNER = 'zv7f2p98xb-lang';
const REPO = 'haku-launcher';
const CHECK_INTERVAL_MS = 60 * 60 * 1000; // saatte bir
const FIRST_CHECK_DELAY_MS = 5000;
// Arka arkaya gelen "çevrimiçi oldum" bildirimlerinde kontrolü sıklaştırma
const MIN_CHECK_GAP_MS = 60 * 1000;
// İnternetin geri gelip gelmediğine ana süreçten de bakılır (arayüz bildirimi kaçarsa yedek)
const ONLINE_POLL_MS = 30 * 1000;

/** { state, version, newVersion?, percent?, notes?, error? } — state:
 *  'unsupported' | 'idle' | 'checking' | 'upToDate' | 'downloading' | 'downloaded' | 'error' */
let status = { state: app.isPackaged ? 'idle' : 'unsupported', version: app.getVersion() };
let updater = null;
let notify = () => {};
let lastCheckAt = 0;

function setStatus(patch) {
  status = { version: app.getVersion(), ...patch };
  notify(status);
}

function classify(err) {
  const msg = String(err?.message ?? err);
  if (/\b(403|429)\b|rate limit/i.test(msg)) return 'rateLimit';
  if (/\b404\b|No published versions|Unable to find latest version/i.test(msg)) return 'noRelease';
  if (/ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|net::/i.test(msg)) return 'network';
  console.error('[updater]', msg);
  return 'unknown';
}

/** GitHub sürüm notları HTML gelir; onay penceresinde düz metin gösterilir */
function plainNotes(notes) {
  const raw = Array.isArray(notes) ? notes.map((n) => n?.note ?? '').join('\n') : String(notes ?? '');
  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h\d)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.slice(0, 1200) || null;
}

function getUpdater() {
  if (updater) return updater;
  ({ autoUpdater: updater } = require('electron-updater'));
  updater.setFeedURL({ provider: 'github', owner: OWNER, repo: REPO });
  updater.autoDownload = true;
  // Kullanıcıya sormadan kurulmasın: kapanışta sessiz kurulum kapalı
  updater.autoInstallOnAppQuit = false;
  updater.logger = null;

  updater.on('update-not-available', () => setStatus({ state: 'upToDate' }));
  updater.on('update-available', (info) =>
    setStatus({ state: 'downloading', newVersion: info.version, percent: 0, notes: plainNotes(info.releaseNotes) }),
  );
  updater.on('download-progress', (p) => setStatus({ ...status, state: 'downloading', percent: Math.round(p.percent ?? 0) }));
  updater.on('update-downloaded', (info) =>
    setStatus({ state: 'downloaded', newVersion: info.version, notes: plainNotes(info.releaseNotes) ?? status.notes ?? null }),
  );
  updater.on('error', (err) => {
    if (status.state !== 'downloaded') setStatus({ state: 'error', error: classify(err) });
  });
  return updater;
}

let checking = false;
async function check({ force = false } = {}) {
  if (!app.isPackaged || checking) return status;
  if (status.state === 'downloading' || status.state === 'downloaded') return status;
  if (!force && Date.now() - lastCheckAt < MIN_CHECK_GAP_MS) return status;
  if (!net.isOnline()) {
    setStatus({ state: 'error', error: 'network' });
    return status;
  }
  checking = true;
  lastCheckAt = Date.now();
  try {
    setStatus({ state: 'checking' });
    const result = await getUpdater().checkForUpdates();
    // İndirme hatası zaten 'error' olayıyla bildirilir; söz yakalanmadan kalmasın
    result?.downloadPromise?.catch(() => {});
  } catch (err) {
    if (status.state !== 'downloaded') setStatus({ state: 'error', error: classify(err) });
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
  // reason 'online': arayüz internetin geri geldiğini bildirdi (kısa aralıklarla tekrar etmez)
  ipcMain.handle('updates:check', (event, reason) => {
    if (!trustedWindow(event)) return { error: 'unauthorized' };
    return check({ force: reason !== 'online' });
  });
  // Yalnızca kullanıcı onay penceresinde "Update now" dediğinde çağrılır
  ipcMain.handle('updates:install', (event) => {
    if (!trustedWindow(event) || status.state !== 'downloaded') return { error: 'unavailable' };
    // Pencereler kapanırken kapanma olaylarının işlenmesi için bir sonraki turda kur
    setImmediate(() => getUpdater().quitAndInstall(false, true));
    return { ok: true };
  });

  if (!app.isPackaged) return;
  setTimeout(() => check({ force: true }), FIRST_CHECK_DELAY_MS);
  setInterval(() => check({ force: true }), CHECK_INTERVAL_MS).unref?.();
  let wasOnline = net.isOnline();
  setInterval(() => {
    const online = net.isOnline();
    if (online && !wasOnline) check({ force: true });
    wasOnline = online;
  }, ONLINE_POLL_MS).unref?.();
}

module.exports = { registerUpdaterIpc };
