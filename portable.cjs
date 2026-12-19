'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { build, Platform, Arch } = require('electron-builder');

async function pack() {
  const source = path.join(process.env.LOCALAPPDATA, 'WalkingJourneyPreview', 'amap.json');
  let cfg;
  try {
    cfg = JSON.parse((await fs.readFile(source, 'utf8')).replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('无法读取本机高德配置');
  }
  const { key, security } = cfg || {};
  if (![key, security].every(v => typeof v === 'string' && /^[a-f0-9]{32}$/i.test(v))) {
    throw new Error('高德配置不完整');
  }
  // 仅本地便携版包含凭据，禁止自动发布。
  let staged;
  try {
    await build({
      targets: Platform.WINDOWS.createTarget('portable', Arch.x64),
      publish: 'never',
      config: {
        directories: { output: 'dist/portable' },
        electronDist: 'node_modules/electron/dist',
        portable: { artifactName: '${productName}-Portable-${version}-${arch}.${ext}' },
        afterPack: async ({ appOutDir }) => {
          staged = path.join(appOutDir, 'resources', 'portable-amap.json');
          await fs.writeFile(staged, JSON.stringify({ key, security }));
        }
      }
    });
  } finally {
    if (staged) await fs.rm(staged, { force: true });
  }
}
pack().catch(err => { console.error(err.message); process.exitCode = 1; });
