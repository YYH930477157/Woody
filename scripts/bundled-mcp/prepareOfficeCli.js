/**
 * Build-time preparation only. Installed applications never run this downloader.
 *
 * The office skills (Word, Excel, PowerPoint) drive the `officecli` command. Offline computers
 * cannot install it, so the Windows installer ships the pinned release in
 * resources/bundled-aioncore/win32-<arch>/officecli, where the packaged app puts it on PATH
 * (`publishBundledOfficeCli`). OfficeCLI is Apache-2.0 (github.com/iOfficeAI/OfficeCLI).
 *
 * prepareAioncore rebuilds bundled-aioncore from scratch, so the verified download is cached
 * under node_modules/.cache and copied back after every backend refresh.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { downloadArchive } = require('./downloadArchive.js');

const LABEL = 'OfficeCLI';
const OFFLINE_VARIABLE = 'AIONUI_OFFICECLI_EXE';
const OFFICECLI_VERSION = 'v1.0.164';
/** Release assets and their SHA256, from the release's SHA256SUMS. */
const OFFICECLI_ASSETS = {
  x64: {
    name: 'officecli-win-x64.exe',
    sha256: 'fe24634f2472e95c7a23b98b0a0e9575e59620aa5661c5b3f0600c506972d102',
  },
  arm64: {
    name: 'officecli-win-arm64.exe',
    sha256: 'f342a997d26e5d42a28f72c7d09b0f03362295bcbd80682dd6716036c0196d07',
  },
};

async function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** True when the file exists and has the expected digest. */
async function isVerified(file, expected) {
  return fs.existsSync(file) && (await sha256Of(file)) === expected;
}

async function requireVerified(file, expected) {
  const actual = await sha256Of(file);
  if (actual !== expected)
    throw new Error(`${LABEL} SHA256 mismatch: ${file}; expected ${expected}, received ${actual}`);
}

/**
 * Put the pinned officecli.exe into the Windows backend bundle. Other platforms are skipped:
 * only the Windows app publishes a bundled copy.
 */
async function prepareOfficeCli({
  projectRoot = path.resolve(__dirname, '../..'),
  platform = process.platform,
  arch = process.env.AIONUI_BACKEND_ARCH || process.env.npm_config_target_arch || process.arch,
  env = process.env,
  download = downloadArchive,
} = {}) {
  if (platform !== 'win32') return { skipped: true };
  const asset = OFFICECLI_ASSETS[arch];
  if (!asset) throw new Error(`${LABEL} has no pinned Windows build for ${arch}.`);
  const target = path.join(projectRoot, 'resources', 'bundled-aioncore', `win32-${arch}`, 'officecli', 'officecli.exe');
  if (await isVerified(target, asset.sha256)) {
    console.log(`[officecli] Verified bundled ${OFFICECLI_VERSION}.`);
    return { skipped: false, version: OFFICECLI_VERSION, cached: true, path: target };
  }

  const cached = path.join(projectRoot, 'node_modules', '.cache', 'woody-officecli', OFFICECLI_VERSION, asset.name);
  const local = env[OFFLINE_VARIABLE];
  if (local && !fs.existsSync(local)) throw new Error(`${OFFLINE_VARIABLE} is missing: ${local}`);
  if (local) {
    await requireVerified(local, asset.sha256);
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.copyFileSync(local, cached);
  } else if (!(await isVerified(cached, asset.sha256))) {
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    const partial = `${cached}.download`;
    try {
      const url = `https://github.com/iOfficeAI/OfficeCLI/releases/download/${OFFICECLI_VERSION}/${asset.name}`;
      await download(url, partial, env, { label: LABEL, offlineVariable: OFFLINE_VARIABLE });
      await requireVerified(partial, asset.sha256);
      fs.renameSync(partial, cached);
    } finally {
      fs.rmSync(partial, { force: true });
    }
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(cached, target);
  await requireVerified(target, asset.sha256);
  console.log(`[officecli] Prepared ${OFFICECLI_VERSION} for win32-${arch}; SHA256 verified.`);
  return { skipped: false, version: OFFICECLI_VERSION, cached: false, path: target };
}

if (require.main === module) {
  prepareOfficeCli().catch((error) => {
    console.error(`[officecli] ${error.message}`);
    process.exitCode = 1;
  });
}
module.exports = { OFFICECLI_ASSETS, OFFICECLI_VERSION, prepareOfficeCli };
