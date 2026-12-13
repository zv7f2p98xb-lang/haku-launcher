const { clipboard, ipcMain, shell } = require('electron');
const fsp = require('node:fs/promises');
const path = require('node:path');

const { GameError } = require('./versions');
const { listScopes } = require('./instances');
const { getPlaytime } = require('./playtime');
const screenshots = require('./screenshots');
const worlds = require('./worlds');
const { getGameState, getLastCrash } = require('./launcher');

// ---------------------------------------------------------------------------
// IPC: çökme analizi, ekran görüntüleri, oynama süresi, dünya yedekleme
// ---------------------------------------------------------------------------

function toResult(err) {
  if (err instanceof GameError) return { error: err.code, detail: err.message };
  console.error('[qol]', err);
  return { error: 'unknown', detail: String(err?.message ?? err) };
}

function registerQolIpc(trustedWindow, getWindow) {
  const guard = (handler) => async (event, ...args) => {
    if (!trustedWindow(event)) return { error: 'unauthorized' };
    try {
      return await handler(...args);
    } catch (err) {
      return toResult(err);
    }
  };
  const send = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  // Oyun klasörleri (galeri ve dünya listesinde klasör seçici için)
  ipcMain.handle('instances:list', guard(async () => ({ scopes: await listScopes() })));

  // --- Çökme analizi ---
  ipcMain.handle('crash:last', guard(() => ({ analysis: getLastCrash() })));
  ipcMain.handle(
    'crash:copy',
    guard((what) => {
      const crash = getLastCrash();
      if (!crash) throw new GameError('notFound');
      const text = what === 'report' ? crash.crashReport?.text : crash.logTail;
      if (!text) throw new GameError('notFound');
      clipboard.writeText(text);
      return { ok: true };
    }),
  );
  ipcMain.handle(
    'crash:openReport',
    guard(async () => {
      const file = getLastCrash()?.crashReport?.path ?? getLastCrash()?.jvmReport?.path;
      if (!file || !(await fsp.stat(file).catch(() => null))) throw new GameError('notFound');
      shell.showItemInFolder(file);
      return { ok: true };
    }),
  );
  ipcMain.handle(
    'crash:disableMod',
    guard(async (fileName) => {
      const crash = getLastCrash();
      if (!crash || !crash.gameDir) throw new GameError('notFound');
      const state = getGameState();
      if (state.phase !== 'idle' && state.scope === crash.scope) throw new GameError('profileRunning');
      if (typeof fileName !== 'string' || !fileName.endsWith('.jar') || path.basename(fileName) !== fileName) {
        throw new GameError('notFound');
      }
      const allowed = (crash.details?.modFiles ?? []).some((m) => m.file === fileName);
      if (!allowed) throw new GameError('notFound');
      const modsDir = path.join(crash.gameDir, 'mods');
      const src = path.join(modsDir, fileName);
      const dest = path.join(modsDir, `${fileName}.disabled`);
      if (!(await fsp.stat(src).catch(() => null))) throw new GameError('notFound');
      await fsp.rename(src, dest);
      return { ok: true, file: fileName, disabledFile: `${fileName}.disabled` };
    }),
  );

  // --- Oynama süresi ---
  ipcMain.handle('playtime:get', guard(() => getPlaytime()));

  // --- Ekran görüntüleri ---
  ipcMain.handle('screenshots:list', guard((scope) => screenshots.listScreenshots(scope)));
  ipcMain.handle('screenshots:copy', guard((scope, name) => screenshots.copyScreenshot(scope, name)));
  ipcMain.handle('screenshots:reveal', guard((scope, name) => screenshots.revealScreenshot(scope, name)));
  ipcMain.handle('screenshots:delete', guard((scope, name) => screenshots.deleteScreenshot(scope, name)));
  ipcMain.handle('screenshots:openFolder', guard((scope) => screenshots.openScreenshotsFolder(scope)));

  // --- Dünyalar ve yedekler ---
  ipcMain.handle('worlds:list', guard((scope) => worlds.listWorlds(scope)));
  ipcMain.handle(
    'worlds:backup',
    guard((scope, folder) =>
      worlds.backupWorld(scope, folder, {
        // Oyun bu klasörde açıkken yedek tutarsız olabilir
        isInUse: (s) => {
          const state = getGameState();
          return state.phase !== 'idle' && state.scope === s;
        },
        onProgress: (p) => send('worlds:progress', { scope, ...p }),
      }),
    ),
  );
  ipcMain.handle('worlds:openBackups', guard((scope) => worlds.openBackupsFolder(scope)));
  ipcMain.handle('worlds:openFolder', guard((scope, folder) => worlds.openWorldFolder(scope, folder)));
}

module.exports = { registerQolIpc };
