// Electron composition root: services own their state; IPC modules own their contracts.
const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme } = require('electron');
const { autoUpdater } = require('electron-updater');
const { WSManager } = require('./src/wsManager');
const { createWindowService } = require('./main/window');
const { createUpdateService } = require('./main/updates');
const { createRuntimeStats } = require('./main/runtime-stats');
const { createOtaService } = require('./main/ota/service');
const { forwardDeviceEvents, registerDeviceIpc } = require('./main/device-ipc');
const { registerCalibrationIpc } = require('./main/calibration');
const { registerOtaIpc } = require('./main/ota/ipc');
const { registerFileIpc } = require('./main/files');

const rootDir = __dirname;
const windowService = createWindowService({ BrowserWindow, rootDir, nativeTheme });
const { safeSendToRenderer, getWindow, applyThemeChrome } = windowService;
const getRuntimeStats = createRuntimeStats();

app.whenReady().then(() => {
  // Match electron-builder's appId so Windows groups the branded app correctly.
  if (process.platform === 'win32') app.setAppUserModelId('com.walkingjourney.app');
  const wsMgr = new WSManager();
  let draining=false;
  app.on('before-quit',event=>{
    const {router}=wsMgr;
    if(!router.navigation?.busy&&!router.flushing.size&&![...router.receivers.values()].some(r=>r.capture))return;
    event.preventDefault();
    if(draining)return;
    draining=true;
    router.flush().finally(()=>{draining=false;app.quit()});
  });
  const updates = createUpdateService({ app, autoUpdater, safeSendToRenderer });
  updates.setupApplicationUpdates();
  forwardDeviceEvents({ wsMgr, safeSendToRenderer });

  const ota = createOtaService({ wsMgr, safeSendToRenderer });
  updates.registerIpc(ipcMain);
  registerCalibrationIpc({ ipcMain });
  registerDeviceIpc({ ipcMain, wsMgr, dialog, getWindow });
  registerOtaIpc({ ipcMain, dialog, getWindow, ota });
  ipcMain.handle('get-runtime-stats', () => {
    return getRuntimeStats();
  });
  registerFileIpc({ ipcMain, shell, dialog, getWindow, rootDir });
  // The renderer owns the theme preference; the main process mirrors it onto
  // native surfaces (title bar, native dialogs, window background).
  ipcMain.handle('set-theme-source', (_event, source) => {
    if (source === 'light' || source === 'dark' || source === 'system') {
      nativeTheme.themeSource = source;
    }
    applyThemeChrome(getWindow());
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  });

  windowService.createWindow();
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
