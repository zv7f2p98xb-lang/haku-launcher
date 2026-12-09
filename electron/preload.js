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
  game: {
    /** cb({ running }) — Minecraft başlatma kodu eklendiğinde main tarafından gönderilir */
    onStateChange: subscribe('game:state'),
  },
});
