import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Asset = { name: string; sha256: string };
const require = createRequire(import.meta.url);
const { OFFICECLI_ASSETS, OFFICECLI_VERSION, prepareOfficeCli } =
  require('../../../scripts/bundled-mcp/prepareOfficeCli.js') as {
    OFFICECLI_ASSETS: Record<string, Asset>;
    OFFICECLI_VERSION: string;
    prepareOfficeCli: (options: Record<string, unknown>) => Promise<{ skipped: boolean; cached?: boolean }>;
  };

const BYTES = 'fake officecli build';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const pinned = { ...OFFICECLI_ASSETS.x64 };
let root: string;
const target = () => path.join(root, 'resources/bundled-aioncore/win32-x64/officecli/officecli.exe');

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'woody-officecli-'));
  // The real digest belongs to the real 30 MB download; the tests pin a small stand-in.
  OFFICECLI_ASSETS.x64.sha256 = sha256(BYTES);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  OFFICECLI_ASSETS.x64.sha256 = pinned.sha256;
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('officecli build preparation', () => {
  it('downloads the pinned release once, verifies it and reuses the verified copy', async () => {
    const download = vi.fn(async (_url: string, file: string) => writeFileSync(file, BYTES));
    const first = await prepareOfficeCli({ projectRoot: root, platform: 'win32', arch: 'x64', env: {}, download });
    expect(first).toMatchObject({ skipped: false, cached: false });
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0][0]).toBe(
      `https://github.com/iOfficeAI/OfficeCLI/releases/download/${OFFICECLI_VERSION}/${pinned.name}`
    );
    expect(readFileSync(target(), 'utf8')).toBe(BYTES);

    const again = await prepareOfficeCli({ projectRoot: root, platform: 'win32', arch: 'x64', env: {}, download });
    expect(again).toMatchObject({ cached: true });
    // The backend refresh wipes bundled-aioncore; the download cache refills it without the network.
    rmSync(path.join(root, 'resources'), { recursive: true, force: true });
    await prepareOfficeCli({ projectRoot: root, platform: 'win32', arch: 'x64', env: {}, download });
    expect(download).toHaveBeenCalledTimes(1);
    expect(existsSync(target())).toBe(true);
  });

  it('takes a local copy on an offline build machine, and refuses one that does not match', async () => {
    const download = vi.fn();
    const local = path.join(root, 'officecli.exe');
    writeFileSync(local, BYTES);
    await prepareOfficeCli({
      projectRoot: root,
      platform: 'win32',
      arch: 'x64',
      env: { AIONUI_OFFICECLI_EXE: local },
      download,
    });
    expect(download).not.toHaveBeenCalled();
    expect(readFileSync(target(), 'utf8')).toBe(BYTES);

    rmSync(path.join(root, 'resources'), { recursive: true, force: true });
    rmSync(path.join(root, 'node_modules'), { recursive: true, force: true });
    writeFileSync(local, 'tampered');
    const options = { projectRoot: root, platform: 'win32', arch: 'x64', download };
    await expect(prepareOfficeCli({ ...options, env: { AIONUI_OFFICECLI_EXE: local } })).rejects.toThrow(
      'SHA256 mismatch'
    );
    await expect(
      prepareOfficeCli({ ...options, env: { AIONUI_OFFICECLI_EXE: path.join(root, 'gone.exe') } })
    ).rejects.toThrow('AIONUI_OFFICECLI_EXE is missing');
    expect(existsSync(target())).toBe(false);
  });

  it('drops a download that does not match and leaves no partial file', async () => {
    const download = vi.fn(async (_url: string, file: string) => writeFileSync(file, 'truncated'));
    await expect(
      prepareOfficeCli({ projectRoot: root, platform: 'win32', arch: 'x64', env: {}, download })
    ).rejects.toThrow('SHA256 mismatch');
    const cacheDir = path.join(root, 'node_modules/.cache/woody-officecli', OFFICECLI_VERSION);
    mkdirSync(cacheDir, { recursive: true });
    expect(existsSync(path.join(cacheDir, `${pinned.name}.download`))).toBe(false);
    expect(existsSync(path.join(cacheDir, pinned.name))).toBe(false);
    expect(existsSync(target())).toBe(false);
  });

  it('skips other platforms and refuses an architecture without a pinned build', async () => {
    expect(await prepareOfficeCli({ projectRoot: root, platform: 'darwin' })).toEqual({ skipped: true });
    await expect(prepareOfficeCli({ projectRoot: root, platform: 'win32', arch: 'ia32', env: {} })).rejects.toThrow(
      'no pinned Windows build for ia32'
    );
  });
});
