const { dialog, ipcMain } = require('electron');

const { GameError } = require('./versions');
const accounts = require('./accounts');
const skins = require('./skins');
const servers = require('./servers');

// ---------------------------------------------------------------------------
// IPC: hesaplar, skin / pelerin, favori sunucular
// ---------------------------------------------------------------------------

function toResult(err) {
  if (err instanceof GameError) return { error: err.code, detail: err.message };
  console.error('[accounts]', err);
  return { error: 'unknown', detail: String(err?.message ?? err) };
}

const microsoftArg = (uuid) => {
  if (!accounts.isUuid(uuid)) throw new GameError('accountNotFound');
  return uuid;
};

function registerAccountIpc(trustedWindow, getWindow) {
  const guard = (handler) => async (event, ...args) => {
    if (!trustedWindow(event)) return { error: 'unauthorized' };
    try {
      return await handler(...args);
    } catch (err) {
      return toResult(err);
    }
  };

  // Aynı anda tek giriş penceresi
  let loginPending = null;

  // --- Hesaplar ---
  ipcMain.handle('accounts:list', guard(() => accounts.listAccounts()));
  ipcMain.handle(
    'accounts:login',
    guard(async () => {
      if (loginPending) throw new GameError('loginInProgress');
      loginPending = accounts.loginWithMicrosoft(getWindow());
      try {
        const result = await loginPending;
        return { ...result, ...accounts.listAccounts() };
      } finally {
        loginPending = null;
      }
    }),
  );
  ipcMain.handle('accounts:setActive', guard((id) => accounts.setActiveAccount(id === 'offline' ? 'offline' : microsoftArg(id))));
  ipcMain.handle('accounts:remove', guard((uuid) => accounts.removeAccount(microsoftArg(uuid))));
  // Oturumun hâlâ geçerli olduğunu doğrular (gerekirse yeniler); arayüz "yeniden giriş yap" uyarısı için kullanır
  ipcMain.handle(
    'accounts:validate',
    guard(async (uuid) => {
      const s = await accounts.getSession(microsoftArg(uuid));
      return { ok: true, name: s.name };
    }),
  );

  // --- Skin / pelerin ---
  ipcMain.handle(
    'skins:get',
    guard(async (id) => {
      const defaults = await skins.getDefaultSkins();
      if (id === 'offline') return { kind: 'offline', ...(await skins.getOfflineSkin()), defaults };
      return { kind: 'microsoft', ...(await skins.getMicrosoftSkin(microsoftArg(id))), defaults };
    }),
  );
  ipcMain.handle(
    'skins:choose',
    guard(async (rawLabels) => {
      const clean = (v) => (typeof v === 'string' ? v.slice(0, 80) : undefined);
      const win = getWindow();
      const result = await dialog.showOpenDialog(win, {
        title: clean(rawLabels?.title),
        buttonLabel: clean(rawLabels?.button),
        properties: ['openFile'],
        filters: [{ name: 'PNG', extensions: ['png'] }],
      });
      if (result.canceled || !result.filePaths[0]) return { canceled: true };
      return skins.loadSkinFile(result.filePaths[0]);
    }),
  );
  // Sürükle-bırak ile gelen dosya yolu
  ipcMain.handle('skins:load', guard((filePath) => skins.loadSkinFile(filePath)));
  ipcMain.handle('skins:upload', guard((uuid, fileId, variant) => skins.uploadSkin(microsoftArg(uuid), fileId, variant)));
  ipcMain.handle('skins:reset', guard((uuid) => skins.resetSkin(microsoftArg(uuid))));
  ipcMain.handle('skins:setCape', guard((uuid, capeId) => skins.setCape(microsoftArg(uuid), capeId ?? null)));
  // fileId: yeni dosya, null: varsayılana dön, undefined: yalnızca modeli değiştir
  ipcMain.handle('skins:setOffline', guard((fileId, variant) => skins.setOfflineSkin(fileId, variant)));

  // --- Favori sunucular ---
  ipcMain.handle('servers:list', guard(() => ({ servers: servers.listServers() })));
  ipcMain.handle('servers:add', guard((entry) => servers.addServer(entry ?? {})));
  ipcMain.handle(
    'servers:update',
    guard((id, patch) => {
      const p = patch && typeof patch === 'object' ? patch : {};
      // lastJoined yalnızca başlatıcı tarafından güncellenir
      const { name, address, profileId } = p;
      const allowed = {};
      if ('name' in p) allowed.name = name;
      if ('address' in p) allowed.address = address;
      if ('profileId' in p) allowed.profileId = profileId;
      return servers.updateServer(id, allowed);
    }),
  );
  ipcMain.handle('servers:remove', guard((id) => servers.removeServer(id)));
  ipcMain.handle('servers:ping', guard((address) => servers.pingServer(address)));
}

module.exports = { registerAccountIpc };
