/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitCommandOutput, GitExecutor } from '@process/services/sourceControl/workbench/executor';
import { createGitWorkingTreeService } from '@process/services/sourceControl/workbench/commit/workingTree';
import {
  buildUntrackedFilePatch,
  parseNameStatusZ,
  parseNumstatZ,
  parsePorcelainV2Status,
} from '@process/services/sourceControl/workbench/commit/workingTree/parsers';
import { createWorkingTreeUndoStack } from '@process/services/sourceControl/workbench/commit/workingTree/undoStack';
import {
  DIFFCODE_RELEASES_URL,
  detectExternalDiffCode,
  launchExternalDiffCode,
} from '@process/services/sourceControl/workbench/commit/workingTree/externalDiffCode';

const SCOPE = { projectId: 'proj-1', peId: 'pe-1', relativePath: '' };
const HEAD_SHA = 'a'.repeat(40);
const NEW_HEAD_SHA = 'b'.repeat(40);
const BASE_SHA = 'c'.repeat(40);

describe('workingTree parsers (porcelain v2, numstat -z, name-status -z)', () => {
  it('parses branch headers, staged/unstaged, renames, conflicts, and untracked entries', () => {
    const porcelain = [
      `# branch.oid ${HEAD_SHA}`,
      '# branch.head feat/diff',
      '# branch.upstream origin/feat/diff',
      '# branch.ab +2 -1',
      '1 MM N... 100644 100644 100644 h1 h2 src/dual.ts',
      '2 R. N... 100644 100644 100644 h1 h2 R100 src/newName.ts',
      'src/oldName.ts',
      'u UU N... 100644 100644 100644 100644 h1 h2 h3 src/conflict.ts',
      '? notes/todo.md',
      '',
    ].join('\0');

    const status = parsePorcelainV2Status(porcelain, 'merge');
    expect(status.branch).toBe('feat/diff');
    expect(status.ahead).toBe(2);
    expect(status.behind).toBe(1);
    expect(status.staged.map((f) => [f.path, f.oldPath])).toEqual([
      ['src/dual.ts', undefined],
      ['src/newName.ts', 'src/oldName.ts'],
    ]);
    expect(status.conflicted[0]?.path).toBe('src/conflict.ts');
  });

  it('parses ordinary, renamed, and binary numstat -z and name-status -z streams', () => {
    const numstat = parseNumstatZ(
      ['12\t3\tsrc/a.ts', '-\t-\tlogo.png', '4\t1\t', 'src/old.ts', 'src/new.ts', ''].join('\0')
    );
    expect(numstat.get('src/a.ts')).toEqual({ binary: false, additions: 12, deletions: 3 });
    expect(numstat.get('logo.png')).toEqual({ binary: true });
    expect(numstat.get('src/new.ts')).toEqual({ binary: false, additions: 4, deletions: 1 });

    const nameStatus = parseNameStatusZ('M\0src/a.ts\0R100\0src/old.ts\0src/new.ts\0');
    expect(nameStatus).toEqual([
      { path: 'src/a.ts', status: 'M' },
      { path: 'src/new.ts', oldPath: 'src/old.ts', status: 'R' },
    ]);
  });

  it('handles detached/unborn status headers and empty untracked file patch', () => {
    expect(parsePorcelainV2Status('# branch.oid (initial)\0# branch.head main\0', null).head).toBeNull();
    expect(buildUntrackedFilePatch('empty.txt', '')).toContain('new file mode 100644');
  });
});

describe('createGitWorkingTreeService (full documents, conflict-safe edits, selective commit, undo, compare)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  const makeTempRepo = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'woody-gd-'));
    tempDirs.push(dir);
    return dir;
  };

  it('reads full-file text & image documents and blocks saving when disk file changed concurrently', async () => {
    const root = await makeTempRepo();
    const crlfContent = 'const a = 1;\r\nconst b = 20;\r\n';
    await writeFile(path.join(root, 'app.ts'), crlfContent, 'utf8');
    await writeFile(path.join(root, 'icon.png'), Buffer.from([137, 80, 78, 71]));

    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args[1] === '--verify') return { stdout: `${HEAD_SHA}\n`, stderr: '', code: 0 };
      if (args[0] === 'cat-file' && args[1] === '-e') return { stdout: '', stderr: '', code: 0 };
      if (args[0] === 'cat-file' && args[1] === '-s') return { stdout: '25\n', stderr: '', code: 0 };
      if (args[0] === 'cat-file' && args[1] === 'blob' && args[2] === 'HEAD:app.ts') {
        const oldBuf = Buffer.from('const a = 1;\r\nconst b = 2;\r\n', 'utf8');
        return { stdout: oldBuf.toString('utf8'), buffer: oldBuf, stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 1 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
    });

    const doc = await service.fileDocument(SCOPE, { file: 'app.ts', source: 'worktree', againstHead: true });
    expect(doc.editable).toBe(true);
    expect(doc.lineEnding).toBe('crlf');
    expect(doc.oldContent).toBe('const a = 1;\nconst b = 2;\n');
    expect(doc.newContent).toBe('const a = 1;\nconst b = 20;\n');
    expect(doc.newSha256).toBe(createHash('sha256').update(Buffer.from(crlfContent, 'utf8')).digest('hex'));

    // Concurrent agent modification on disk must block stale save!
    await writeFile(path.join(root, 'app.ts'), 'agent touched this\r\n', 'utf8');
    await expect(
      service.writeFile(SCOPE, {
        file: 'app.ts',
        content: 'my edit\n',
        expectedSha256: doc.newSha256,
        lineEnding: 'crlf',
      })
    ).rejects.toThrow('modified on disk');

    // Reloading fresh sha allows save and preserves CRLF bytes on disk.
    const freshDoc = await service.fileDocument(SCOPE, { file: 'app.ts', source: 'worktree', againstHead: true });
    await service.writeFile(SCOPE, {
      file: 'app.ts',
      content: 'line1\nline2\n',
      expectedSha256: freshDoc.newSha256,
      lineEnding: freshDoc.lineEnding,
    });
    const rawSaved = await readFile(path.join(root, 'app.ts'), 'utf8');
    expect(rawSaved).toBe('line1\r\nline2\r\n');

    // Image document returns data URL preview.
    const imgDoc = await service.fileDocument(SCOPE, { file: 'icon.png', source: 'worktree', untracked: true });
    expect(imgDoc.isImage).toBe(true);
    expect(imgDoc.newImageDataUrl).toMatch(/^data:image\/png;base64,/);

    // Path traversal is blocked.
    await expect(service.fileDocument(SCOPE, { file: '../outside.ts', source: 'worktree' })).rejects.toThrow();
  });

  it('commits partial resolved file content via isolated GIT_INDEX_FILE without modifying disk', async () => {
    const root = await makeTempRepo();
    await writeFile(path.join(root, 'partial.ts'), 'const a = 10;\nconst b = 20;\n', 'utf8');

    const seenIndexEnvs: Array<string | undefined> = [];
    const commands: Array<{ args: string[]; input?: string }> = [];
    let headNow = HEAD_SHA;

    const git: GitExecutor = vi.fn(async (_cwd, args, _allowFailure, options): Promise<GitCommandOutput> => {
      seenIndexEnvs.push(options?.env?.GIT_INDEX_FILE);
      commands.push({ args, input: options?.input?.toString('utf8') });
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === 'HEAD') {
        return { stdout: `${headNow}\n`, stderr: '', code: 0 };
      }
      if (args[0] === 'hash-object') return { stdout: `${'d'.repeat(40)}\n`, stderr: '', code: 0 };
      if (args[0] === 'commit') {
        headNow = NEW_HEAD_SHA;
        return { stdout: '[main bbbbbbb] feat: partial\n', stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
    });

    const res = await service.selectiveCommit(SCOPE, {
      message: 'feat: partial line commit',
      expectedHead: HEAD_SHA,
      files: [{ path: 'partial.ts', resolvedContent: 'const a = 10;\nconst b = 2;\n' }],
    });

    expect(res.hash).toBe(NEW_HEAD_SHA);
    expect(seenIndexEnvs.some((envPath) => Boolean(envPath && envPath.includes('woody-git-index-')))).toBe(true);
    expect(commands.some((c) => c.args[0] === 'hash-object' && c.input === 'const a = 10;\nconst b = 2;\n')).toBe(true);
    // Working-tree file on disk remains completely untouched!
    expect(await readFile(path.join(root, 'partial.ts'), 'utf8')).toBe('const a = 10;\nconst b = 20;\n');

    // Mismatched expectedHead must block selectiveCommit.
    await expect(
      service.selectiveCommit(SCOPE, {
        message: 'stale',
        expectedHead: HEAD_SHA,
        files: [{ path: 'partial.ts' }],
      })
    ).rejects.toThrow('HEAD changed');
  });

  it('restores discarded files and undoes fresh commits via undoStack, refusing when HEAD moved', async () => {
    const root = await makeTempRepo();
    const targetFile = path.join(root, 'work.ts');
    await writeFile(targetFile, 'precious draft\n', 'utf8');

    let headNow = HEAD_SHA;
    const undoStack = createWorkingTreeUndoStack();
    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args[1] === '--verify' && args[2] === 'HEAD') {
        return { stdout: `${headNow}\n`, stderr: '', code: 0 };
      }
      if (args[0] === 'checkout' && args[1] === '--') {
        await writeFile(targetFile, 'head version\n', 'utf8');
        return { stdout: '', stderr: '', code: 0 };
      }
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({
      resolveRoot: async () => root,
      git,
      run: async (_r, op) => op(),
      undoStack,
    });

    await service.discard(SCOPE, { paths: ['work.ts'] });
    expect(await readFile(targetFile, 'utf8')).toBe('head version\n');
    expect(undoStack.peek(root)?.kind).toBe('discard');

    const undone = await service.undo(SCOPE);
    expect(undone.undone).toBe(true);
    expect(await readFile(targetFile, 'utf8')).toBe('precious draft\n');

    // Record a commit, move HEAD externally, and verify undo blocks safely.
    undoStack.recordCommit(root, 'feat: test', 1, NEW_HEAD_SHA, HEAD_SHA);
    headNow = BASE_SHA;
    await expect(service.undo(SCOPE)).rejects.toThrow('HEAD has moved');
  });

  it('compares working tree against branch fork-point and rejects unborn repositories', async () => {
    const root = await makeTempRepo();
    let hasHead = true;

    const git: GitExecutor = vi.fn(async (_cwd, args): Promise<GitCommandOutput> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return { stdout: `${root}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args.at(-1) === 'main^{commit}')
        return { stdout: `${BASE_SHA}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-parse' && args[2] === 'HEAD') {
        return hasHead ? { stdout: `${HEAD_SHA}\n`, stderr: '', code: 0 } : { stdout: '', stderr: 'fatal', code: 128 };
      }
      if (args[0] === 'merge-base') return { stdout: `${BASE_SHA}\n`, stderr: '', code: 0 };
      if (args[0] === 'rev-list') return { stdout: '1\t3\n', stderr: '', code: 0 };
      if (args[0] === 'diff' && args.includes('--name-status'))
        return { stdout: 'M\0src/agent.ts\0', stderr: '', code: 0 };
      if (args[0] === 'diff' && args.includes('--numstat'))
        return { stdout: '15\t2\tsrc/agent.ts\0', stderr: '', code: 0 };
      if (args[0] === 'ls-files') return { stdout: 'src/new.ts\0', stderr: '', code: 0 };
      return { stdout: '', stderr: '', code: 0 };
    });

    const service = createGitWorkingTreeService({ resolveRoot: async () => root, git });
    const cmp = await service.compareBranch(SCOPE, { baseRef: 'main' });
    expect(cmp.ahead).toBe(3);
    expect(cmp.behind).toBe(1);
    expect(cmp.files).toEqual([
      { path: 'src/agent.ts', status: 'M', untracked: false, additions: 15, deletions: 2 },
      { path: 'src/new.ts', status: '?', untracked: true },
    ]);

    hasHead = false;
    await expect(service.compareBranch(SCOPE, { baseRef: 'main' })).rejects.toThrow('no commits yet');
  });
});

describe('externalDiffCode detector & launcher', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it('detects existing executable, spawns detached window, and falls back to download URL when absent', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'woody-ext-dc-'));
    tempDirs.push(dir);
    const fakeExe = path.join(dir, 'DiffCode.exe');
    await writeFile(fakeExe, 'stub', { mode: 0o755 });

    const found = await detectExternalDiffCode([fakeExe]);
    expect(found).toEqual({ installed: true, executable: fakeExe });

    const openExternalUrl = vi.fn(async () => {});
    const missingRes = await launchExternalDiffCode(dir, {
      customCandidates: [path.join(dir, 'nonexistent-DiffCode')],
      openExternalUrl,
      openDownloadIfMissing: true,
    });
    expect(missingRes).toEqual({ opened: false, downloadUrl: DIFFCODE_RELEASES_URL });
    expect(openExternalUrl).toHaveBeenCalledWith(DIFFCODE_RELEASES_URL);

    const spawnMock = vi.fn(() => {
      const proc = new EventEmitter() as EventEmitter & { unref: () => void };
      proc.unref = vi.fn();
      queueMicrotask(() => proc.emit('spawn'));
      return proc;
    });
    const launched = await launchExternalDiffCode(dir, {
      customCandidates: [fakeExe],
      spawnProcess: spawnMock as unknown as typeof import('node:child_process').spawn,
    });
    expect(launched).toEqual({ opened: true });
    expect(spawnMock).toHaveBeenCalledWith(fakeExe, [dir], expect.objectContaining({ detached: true }));
  });
});
