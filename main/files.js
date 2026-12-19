'use strict';

const fs = require('node:fs');
const path = require('node:path');

// 便携版退出时会清理解压目录，默认录制文件保存在 EXE 旁。
function registerFileIpc({ ipcMain, shell, dialog, getWindow, rootDir }) {
  rootDir = process.env.PORTABLE_EXECUTABLE_DIR || rootDir;
  ipcMain.on('open-url', (event, url) => {
    shell.openExternal(url);
  });

  ipcMain.handle('select-recording-folder', async (_event, current) => {
    const options = { properties: ['openDirectory', 'createDirectory'], defaultPath: current || path.join(rootDir, 'dataLogger') };
    const owner = getWindow();
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('save-recording-files', async (event, { files, folder }) => {
    try {
      const dataLoggerPath = folder ? path.resolve(folder) : path.join(rootDir, 'dataLogger');
      await fs.promises.mkdir(dataLoggerPath, { recursive: true });

      const savedFiles = [];
      for (const file of files) {
        if (typeof file.name !== 'string' || path.basename(file.name) !== file.name || !file.name.endsWith('.csv')) {
          throw new Error('无效的录制文件名');
        }
        const filePath = path.join(dataLoggerPath, file.name);
        await fs.promises.writeFile(filePath, file.content, 'utf8');
        savedFiles.push({
          name: file.name,
          path: filePath,
          folder: dataLoggerPath
        });
      }
      return { success: true, files: savedFiles };
    } catch (e) {
      console.error('save-recording-files error:', e);
      return { success: false, error: e.message };
    }
  });

  ipcMain.on('open-file', (event, filePath) => {
    shell.openPath(filePath);
  });

  ipcMain.on('open-folder', (event, folderPath) => {
    shell.showItemInFolder(folderPath);
  });
}

module.exports = { registerFileIpc };
