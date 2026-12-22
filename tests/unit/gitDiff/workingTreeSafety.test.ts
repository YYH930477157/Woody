/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommitWorkflowService } from '@process/services/sourceControl/commitWorkflowService';
import { createGitCommandService } from '@process/services/sourceControl/gitCommandService';
import { createGitWorkingTreeService } from '@process/services/sourceControl/workbench/commit/workingTree';

const scope = { projectId: 'repo', peId: 'project', relativePath: '' };

describe('Git Diff working tree with a real index', () => {
  let root: string;
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();
  const write = (text: string, name = 'a.txt') => writeFileSync(join(root, name), text);
  const read = (name = 'a.txt') => readFileSync(join(root, name), 'utf8');
  const service = createGitWorkingTreeService({ resolveRoot: async () => root });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'woody-gitdiff-safety-'));
    git('init', '-qb', 'main');
    git('config', 'user.name', 'Tester');
    git('config', 'user.email', 'tester@example.invalid');
    git('config', 'commit.gpgSign', 'false');
    git('config', 'core.autocrlf', 'false');
    write('base\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'base');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('leaves a pending merge and its unmerged index intact', async () => {
    git('switch', '-qc', 'feature');
    write('theirs\n');
    write('feature\n', 'b.txt');
    git('add', '.');
    git('commit', '-qm', 'feature');
    git('switch', '-q', 'main');
    write('ours\n');
    git('commit', '-qam', 'main');
    expect(() => git('merge', 'feature')).toThrow();
    const before = git('rev-parse', 'HEAD', 'MERGE_HEAD');
    const request = { message: 'selected', files: [{ path: 'b.txt' }] };
    await expect(service.selectiveCommit(scope, request)).rejects.toThrow('operationInProgress');
    expect(git('rev-parse', 'HEAD', 'MERGE_HEAD')).toBe(before);
    git('merge', '--quit');
    await expect(service.selectiveCommit(scope, request)).rejects.toThrow('operationInProgress');
  });

  it('amends only the message without committing or unstaging other edits', async () => {
    write('staged\n');
    git('add', 'a.txt');
    write('unstaged\n');
    await service.selectiveCommit(scope, { amend: true, message: 'updated', files: [] });
    expect(git('log', '-1', '--format=%s')).toBe('updated');
    expect([git('show', 'HEAD:a.txt'), git('show', ':a.txt'), read()]).toEqual(['base', 'staged', 'unstaged\n']);
    await expect(service.selectiveCommit(scope, { message: 'empty', files: [] })).rejects.toThrow();
  });

  it('rejects a truncated selection even when invoked directly over the service boundary', async () => {
    write('omit\nkeep\n' + 'x'.repeat(2 * 1024 * 1024) + '\nTAIL\n');
    await expect(
      service.selectiveCommit(scope, {
        message: 'partial',
        files: [{ path: 'a.txt', resolvedContent: 'keep\n' }],
      })
    ).rejects.toThrow('selectionChanged');
    expect(git('show', 'HEAD:a.txt')).toBe('base');
  });

  it('preflights every discarded path before undoing any of them', async () => {
    write('draft\n');
    write('untracked\n', 'b.txt');
    await service.discard(scope, { paths: ['a.txt'], untrackedPaths: ['b.txt'] });
    write('recreated\n', 'b.txt');
    await expect(service.undo(scope)).rejects.toThrow('undoChanged');
    expect([read(), read('b.txt')]).toEqual(['base\n', 'recreated\n']);
  });

  it('requires explicit confirmation before discarding a batch that cannot be undone', async () => {
    write('second\n', 'b.txt');
    git('add', 'b.txt');
    git('commit', '-qm', 'second');
    write('draft\n');
    const large = 'x'.repeat(4 * 1024 * 1024 + 1);
    write(large, 'b.txt');
    const request = { paths: ['a.txt', 'b.txt'] };
    await expect(service.discard(scope, request)).rejects.toThrow('noUndo');
    expect(read()).toBe('draft\n');
    expect(read('b.txt') === large).toBe(true);
    await service.discard(scope, { ...request, allowWithoutUndo: true });
    expect([read(), read('b.txt')]).toEqual(['base\n', 'second\n']);
    expect((await service.undo(scope)).undone).toBe(false);
  });

  it('rejects a stale line selection when an agent edits the file without moving HEAD', async () => {
    write('first\nsecond\n');
    const expectedSha256 = createHash('sha256').update(read()).digest('hex');
    write('newer\nfirst\nsecond\n');
    await expect(
      service.selectiveCommit(scope, {
        message: 'partial',
        files: [{ path: 'a.txt', expectedSha256, resolvedContent: 'first\n' }],
      })
    ).rejects.toThrow('selectionChanged');
    expect(git('show', 'HEAD:a.txt')).toBe('base');
  });

  it('keeps the new file if an untracked path is recreated during discard', async () => {
    const concurrent = createGitWorkingTreeService({
      resolveRoot: async () => root,
      trash: async (target) => {
        rmSync(target);
        writeFileSync(target, 'newer\n');
      },
    });
    write('draft\n', 'new.txt');
    await concurrent.discard(scope, { paths: [], untrackedPaths: ['new.txt'] });
    await expect(concurrent.undo(scope)).rejects.toThrow('undoChanged');
    expect(read('new.txt')).toBe('newer\n');
  });

  it('undoes a text rollback without overwriting later work', async () => {
    write('draft\n');
    const request = {
      file: 'a.txt',
      content: 'base\n',
      discardHunk: true,
      expectedSha256: createHash('sha256').update(read()).digest('hex'),
    };
    await service.writeFile(scope, request);
    write('agent\n');
    await expect(service.undo(scope)).rejects.toThrow('undoChanged');
    expect(read()).toBe('agent\n');
    write('base\n');
    await service.undo(scope);
    expect(read()).toBe('draft\n');
  });

  it('publishes only selected lines through Woody and leaves other edits unstaged', async () => {
    write('selected\nexcluded\n');
    const workflow = createCommitWorkflowService(createGitCommandService());
    const fields = { reason: 'fix', scope: 'core', solution: 'update', impact: 'none', tests: 'unit' };
    const prepared = await workflow.prepare({
      repoPath: root,
      branch: 'main',
      selectedPaths: ['a.txt'],
      scannerConfigs: [],
      scan: vi.fn(),
      partialFiles: [
        {
          path: 'a.txt',
          resolvedContent: 'selected\n',
          expectedSha256: createHash('sha256').update(read()).digest('hex'),
        },
      ],
      messageFields: fields,
      checks: { scanners: [], compile: false, autoRepair: false },
    });
    expect(prepared.state).toBe('confirmation');
    const result = await workflow.commit(prepared.id, fields);
    expect(result.state, result.reason).toBe('completed');
    expect([git('show', 'HEAD:a.txt'), git('show', ':a.txt'), read()]).toEqual([
      'selected',
      'selected',
      'selected\nexcluded\n',
    ]);
  }, 30000);
});
