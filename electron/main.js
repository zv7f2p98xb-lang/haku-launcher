const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const { registerMediaScheme, handleMediaProtocol } = require('./media-protocol');
const { registerBackgroundIpc } = require('./background');
const { registerGameIpc } = require('./game/launcher');
const { registerContentIpc } = require('./game/content-ipc');
const { registerAccountIpc } = require('./game/account-ipc');
const { registerQolIpc } = require('./game/qol-ipc');
const { isAllowedLoginNavigation } = require('./game/accounts');
const { registerUpdaterIpc } = require('./updater');
const { registerSocialIpc } = require('./social');
const { registerCommunityIpc } = require('./social/community');
const { registerVoiceIpc } = require('./social/voice');

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const isDev = !app.isPackaged && Boolean(DEV_SERVER_URL);

// Özel protokoller app 'ready' olmadan önce kaydedilmeli
registerMediaScheme();

/** @type {BrowserWindow | null} */
let mainWindow = null;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 720,
    minWidth: 900,
    minHeight: 560,
    frame: false, // çerçevesiz pencere
    backgroundColor: '#09090b',
    show: false,
    title: 'Haku Launcher',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  // İzinler: yalnızca ana pencere, yalnızca mikrofon (sesli sohbet) ve panoya yazma. Kamera, konum vb. reddedilir.
  const ownContents = mainWindow.webContents;
  const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);
  const audioOnly = (types) => Array.isArray(types) && types.length > 0 && types.every((t) => t === 'audio');
  ownContents.session.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (wc !== ownContents) return callback(false);
    if (permission === 'media') return callback(audioOnly(details?.mediaTypes));
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  ownContents.session.setPermissionCheckHandler((wc, permission, origin, details) => {
    if (wc && wc !== ownContents) return false;
    if (permission === 'media') return details?.mediaType !== 'video';
    return ALLOWED_PERMISSIONS.has(permission);
  });

  // Beyaz flaş olmasın diye hazır olunca göster
  mainWindow.once('ready-to-show', () => mainWindow?.show());

  // Pencere küçültülünce/gizlenince/tam ekrana geçince renderer'a bildir
  // (video duraklatma ve tam ekran butonunun ikonu için)
  for (const eventName of ['minimize', 'restore', 'hide', 'show']) {
    mainWindow.on(eventName, () => sendWindowState());
  }
  // Windows'ta bu olaylar anında isFullScreen() henüz eski değeri dönebiliyor; değeri açıkça ver
  mainWindow.on('enter-full-screen', () => sendWindowState({ fullscreen: true }));
  mainWindow.on('leave-full-screen', () => sendWindowState({ fullscreen: false }));

  // Klavye kısayolları: F11 tam ekranı açar/kapatır, Esc tam ekrandan çıkar
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat) return;
    if (input.key === 'F11') {
      event.preventDefault();
      toggleFullScreen(mainWindow);
    } else if (input.key === 'Escape' && mainWindow.isFullScreen()) {
      event.preventDefault();
      mainWindow.setFullScreen(false);
    }
  });

  if (isDev) {
    mainWindow.loadURL(DEV_SERVER_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function sendWindowState(overrides = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('window:state', {
    minimized: mainWindow.isMinimized(),
    visible: mainWindow.isVisible(),
    fullscreen: mainWindow.isFullScreen(),
    ...overrides,
  });
}

function toggleFullScreen(win) {
  if (!win || win.isDestroyed()) return;
  win.setFullScreen(!win.isFullScreen());
}

/** IPC mesajının gerçekten bizim penceremizden geldiğini doğrula */
function trustedWindow(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win && win === mainWindow ? win : null;
}

function registerIpcHandlers() {
  ipcMain.on('window:minimize', (event) => {
    trustedWindow(event)?.minimize();
  });

  ipcMain.on('window:close', (event) => {
    trustedWindow(event)?.close();
  });

  ipcMain.on('window:toggleFullscreen', (event) => {
    toggleFullScreen(trustedWindow(event));
  });

  // Arayüz açıldığında başlangıç durumunu sorabilsin
  ipcMain.handle('window:isFullscreen', (event) => Boolean(trustedWindow(event)?.isFullScreen()));

  registerBackgroundIpc(trustedWindow);
  // Minecraft: sürüm listesi, Java kontrolü, indirme/başlatma, onarım ve loglar (electron/game/)
  registerGameIpc(trustedWindow, () => mainWindow);
  registerContentIpc(trustedWindow, () => mainWindow);
  // Microsoft hesapları, skin/pelerin ve Hızlı Sunucu Girişi listesi
  registerAccountIpc(trustedWindow, () => mainWindow);
  // Çökme analizi, ekran görüntüleri, oynama süresi, dünya yedekleme
  registerQolIpc(trustedWindow, () => mainWindow);
  // Otomatik güncelleme (yalnızca kurulu uygulamada çalışır)
  registerUpdaterIpc(trustedWindow, () => mainWindow);
  // Haku hesabı ve arkadaşlar (Supabase; istekler yalnızca ana süreçte)
  registerSocialIpc(trustedWindow, () => mainWindow);
  // Community: herkese açık gönderi akışı
  registerCommunityIpc(trustedWindow);
  // Sesli sohbet: oda katılımı ve WebRTC bağlantı kurulum mesajları
  registerVoiceIpc(trustedWindow, () => mainWindow);
}

function hardenSecurity() {
  // Not: Üretim CSP'si vite.config.mjs içinde index.html'e meta etiketi olarak eklenir.
  app.on('web-contents-created', (_event, contents) => {
    // Yeni pencere açılmasını engelle
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Uygulama dışına gezinmeyi engelle
    contents.on('will-navigate', (event, url) => {
      // Microsoft giriş penceresi yalnızca Microsoft'un giriş sunucularında gezinebilir
      if (isAllowedLoginNavigation(contents, url)) return;
      const allowed = isDev ? url.startsWith(DEV_SERVER_URL) : url.startsWith('file://');
      if (!allowed) event.preventDefault();
    });
  });
}

// Tek örnek kilidi
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    handleMediaProtocol();
    hardenSecurity();
    registerIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
