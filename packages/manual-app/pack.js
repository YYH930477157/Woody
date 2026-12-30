/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Packs the manual program into out-manual/portable: a zip with one folder, which runs wherever it is unpacked.
 * There is no installer, and Woody's own output is not touched.
 *
 * Run from the repo root: `bun run build-manual` (`--dir`: only the folder, without the zip).
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { build, Platform, Arch } = require('electron-builder');
const { version } = require('./package.json');

const root = path.resolve(__dirname, '../..');
const NAME = 'WoodyManual';
const SHOWN_NAME = 'Woody 手册';
const APP = 'out-manual';
const OUT = `${APP}/portable`;
const RUNTIME = 'win32-x64';
/** Two that compile WebGPU shaders, which the program has none of, and the example Electron starts without a program. */
const UNUSED = ['dxcompiler.dll', 'dxil.dll', 'resources/default_app.asar'];
/** The built files take about 3 MB. */
const APP_MAX_BYTES = 20 * 1024 * 1024;

const README = `${SHOWN_NAME} ${version}

1. 先把整个 ${NAME} 文件夹解压到电脑上，不要在压缩包里直接运行。
2. 双击 ${NAME}.exe。
3. 第一次用时，在“设置”里填好模型，然后新建项目。

换新版：关掉程序，用新的文件夹换掉旧的。项目和设置都还在。
不用了：删掉这个文件夹。项目、设置和密钥在 %APPDATA%\\${NAME}，也一起删掉。
源码加密的电脑：请 IT 把下面两个程序加进白名单，否则读到的是乱码。
  ${NAME}.exe
  resources\\bundled-aioncore\\${RUNTIME}\\aioncore.exe
`;

const run = (...args) => execFileSync(process.execPath, args, { cwd: root, stdio: 'inherit' });

/** Everything is in the built files, so that the package has no node_modules. */
const manifest = {
  name: 'woody-manual',
  productName: NAME,
  version,
  description: SHOWN_NAME,
  author: 'AionUi',
  license: 'Apache-2.0',
  main: 'main/index.js',
};

const config = {
  appId: 'com.woody.manual',
  productName: NAME,
  executableName: NAME,
  copyright: 'Copyright © 2026 AionUi',
  directories: { app: APP, output: OUT, buildResources: 'resources/manual-app' },
  // The very Electron it is developed with, and nothing to be downloaded.
  electronDist: 'node_modules/electron/dist',
  electronVersion: require('electron/package.json').version,
  electronLanguages: ['zh-CN', 'en-US'],
  asar: true,
  npmRebuild: false,
  // It does not update itself.
  publish: null,
  compression: 'maximum',
  // Without the last one, the packages of the whole repo come along: half a gigabyte.
  files: ['main/**/*', 'preload/**/*', 'renderer/**/*', 'package.json', '!**/node_modules/**'],
  // Of AionCore only the program itself: the manual needs neither its Node.js nor its Office tools.
  extraResources: [
    {
      from: `resources/bundled-aioncore/${RUNTIME}`,
      to: `bundled-aioncore/${RUNTIME}`,
      filter: ['aioncore.exe', 'manifest.json'],
    },
    { from: 'resources/bundled-mcp/todo-mcp', to: 'bundled-mcp/todo-mcp' },
    { from: 'resources/manual-app/app.ico', to: 'manual-app.ico' },
    { from: 'LICENSE', to: 'LICENSE' },
  ],
  win: { icon: 'resources/manual-app/app.ico', target: 'dir' },
  afterPack: ({ appOutDir }) => {
    for (const file of UNUSED) fs.rmSync(path.join(appOutDir, file), { force: true });
    const { size } = fs.statSync(path.join(appOutDir, 'resources/app.asar'));
    if (size > APP_MAX_BYTES) throw new Error(`app.asar has ${size} bytes: something came along that is not needed`);
  },
};

async function main() {
  process.chdir(root);
  run('scripts/prepareAioncore.js', '--if-stale');
  for (const part of ['main', 'preload', 'renderer', 'portable'])
    fs.rmSync(path.join(APP, part), { recursive: true, force: true });
  run(
    'node_modules/electron-vite/bin/electron-vite.js',
    'build',
    '--config',
    'packages/manual-app/electron.vite.config.ts'
  );
  fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify(manifest, null, 2));
  await build({ targets: Platform.WINDOWS.createTarget('dir', Arch.x64), config, publish: 'never' });
  const folder = path.join(OUT, NAME);
  fs.renameSync(path.join(OUT, 'win-unpacked'), folder);
  // Notepad of older Windows takes a file without the mark for one in the local encoding.
  fs.writeFileSync(path.join(folder, 'README.txt'), `\uFEFF${README.replaceAll('\n', '\r\n')}`);
  console.log(folder);
  if (process.argv.includes('--dir')) return;
  const zip = path.join(OUT, `${NAME}-${version}-win-x64.zip`);
  // The tar of Windows writes zips, too. One folder on top, so that nothing is spilled where it is unpacked.
  const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  execFileSync(tar, ['-a', '-c', '-f', zip, '--options', 'zip:compression-level=9', '-C', OUT, NAME], {
    stdio: 'inherit',
  });
  console.log(`${zip}: ${(fs.statSync(zip).size / 1024 / 1024).toFixed(1)} MB`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
