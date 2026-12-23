import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const {
  BUSINESS_ONLY_C_RULES,
  classifyAutoExcludedDir,
  detectGit,
  discoverExactExcludedDirs,
  listProjectDirectories,
  prepareSourceOnlyOverlay,
} = require('../../../resources/bundled-mcp/codebase-memory/lib/sourceFilter.cjs') as {
  BUSINESS_ONLY_C_RULES: string[];
  classifyAutoExcludedDir(
    relPath: string,
    entryName: string,
    options?: { excludeLibraries?: boolean }
  ): 'project' | 'driver' | 'thirdparty' | 'build' | undefined;
  detectGit(root: string): { topLevel: string; infoExclude: string } | null;
  discoverExactExcludedDirs(root: string, options?: { excludeLibraries?: boolean; excludePaths?: string[] }): string[];
  listProjectDirectories(
    root: string,
    options?: { maxDepth?: number; limit?: number; excludeLibraries?: boolean }
  ): Array<{ path: string; depth: number; autoExcluded: boolean; autoReason?: string }>;
  prepareSourceOnlyOverlay(
    root: string,
    owner?: { indexLock?: string; indexToken?: string },
    options?: {
      cFamily?: boolean;
      mode?: 'fast' | 'moderate' | 'full';
      excludeLibraries?: boolean;
      excludePaths?: string[];
      includePaths?: string[];
    }
  ): {
    gitTrackedOnly: boolean;
    cSourcesOnly: boolean;
    files: string[];
    cleanup(): { restored: boolean; conflict?: string };
  };
};

const roots: string[] = [];

function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'woody-source-filter-'));
  roots.push(root);
  return root;
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe('source-only index overlay', () => {
  it('hides untracked files, keeps tracked files visible, and restores original bytes', () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'tracked.c'), 'int tracked(void) { return 1; }\n');
    fs.writeFileSync(path.join(root, 'src', 'untracked.c'), 'int untracked(void) { return 2; }\n');
    git(root, 'init', '-q');
    git(root, 'config', 'user.email', 'probe@example.invalid');
    git(root, 'config', 'user.name', 'probe');
    git(root, 'add', 'src/tracked.c');
    git(root, 'commit', '-qm', 'fixture');

    const excludePath = path.resolve(root, git(root, 'rev-parse', '--git-path', 'info/exclude'));
    const cbmignorePath = path.join(root, '.cbmignore');
    const excludeBefore = Buffer.from('# original exclude\r\n', 'utf8');
    const cbmignoreBefore = Buffer.from('# original cbmignore\r\n', 'utf8');
    fs.mkdirSync(path.dirname(excludePath), { recursive: true });
    fs.writeFileSync(excludePath, excludeBefore);
    fs.writeFileSync(cbmignorePath, cbmignoreBefore);

    const overlay = prepareSourceOnlyOverlay(root);
    expect(overlay.gitTrackedOnly).toBe(true);
    expect(overlay.files).toEqual(expect.arrayContaining([excludePath, cbmignorePath]));
    expect(git(root, 'check-ignore', '-v', 'src/untracked.c')).toContain('info/exclude');
    expect(() => git(root, 'check-ignore', '-v', 'src/tracked.c')).toThrow();
    expect(fs.readFileSync(cbmignorePath, 'utf8')).toMatch(/tests/);

    expect(overlay.cleanup()).toEqual({ restored: true });
    expect(fs.readFileSync(excludePath)).toEqual(excludeBefore);
    expect(fs.readFileSync(cbmignorePath)).toEqual(cbmignoreBefore);
  });

  it('falls back to source-only rules without Git in a non-Git folder', () => {
    const root = makeRoot();
    const overlay = prepareSourceOnlyOverlay(root);
    const cbmignorePath = path.join(root, '.cbmignore');

    expect(overlay.gitTrackedOnly).toBe(false);
    expect(overlay.files).toEqual([cbmignorePath]);
    expect(fs.existsSync(path.join(root, '.git', 'info', 'exclude'))).toBe(false);
    expect(fs.readFileSync(cbmignorePath, 'utf8')).toMatch(/__tests__/);

    expect(overlay.cleanup()).toEqual({ restored: true });
    expect(fs.existsSync(cbmignorePath)).toBe(false);
  });

  it('preserves external edits instead of overwriting them during cleanup', () => {
    const root = makeRoot();
    const cbmignorePath = path.join(root, '.cbmignore');
    fs.writeFileSync(cbmignorePath, '# user rules\n', 'utf8');
    const overlay = prepareSourceOnlyOverlay(root);

    fs.appendFileSync(cbmignorePath, '# external edit\n', 'utf8');

    const result = overlay.cleanup();
    expect(result.restored).toBe(false);
    expect(result.conflict).toContain('.cbmignore');
    expect(fs.readFileSync(cbmignorePath, 'utf8')).toContain('# external edit');
  });

  it('recognizes a linked Git worktree and uses its shared exclude path', () => {
    const main = makeRoot();
    const worktree = path.join(main, 'linked-worktree');
    fs.writeFileSync(path.join(main, 'tracked.c'), 'int tracked(void) { return 1; }\n');
    git(main, 'init', '-q');
    git(main, 'config', 'user.email', 'probe@example.invalid');
    git(main, 'config', 'user.name', 'probe');
    git(main, 'add', 'tracked.c');
    git(main, 'commit', '-qm', 'fixture');
    git(main, 'worktree', 'add', '-q', '-b', 'probe-worktree', worktree);

    const detected = detectGit(worktree);
    expect(detected).not.toBeNull();
    expect(detected?.topLevel).toBe(path.resolve(worktree));
    expect(detected?.infoExclude).toBe(path.resolve(main, '.git', 'info', 'exclude'));

    const overlay = prepareSourceOnlyOverlay(worktree);
    expect(overlay.gitTrackedOnly).toBe(true);
    expect(overlay.cleanup()).toEqual({ restored: true });
  });

  it('lets explicit user includes override the default directory filters', () => {
    const root = makeRoot();
    fs.writeFileSync(path.join(root, '.cbmignore'), '!/app/obj/\n');
    const overlay = prepareSourceOnlyOverlay(root);
    try {
      // Ask Git's ignore matcher to evaluate the generated rules independently
      // of the tracked-only overlay (the folder was not a repo at preparation).
      git(root, 'init', '-q');
      const args = ['-c', `core.excludesFile=${path.join(root, '.cbmignore')}`, 'check-ignore', '--no-index'];
      expect(() => git(root, ...args, 'app/obj/product.c')).toThrow();
      expect(git(root, ...args, 'tests/product.test.c')).toBe('tests/product.test.c');
    } finally {
      overlay.cleanup();
    }
  });

  describe('in a C or C++ project', () => {
    /** Paths the generated rules (plus the user's own lines) ignore, judged by Git's matcher. */
    function ignored(userRules: string, mode: 'fast' | 'full', paths: string[], cFamily = true): string[] {
      const root = makeRoot();
      if (userRules) fs.writeFileSync(path.join(root, '.cbmignore'), userRules);
      const overlay = prepareSourceOnlyOverlay(root, {}, { cFamily, mode });
      try {
        expect(overlay.cSourcesOnly).toBe(cFamily);
        git(root, 'init', '-q');
        const args = ['-c', `core.excludesFile=${path.join(root, '.cbmignore')}`, 'check-ignore', '--no-index'];
        return paths.filter((file) => {
          try {
            git(root, ...args, file);
            return true;
          } catch {
            return false;
          }
        });
      } finally {
        overlay.cleanup();
      }
    }
    const sources = ['app/main.c', 'app/main.h', 'app/ui/widget.cpp', 'app/ui/widget.hpp', 'lib-1.2.3/l.c'];
    const others = [
      'app/gen.py',
      'app/build.bat',
      'app/run.ps1',
      'app/CMakeLists.txt',
      'app/Makefile',
      'app/startup.s',
      'app/link.ld',
      'app/cfg.json',
      'app/notes.md',
      'tools/flash',
      '.woody/codebase-memory.json',
    ];

    it('indexes only C and C++ sources and headers', () => {
      expect(ignored('', 'full', [...sources, ...others])).toEqual(others);
    });

    it("keeps the indexer's own folder skips, which re-including every folder would undo", () => {
      const skippedInEveryMode = ['.vs/v.c', 'venv/Include/py.h', 'node_modules/n/n.c', 'build/b.c'];
      expect(ignored('', 'full', [...skippedInEveryMode, 'docs/d.c', 'examples/e.c'])).toEqual(skippedInEveryMode);
      expect(ignored('', 'fast', ['docs/d.c', 'examples/e.c', 'app/main.c'])).toEqual(['docs/d.c', 'examples/e.c']);
    });

    it('indexes the sources in an obj folder, whose object files the allow list keeps out', () => {
      expect(ignored('', 'full', ['app/proto/obj/codec.c', 'app/proto/obj/codec.h', 'out/obj/main.o'])).toEqual([
        'out/obj/main.o',
      ]);
      expect(ignored('', 'fast', ['app/proto/obj/codec.c'])).toEqual([]);
      // Other projects still skip obj folders.
      expect(ignored('', 'full', ['app/proto/obj/codec.py'], false)).toEqual(['app/proto/obj/codec.py']);
    });

    it("lets the user's .cbmignore bring back a folder or a file type", () => {
      const user = '# user rules\r\n!/tools/\r\n!*.py\r\n';
      expect(ignored(user, 'full', ['tools/gen.c', 'tools/readme.md', 'app/gen.py', 'app/run.ps1'])).toEqual([
        'tools/readme.md',
        'app/run.ps1',
      ]);
    });

    it('leaves the file types of other projects alone', () => {
      expect(ignored('', 'full', ['src/app.py', 'src/view.ts', 'src/native.h'], false)).toEqual([]);
    });

    it('skips software/project, chip drivers under source/, and third-party libraries by default while keeping business code', () => {
      const root = makeRoot();
      const dirs = [
        'software/project',
        'Software/Project',
        'source/Driver_STM32',
        'source/drv/fm33',
        'source/ThirdParty/FreeRTOS',
        'source/third_party/lwip',
        'source/Custom_SDK',
        'source/app',
        'app/billing',
        'drv/uart',
      ];
      for (const dir of dirs) fs.mkdirSync(path.join(root, dir), { recursive: true });
      const overlay = prepareSourceOnlyOverlay(
        root,
        {},
        { cFamily: true, mode: 'full', excludePaths: ['source/custom_sdk'] }
      );
      try {
        git(root, 'init', '-q');
        const args = ['-c', `core.excludesFile=${path.join(root, '.cbmignore')}`, 'check-ignore', '--no-index'];
        const isIgnored = (file: string) => {
          try {
            git(root, ...args, file);
            return true;
          } catch {
            return false;
          }
        };

        // Excluded by default business-code filter + custom excludePaths
        for (const excluded of [
          'software/project/keil.c',
          'Software/Project/ide.c',
          'source/Driver_STM32/stm32_hal.c',
          'source/drv/fm33/uart.c',
          'source/ThirdParty/FreeRTOS/tasks.c',
          'source/third_party/lwip/tcp.c',
          'source/Custom_SDK/sdk.c',
          'drv/uart/uart.c',
          'thirdparty/lib/a.c',
        ]) {
          expect(isIgnored(excluded), `expected ${excluded} to be excluded`).toBe(true);
        }

        // Business code stays indexed
        for (const kept of ['source/app/meter.c', 'source/app/meter.h', 'app/billing/bill.c', 'utils/crc.c']) {
          expect(isIgnored(kept), `expected ${kept} to be indexed`).toBe(false);
        }
      } finally {
        overlay.cleanup();
      }
    });

    it('excludes and includes folders with Chinese names', () => {
      const root = makeRoot();
      for (const dir of ['上位机', '备份/drv', 'app']) fs.mkdirSync(path.join(root, dir), { recursive: true });
      const overlay = prepareSourceOnlyOverlay(
        root,
        {},
        { cFamily: true, mode: 'full', excludePaths: ['上位机'], includePaths: ['备份/drv'] }
      );
      try {
        git(root, 'init', '-q');
        const args = ['-c', `core.excludesFile=${path.join(root, '.cbmignore')}`, 'check-ignore', '--no-index'];
        expect(() => git(root, ...args, '上位机/pc.c')).not.toThrow();
        expect(() => git(root, ...args, '备份/drv/uart.c')).toThrow();
        expect(() => git(root, ...args, 'app/meter.c')).toThrow();
      } finally {
        overlay.cleanup();
      }
      expect(fs.existsSync(path.join(root, '.cbmignore'))).toBe(false);
    });

    it('allows including driver and library folders when excludeLibraries is explicitly disabled', () => {
      const root = makeRoot();
      const overlay = prepareSourceOnlyOverlay(root, {}, { cFamily: true, mode: 'full', excludeLibraries: false });
      try {
        git(root, 'init', '-q');
        const args = ['-c', `core.excludesFile=${path.join(root, '.cbmignore')}`, 'check-ignore', '--no-index'];
        expect(() => git(root, ...args, 'drv/uart.c')).toThrow();
        expect(() => git(root, ...args, 'source/driver/stm32.c')).toThrow();
      } finally {
        overlay.cleanup();
      }
    });

    it('lists project directories with auto-exclusion reasons and honors explicit includePaths', () => {
      const root = makeRoot();
      for (const dir of [
        'software/project',
        'source/app',
        'source/Driver_STM32',
        'source/drv/uart',
        'source/drv/spi',
        'source/ThirdParty/FreeRTOS',
        'build',
      ]) {
        fs.mkdirSync(path.join(root, dir), { recursive: true });
      }

      const listed = listProjectDirectories(root, { excludeLibraries: true });
      const byPath = new Map(listed.map((item) => [item.path, item]));
      expect(byPath.get('software/project')).toMatchObject({ autoExcluded: true, autoReason: 'project' });
      expect(byPath.get('source/Driver_STM32')).toMatchObject({ autoExcluded: true, autoReason: 'driver' });
      expect(byPath.get('source/ThirdParty')).toMatchObject({ autoExcluded: true, autoReason: 'thirdparty' });
      expect(byPath.get('build')).toMatchObject({ autoExcluded: true, autoReason: 'build' });
      expect(byPath.get('source/app')).toMatchObject({ autoExcluded: false });

      const overlay = prepareSourceOnlyOverlay(
        root,
        {},
        {
          cFamily: true,
          mode: 'full',
          excludeLibraries: true,
          includePaths: ['source/driver_stm32', 'source/drv/uart'],
        }
      );
      try {
        git(root, 'init', '-q');
        const args = ['-c', `core.excludesFile=${path.join(root, '.cbmignore')}`, 'check-ignore', '--no-index'];
        const isIgnored = (file: string) => {
          try {
            git(root, ...args, file);
            return true;
          } catch {
            return false;
          }
        };

        // Force-included C files are indexed while keeping C-only filter and excluded siblings intact
        expect(isIgnored('source/Driver_STM32/stm32.c')).toBe(false);
        expect(isIgnored('source/Driver_STM32/notes.txt')).toBe(true);
        expect(isIgnored('source/drv/uart/uart.c')).toBe(false);
        expect(isIgnored('source/drv/spi/spi.c')).toBe(true);
        expect(isIgnored('source/app/meter.c')).toBe(false);
        expect(isIgnored('software/project/keil.c')).toBe(true);
      } finally {
        overlay.cleanup();
      }
    });

    it('keeps every wildcard rule in BUSINESS_ONLY_C_RULES aligned with classifyAutoExcludedDir', () => {
      const wildcardNames = BUSINESS_ONLY_C_RULES.map((rule) => /^\*\*\/([^/]+)\/$/.exec(rule)?.[1]).filter(
        (name): name is string => Boolean(name)
      );
      expect(wildcardNames.length).toBeGreaterThan(0);
      for (const name of wildcardNames) {
        expect(['driver', 'thirdparty'], `unexpected rule **/${name}/`).toContain(
          classifyAutoExcludedDir(`app/${name}`, name)
        );
      }
    });

    it('excludes the exact same library/driver/project folders as listProjectDirectories shows', () => {
      const root = makeRoot();
      const folders = [
        'app/mcu',
        'src/chip',
        'Libraries',
        'app/external',
        'meter/periph',
        'drivers',
        'source/Driver_STM32',
        'Software/Project',
        'third_party',
      ];
      for (const folder of folders) fs.mkdirSync(path.join(root, folder), { recursive: true });

      const listed = listProjectDirectories(root);
      const exactRules = new Set(discoverExactExcludedDirs(root, { excludeLibraries: true }));
      const wildcardNames = new Set(
        BUSINESS_ONLY_C_RULES.map((rule) => /^\*\*\/([^/]+)\/$/.exec(rule)?.[1]).filter((name): name is string =>
          Boolean(name)
        )
      );

      const excludedByRules = new Set(
        listed
          .filter(
            (item) =>
              exactRules.has(`/${item.path}/`) || item.path.split('/').some((segment) => wildcardNames.has(segment))
          )
          .map((item) => item.path)
      );
      const excludedByDialog = new Set(
        listed.filter((item) => item.autoExcluded && item.autoReason !== 'build').map((item) => item.path)
      );

      expect(excludedByRules).toEqual(excludedByDialog);
      for (const kept of ['app/mcu', 'src/chip', 'Libraries', 'app/external', 'meter/periph']) {
        expect(excludedByRules.has(kept)).toBe(false);
      }
      for (const skipped of ['drivers', 'source/Driver_STM32', 'Software/Project', 'third_party']) {
        expect(excludedByRules.has(skipped)).toBe(true);
      }
    });
  });

  it.each([
    ['GBK comments', Buffer.from([0x23, 0x20, 0xd6, 0xd0, 0xce, 0xc4, 0x0d, 0x0a])],
    ['mixed line endings', Buffer.from('# first\r\n# second\nlogs/')],
    ['UTF-8 BOM', Buffer.from('\uFEFF# user rules\r\n!/app/obj/')],
  ])('preserves %s byte for byte', (_name, original) => {
    const root = makeRoot();
    const filename = path.join(root, '.cbmignore');
    fs.writeFileSync(filename, original);
    const overlay = prepareSourceOnlyOverlay(root);
    expect(overlay.cleanup()).toEqual({ restored: true });
    expect(fs.readFileSync(filename)).toEqual(original);
  });

  it('rejects overlapping projects before touching an active shared Git filter', () => {
    const root = makeRoot();
    git(root, 'init', '-q');
    const nested = path.join(root, 'subproject');
    fs.mkdirSync(nested);
    const first = prepareSourceOnlyOverlay(root);
    const exclude = detectGit(root)!.infoExclude;
    const active = fs.readFileSync(exclude);
    try {
      expect(() => prepareSourceOnlyOverlay(nested)).toThrow(/already running.*Git repository/i);
      expect(fs.readFileSync(exclude)).toEqual(active);
      expect(fs.existsSync(path.join(nested, '.cbmignore'))).toBe(false);
    } finally {
      expect(first.cleanup()).toEqual({ restored: true });
    }
    expect(prepareSourceOnlyOverlay(nested).cleanup()).toEqual({ restored: true });
  });

  it('protects the Git filter from an index in another process', () => {
    const root = makeRoot();
    git(root, 'init', '-q');
    const nested = path.join(root, 'subproject');
    fs.mkdirSync(nested);
    const overlay = prepareSourceOnlyOverlay(root);
    const modulePath = path.resolve('resources/bundled-mcp/codebase-memory/lib/sourceFilter.cjs');
    try {
      const output = execFileSync(
        process.execPath,
        [
          '-e',
          `try { require(${JSON.stringify(modulePath)}).prepareSourceOnlyOverlay(process.argv[1]); console.log('acquired'); } catch(e) { console.log(e.message); }`,
          nested,
        ],
        { encoding: 'utf8', windowsHide: true }
      );
      expect(output).toMatch(/already running.*Git repository/i);
    } finally {
      expect(overlay.cleanup()).toEqual({ restored: true });
    }
  });

  it('recovers an overlay left by an exited process', () => {
    const root = makeRoot();
    git(root, 'init', '-q');
    const exclude = detectGit(root)!.infoExclude;
    const original = fs.readFileSync(exclude);
    const modulePath = path.resolve('resources/bundled-mcp/codebase-memory/lib/sourceFilter.cjs');
    execFileSync(
      process.execPath,
      ['-e', `require(${JSON.stringify(modulePath)}).prepareSourceOnlyOverlay(process.argv[1]);`, root],
      { windowsHide: true }
    );
    expect(prepareSourceOnlyOverlay(root).cleanup()).toEqual({ restored: true });
    expect(fs.readFileSync(exclude)).toEqual(original);
    expect(fs.existsSync(path.join(root, '.cbmignore'))).toBe(false);
  });

  it('does not recover a dead adapter while its native child is still alive', () => {
    const root = makeRoot();
    git(root, 'init', '-q');
    const indexLock = path.join(root, 'index.lock');
    fs.mkdirSync(indexLock);
    fs.writeFileSync(path.join(indexLock, 'owner.json'), JSON.stringify({ token: 'test', childPid: process.pid }));
    const modulePath = path.resolve('resources/bundled-mcp/codebase-memory/lib/sourceFilter.cjs');
    execFileSync(
      process.execPath,
      [
        '-e',
        `require(${JSON.stringify(modulePath)}).prepareSourceOnlyOverlay(process.argv[1], { indexLock: process.argv[2], indexToken: 'test' });`,
        root,
        indexLock,
      ],
      { windowsHide: true }
    );
    expect(() => prepareSourceOnlyOverlay(root)).toThrow(/already running/i);
    fs.writeFileSync(
      path.join(indexLock, 'owner.json'),
      JSON.stringify({ token: 'replacement', childPid: process.pid })
    );
    expect(prepareSourceOnlyOverlay(root).cleanup()).toEqual({ restored: true });
  });

  it('refuses recovery when a recorded index owner cannot be read', () => {
    const root = makeRoot();
    const indexLock = path.join(root, 'index.lock');
    fs.mkdirSync(indexLock);
    const modulePath = path.resolve('resources/bundled-mcp/codebase-memory/lib/sourceFilter.cjs');
    execFileSync(
      process.execPath,
      [
        '-e',
        `require(${JSON.stringify(modulePath)}).prepareSourceOnlyOverlay(process.argv[1], { indexLock: process.argv[2], indexToken: 'test' });`,
        root,
        indexLock,
      ],
      { windowsHide: true }
    );
    fs.writeFileSync(path.join(indexLock, 'owner.json'), '{interrupted');
    const active = fs.readFileSync(path.join(root, '.cbmignore'));
    expect(() => prepareSourceOnlyOverlay(root)).toThrow(/already running/i);
    expect(fs.readFileSync(path.join(root, '.cbmignore'))).toEqual(active);
  });

  it('recovers when a dead writer left a journal temporary file', () => {
    const root = makeRoot();
    const modulePath = path.resolve('resources/bundled-mcp/codebase-memory/lib/sourceFilter.cjs');
    execFileSync(
      process.execPath,
      ['-e', `require(${JSON.stringify(modulePath)}).prepareSourceOnlyOverlay(process.argv[1]);`, root],
      { windowsHide: true }
    );
    const lock = path.join(root, '.cbmignore.woody-source-lock');
    const owner = JSON.parse(fs.readFileSync(path.join(lock, 'owner.json'), 'utf8'));
    fs.writeFileSync(path.join(lock, `${owner.token}.tmp`), '{interrupted');
    expect(prepareSourceOnlyOverlay(root).cleanup()).toEqual({ restored: true });
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('rejects a forged recovery target before modifying any file', () => {
    const root = makeRoot();
    const outside = path.join(makeRoot(), 'outside.txt');
    fs.writeFileSync(outside, 'original');
    const modulePath = path.resolve('resources/bundled-mcp/codebase-memory/lib/sourceFilter.cjs');
    execFileSync(
      process.execPath,
      ['-e', `require(${JSON.stringify(modulePath)}).prepareSourceOnlyOverlay(process.argv[1]);`, root],
      { windowsHide: true }
    );
    const ownerFile = path.join(root, '.cbmignore.woody-source-lock', 'owner.json');
    const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
    owner.layers.push({
      filename: outside,
      expected: Buffer.from('original').toString('base64'),
      restore: Buffer.from('overwritten').toString('base64'),
      originallyExists: true,
    });
    fs.writeFileSync(ownerFile, JSON.stringify(owner));
    expect(() => prepareSourceOnlyOverlay(root)).toThrow(/recovery.*target/i);
    expect(fs.readFileSync(outside, 'utf8')).toBe('original');
  });

  it('releases the shared lock and restores Git rules when the project filter cannot be prepared', () => {
    const root = makeRoot();
    git(root, 'init', '-q');
    const exclude = detectGit(root)!.infoExclude;
    const original = Buffer.from([0x23, 0x20, 0xd6, 0xd0, 0xce, 0xc4, 0x0a]);
    fs.writeFileSync(exclude, original);
    fs.writeFileSync(path.join(root, '.cbmignore'), Buffer.from([0xff, 0xfe, 35, 0]));
    expect(() => prepareSourceOnlyOverlay(root)).toThrow(/UTF-16/);
    expect(fs.readFileSync(exclude)).toEqual(original);
    fs.unlinkSync(path.join(root, '.cbmignore'));
    expect(prepareSourceOnlyOverlay(root).cleanup()).toEqual({ restored: true });
  });

  it('leaves a ciphertext .cbmignore without null bytes untouched instead of corrupting it', () => {
    const root = makeRoot();
    const cbmignore = path.join(root, '.cbmignore');
    const ciphertext = Buffer.from(Array.from({ length: 64 }, (_, index) => ((index * 73 + 19) % 250) + 1));
    fs.writeFileSync(cbmignore, ciphertext);

    const overlay = prepareSourceOnlyOverlay(root);
    expect(fs.readFileSync(cbmignore)).toEqual(ciphertext);
    expect(overlay.cleanup()).toEqual({ restored: true });
    expect(fs.readFileSync(cbmignore)).toEqual(ciphertext);
  });

  it('allows independent repositories to index at the same time', () => {
    const firstRoot = makeRoot();
    const secondRoot = makeRoot();
    git(firstRoot, 'init', '-q');
    git(secondRoot, 'init', '-q');
    const first = prepareSourceOnlyOverlay(firstRoot);
    const second = prepareSourceOnlyOverlay(secondRoot);
    expect(second.cleanup()).toEqual({ restored: true });
    expect(first.cleanup()).toEqual({ restored: true });
  });
});
