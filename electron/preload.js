const { contextBridge, ipcRenderer } = require('electron');

/**
 * Main → renderer olaylarına abone olmak için yardımcı.
 * Electron'un event nesnesi renderer'a sızdırılmaz; geri dönen fonksiyon aboneliği iptal eder.
 */
const subscribe = (channel) => (callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

// Renderer'a yalnızca izin verilen, dar kapsamlı fonksiyonlar açılır.
// ipcRenderer'ın kendisi asla doğrudan açılmaz.
contextBridge.exposeInMainWorld('haku', {
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    close: () => ipcRenderer.send('window:close'),
    toggleFullscreen: () => ipcRenderer.send('window:toggleFullscreen'),
    /** → boolean */
    isFullscreen: () => ipcRenderer.invoke('window:isFullscreen'),
    /** cb({ minimized, visible, fullscreen }) */
    onStateChange: subscribe('window:state'),
  },
  background: {
    /** → { background: { url, name } | null } */
    get: () => ipcRenderer.invoke('background:get'),
    /**
     * labels: { title, button, filter } — seçili dildeki diyalog metinleri
     * → { background } | { canceled: true } | { error: hataKodu }
     */
    choose: (labels) => ipcRenderer.invoke('background:choose', labels),
    /** → { background: null } | { error: hataKodu } */
    reset: () => ipcRenderer.invoke('background:reset'),
  },
  // Hata durumunda tüm çağrılar { error: kod, detail? } döner; kodlar arayüzde çevrilir.
  game: {
    /** → { settings, gameDir } */
    getSettings: () => ipcRenderer.invoke('game:getSettings'),
    /** partial: değişen alanlar (ör. { username, ramMb, showSnapshots }) → { settings } */
    updateSettings: (partial) => ipcRenderer.invoke('game:updateSettings', partial),

    /**
     * Ayarlardaki snapshot/eski sürüm filtrelerine göre resmi liste.
     * → { versions: [{ id, type, releaseTime, installed }], latest, source: 'network' | 'cache' | 'local' }
     */
    fetchVersions: (opts) => ipcRenderer.invoke('game:fetchVersions', { refresh: Boolean(opts?.refresh) }),

    /** → { ok: true, java, required } | { ok: false, reason, java, required, downloadUrl } */
    checkJava: (versionId) => ipcRenderer.invoke('game:checkJava', versionId),
    /** → { installations: [{ path, version, major, is64Bit }] } */
    findJava: () => ipcRenderer.invoke('game:findJava'),
    /** labels: { title, button } → { java, settings } | { canceled: true } | { error: 'notJava' } */
    chooseJava: (labels) => ipcRenderer.invoke('game:chooseJava', labels),
    /** Adoptium (Temurin) indirme sayfasını tarayıcıda açar */
    openJavaDownload: (major) => ipcRenderer.invoke('game:openJavaDownload', major),
    openGameFolder: () => ipcRenderer.invoke('game:openGameFolder'),

    /** İndirir ve başlatır. Oyun açılınca → { ok: true }; Java sorunu → { error: 'java', java } */
    launch: (versionId) => ipcRenderer.invoke('game:launch', versionId),
    /** Dosyaları SHA-1 ile doğrular, bozukları yeniden indirir → { ok, checked, fixed } */
    repair: (versionId) => ipcRenderer.invoke('game:repair', versionId),

    /** → { phase, action, versionId, running, busy } */
    getState: () => ipcRenderer.invoke('game:getState'),
    /** → { logs: [{ time, level, text }] } */
    getLogs: () => ipcRenderer.invoke('game:getLogs'),
    clearLogs: () => ipcRenderer.invoke('game:clearLogs'),

    /** cb({ phase, action, versionId, running, busy }) */
    onStateChange: subscribe('game:state'),
    /** cb({ stage, current, total, percent }) — percent null ise belirsiz ilerleme */
    onProgress: subscribe('game:progress'),
    /** cb([{ time, level: 'info' | 'debug' | 'game' | 'error', text }]) */
    onLog: subscribe('game:log'),
    /** cb({ versionId, code, crashed }) */
    onExit: subscribe('game:exit'),
  },
});
