import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createGitOperationService } from '@process/services/sourceControl/workbench/operations';
import type { GitOperationRequest } from '@/common/types/sourceControl/operationTypes';
import { createCommitWorkflowService } from '@process/services/sourceControl/commitWorkflowService';
import { createGitCommandService } from '@process/services/sourceControl/gitCommandService';
import { repositoryCoordinator } from '@process/services/sourceControl/workbench/coordinator';
import { createGitWorkbenchService } from '@process/services/sourceControl/workbench/service';
import { createGitExecutor } from '@process/services/sourceControl/workbench/executor';

const scope = { projectId: 'project', peId: 'root', relativePath: '' };
let root: string;
let head: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
const operate = (request: GitOperationRequest) =>
  createGitOperationService({ resolveRoot: async () => root }).operate(scope, request);
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'woody-ops-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.test');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'core.autocrlf', 'false');
  await writeFile(path.join(root, 'file.txt'), 'base\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  head = git('rev-parse', 'HEAD');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

describe('allowlisted Git operations', { timeout: 30_000 }, () => {
  it('blocks history editing when the resolved Git version lacks the required capability', async () => {
    const service = createGitOperationService({
      resolveRoot: async () => root,
      capabilities: { updateRefs: true, memoryHistoryEdit: false },
    });
    const result = await service.operate(scope, {
      kind: 'history.reword',
      commit: head,
      message: 'rewritten',
      expectedHead: head,
      expectedBranch: 'main',
      confirmed: true,
    });

    expect(result).toMatchObject({ state: 'blocked' });
    expect(result.output).toContain('Git 2.40');
  });
  it('omits --no-update-refs for Git versions before 2.38', async () => {
    const calls: string[][] = [];
    const actual = createGitExecutor('git', false);
    const service = createGitOperationService({
      resolveRoot: async () => root,
      git: async (...args) => {
        calls.push(args[1]);
        return actual(...args);
      },
      capabilities: { updateRefs: false },
    });

    const result = await service.operate(scope, {
      kind: 'rebase',
      target: head,
      expectedHead: head,
      expectedBranch: 'main',
      confirmed: true,
    });
    expect(result.state, result.output).toBe('complete');
    const rebase = calls.find((args) => args[0] === 'rebase');
    expect(rebase).toEqual(['rebase', '--no-autostash', head]);
  });
  it('explicitly marks a bounded stash preview even when the full patch exceeds the general command limit', async () => {
    await writeFile(path.join(root, 'file.txt'), 'large stash line\n'.repeat(600000));
    git('stash', 'push', '-qm', 'large');
    const hash = git('rev-parse', 'stash@{0}');
    const result = await operate({ kind: 'stash.show', ref: 'stash@{0}', expectedRef: hash });
    expect(result).toMatchObject({ state: 'complete', data: { truncated: true } });
    expect(result.data?.patch?.length).toBeLessThanOrEqual(256 * 1024);
    expect(result.data?.patch).toContain('+large stash line');
  });
  it('deletes an annotated tag using the raw object identity exposed with its peeled commit', async () => {
    git('tag', '-a', 'annotated', '-m', 'annotation');
    const ref = (await createGitWorkbenchService({ resolveRoot: async () => root }).refs(scope)).find(
      (row) => row.name === 'annotated'
    )!;
    expect(ref).toMatchObject({ hash: head, objectHash: git('rev-parse', 'refs/tags/annotated') });
    expect(
      (await operate({ kind: 'tag.delete', name: ref.name, expectedRef: ref.objectHash!, confirmed: true })).state
    ).toBe('complete');
  });
  it('applies the reviewed stash hash and keeps both entries if an external process shifts the selector', async () => {
    await writeFile(path.join(root, 'file.txt'), 'original\n');
    git('stash', 'push', '-qm', 'original');
    const original = git('rev-parse', 'stash@{0}');
    const realGit = createGitExecutor('git', false);
    let shifted = false;
    const service = createGitOperationService({
      resolveRoot: async () => root,
      git: async (cwd, args, allowFailure, options) => {
        if (!shifted && args[0] === 'stash' && ['apply', 'pop'].includes(args[1])) {
          shifted = true;
          await writeFile(path.join(root, 'file.txt'), 'external\n');
          git('stash', 'push', '-qm', 'external');
        }
        return realGit(cwd, args, allowFailure, options);
      },
    });
    const result = await service.operate(scope, {
      kind: 'stash.pop',
      ref: 'stash@{0}',
      expectedRef: original,
      expectedHead: head,
      confirmed: true,
    });
    expect(result.state).toBe('blocked');
    expect(await readFile(path.join(root, 'file.txt'), 'utf8')).toBe('original\n');
    expect(git('rev-parse', 'stash@{1}')).toBe(original);
  });
  it('inspects detached HEAD and ongoing operations without performing writes', async () => {
    git('checkout', '-q', '--detach');
    expect((await operate({ kind: 'inspect' })).data).toMatchObject({ head, branch: null, operation: null });
    await writeFile(path.join(root, '.git', 'MERGE_HEAD'), head + '\n');
    expect((await operate({ kind: 'inspect' })).data).toMatchObject({ operation: 'merge' });
    expect((await operate({ kind: 'tag.create', name: 'blocked', target: head })).state).toBe('blocked');
  });
  it('blocks raw arguments and stale HEAD without changing references', async () => {
    expect(
      (await operate({ kind: 'branch.create', name: 'new', startPoint: 'HEAD', expectedHead: '0'.repeat(40) })).state
    ).toBe('blocked');
    expect(
      (
        await operate({
          kind: 'branch.create',
          name: 'new',
          startPoint: 'HEAD',
          expectedHead: head,
          args: ['--force'],
        } as GitOperationRequest)
      ).state
    ).toBe('blocked');
    expect(git('branch', '--list', 'new')).toBe('');
  });
  it('creates, switches and renames branches using verified references', async () => {
    expect((await operate({ kind: 'branch.create', name: 'topic', startPoint: head, expectedHead: head })).state).toBe(
      'complete'
    );
    expect((await operate({ kind: 'branch.switch', name: 'topic', expectedHead: head })).state).toBe('complete');
    expect(
      (
        await operate({
          kind: 'branch.rename',
          name: 'topic',
          newName: 'renamed',
          expectedRef: head,
          expectedHead: head,
          confirmed: true,
        })
      ).state
    ).toBe('complete');
    expect(git('branch', '--show-current')).toBe('renamed');
  });
  it('refuses deleting an unmerged branch and requires confirmation', async () => {
    git('checkout', '-qb', 'topic');
    await writeFile(path.join(root, 'file.txt'), 'topic\n');
    git('commit', '-qam', 'topic');
    const target = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');
    expect(
      (
        await operate({
          kind: 'branch.delete',
          name: 'topic',
          expectedRef: target,
          expectedHead: head,
          confirmed: true,
        })
      ).state
    ).toBe('error');
    expect(
      (
        await operate({
          kind: 'branch.delete',
          name: 'topic',
          expectedRef: target,
          expectedHead: head,
          confirmed: false,
        } as unknown as GitOperationRequest)
      ).state
    ).toBe('blocked');
    expect(git('rev-parse', 'topic')).toBe(target);
  });
  it('creates and removes tags with a verified expected object', async () => {
    expect((await operate({ kind: 'tag.create', name: 'v1', target: head })).state).toBe('complete');
    expect(
      (await operate({ kind: 'tag.delete', name: 'v1', expectedRef: '0'.repeat(40), confirmed: true })).state
    ).toBe('blocked');
    expect((await operate({ kind: 'tag.delete', name: 'v1', expectedRef: head, confirmed: true })).state).toBe(
      'complete'
    );
  });
  it('saves untracked files and rejects a shifted stash selector', async () => {
    await writeFile(path.join(root, 'new.txt'), 'untracked');
    expect(
      (await operate({ kind: 'stash.save', message: 'saved', includeUntracked: true, expectedHead: head })).state
    ).toBe('complete');
    const hash = git('rev-parse', 'stash@{0}');
    expect((await operate({ kind: 'stash.list' })).data?.stashes?.[0]).toMatchObject({ ref: 'stash@{0}', hash });
    expect(
      (await operate({ kind: 'stash.drop', ref: 'stash@{0}', expectedRef: '0'.repeat(40), confirmed: true })).state
    ).toBe('blocked');
    const popped = await operate({
      kind: 'stash.pop',
      ref: 'stash@{0}',
      expectedRef: hash,
      expectedHead: head,
      confirmed: true,
    });
    expect(popped.state, popped.output).toBe('complete');
    expect(await readFile(path.join(root, 'new.txt'), 'utf8')).toBe('untracked');
  });
  it('preserves stash on pop conflict and blocks subsequent mutations', async () => {
    await writeFile(path.join(root, 'file.txt'), 'stashed\n');
    git('stash', 'push', '-qm', 'stashed');
    const hash = git('rev-parse', 'stash@{0}');
    await writeFile(path.join(root, 'file.txt'), 'committed\n');
    git('commit', '-qam', 'other');
    head = git('rev-parse', 'HEAD');
    const outcome = await operate({
      kind: 'stash.pop',
      ref: 'stash@{0}',
      expectedRef: hash,
      expectedHead: head,
      confirmed: true,
    });
    expect(outcome).toMatchObject({ state: 'conflict', files: ['file.txt'] });
    expect(git('rev-parse', 'stash@{0}')).toBe(hash);
    expect(
      (await operate({ kind: 'branch.create', name: 'blocked', startPoint: head, expectedHead: head })).state
    ).toBe('blocked');
  });
  it('lists linked worktrees without accepting arbitrary mutation paths', async () => {
    expect((await operate({ kind: 'worktree.list' })).data?.worktrees?.[0]).toMatchObject({
      head,
      branch: 'main',
      main: true,
    });
    expect((await operate({ kind: 'worktree.remove', path: '..' } as unknown as GitOperationRequest)).state).toBe(
      'blocked'
    );
  });
  it('uses an explicit bare remote for fetch and push and safely manages its configuration', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    expect((await operate({ kind: 'remote.add', name: 'origin', url: bare })).state).toBe('complete');
    expect(
      (
        await operate({
          kind: 'push',
          remote: 'origin',
          branch: 'main',
          remoteBranch: 'main',
          expectedHead: head,
          confirmed: true,
        })
      ).state
    ).toBe('complete');
    expect((await operate({ kind: 'fetch', remote: 'origin' })).state).toBe('complete');
    expect((await operate({ kind: 'remote.list' })).data?.remotes?.[0]).toMatchObject({
      name: 'origin',
      fetchUrl: bare,
    });
    expect((await operate({ kind: 'remote.remove', name: 'origin', expectedUrl: bare, confirmed: true })).state).toBe(
      'complete'
    );
  });
  it('rejects option and transport injection', async () => {
    expect(
      (await operate({ kind: 'branch.create', name: '--force', startPoint: head, expectedHead: head })).state
    ).toBe('blocked');
    expect((await operate({ kind: 'remote.add', name: 'bad', url: 'ext::sh -c false' })).state).toBe('blocked');
    expect(
      (await operate({ kind: 'remote.add', name: 'bad', url: 'https://user:secret@example.test/repo' })).state
    ).toBe('blocked');
  });
  it('keeps local content when a branch switch would overwrite it', async () => {
    git('checkout', '-qb', 'topic');
    await writeFile(path.join(root, 'file.txt'), 'topic\n');
    git('commit', '-qam', 'topic');
    git('checkout', '-q', 'main');
    await writeFile(path.join(root, 'file.txt'), 'local\n');
    expect(await operate({ kind: 'branch.switch', name: 'topic', expectedHead: head })).toMatchObject({
      state: 'blocked',
      files: ['file.txt'],
    });
    expect(await readFile(path.join(root, 'file.txt'), 'utf8')).toBe('local\n');
    expect(git('branch', '--show-current')).toBe('main');
  });
  it('does not rename onto an existing branch and deletes a merged branch safely', async () => {
    git('branch', 'topic');
    expect(
      (
        await operate({
          kind: 'branch.rename',
          name: 'topic',
          newName: 'main',
          expectedHead: head,
          expectedRef: head,
          confirmed: true,
        })
      ).state
    ).toBe('error');
    expect(
      (await operate({ kind: 'branch.delete', name: 'topic', expectedHead: head, expectedRef: head, confirmed: true }))
        .state
    ).toBe('complete');
    expect(git('branch', '--list', 'topic')).toBe('');
  });
  it('shows and applies a stash without dropping it, then drops only its expected identity', async () => {
    await writeFile(path.join(root, 'file.txt'), 'stashed\n');
    git('stash', 'push', '-qm', 'saved');
    const hash = git('rev-parse', 'stash@{0}');
    expect((await operate({ kind: 'stash.show', ref: 'stash@{0}', expectedRef: hash })).data?.patch).toContain(
      '+stashed'
    );
    expect(
      (await operate({ kind: 'stash.apply', ref: 'stash@{0}', expectedRef: hash, expectedHead: head })).state
    ).toBe('complete');
    expect(git('rev-parse', 'stash@{0}')).toBe(hash);
    expect((await operate({ kind: 'stash.drop', ref: 'stash@{0}', expectedRef: hash, confirmed: true })).state).toBe(
      'complete'
    );
    expect(await readFile(path.join(root, 'file.txt'), 'utf8')).toBe('stashed\n');
  });
  it('requires the reviewed remote URL before replacing it and redacts existing credentials', async () => {
    git('remote', 'add', 'origin', 'https://example.test/old');
    expect(
      (
        await operate({
          kind: 'remote.setUrl',
          name: 'origin',
          url: 'https://example.test/new',
          expectedUrl: 'https://example.test/wrong',
          confirmed: true,
        })
      ).state
    ).toBe('blocked');
    expect(
      (
        await operate({
          kind: 'remote.setUrl',
          name: 'origin',
          url: 'https://example.test/new',
          expectedUrl: 'https://example.test/old',
          confirmed: true,
        })
      ).state
    ).toBe('complete');
    git('remote', 'set-url', 'origin', 'https://user:secret@example.test/repo?token=secret');
    expect(JSON.stringify(await operate({ kind: 'remote.list' }))).not.toContain('secret');
    expect((await operate({ kind: 'fetch', remote: 'origin' })).state).toBe('blocked');
  });
  it('pulls only a fast-forward and rejects a divergent remote without losing local commits', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    git('remote', 'add', 'origin', bare);
    git('push', '-q', 'origin', 'main');
    const peer = path.join(root, 'peer');
    git('clone', '-q', '-b', 'main', bare, peer);
    const peerGit = (...args: string[]) => git('-C', peer, ...args);
    peerGit('config', 'user.name', 'Peer');
    peerGit('config', 'user.email', 'peer@example.test');
    peerGit('config', 'commit.gpgsign', 'false');
    await writeFile(path.join(peer, 'peer.txt'), 'remote');
    peerGit('add', 'peer.txt');
    peerGit('commit', '-qm', 'remote');
    peerGit('push', '-q', 'origin', 'main');
    expect(
      (
        await operate({
          kind: 'pull',
          remote: 'origin',
          branch: 'main',
          remoteBranch: 'main',
          expectedHead: head,
        })
      ).state
    ).toBe('complete');
    await writeFile(path.join(root, 'local.txt'), 'local');
    git('add', 'local.txt');
    git('commit', '-qm', 'local');
    head = git('rev-parse', 'HEAD');
    await writeFile(path.join(peer, 'peer.txt'), 'new remote');
    peerGit('commit', '-qam', 'new remote');
    peerGit('push', '-q', 'origin', 'main');
    expect(
      (
        await operate({
          kind: 'pull',
          remote: 'origin',
          branch: 'main',
          remoteBranch: 'main',
          expectedHead: head,
        })
      ).state
    ).toBe('error');
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(
      (
        await operate({
          kind: 'push',
          remote: 'origin',
          branch: 'main',
          remoteBranch: 'main',
          expectedHead: head,
          confirmed: true,
        })
      ).state
    ).toBe('error');
  });
  it('pulls and pushes across a differently named remote branch and validates remoteBranch', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    git('remote', 'add', 'origin', bare);
    git('checkout', '-qb', 'local-dev');
    git('push', '-q', 'origin', 'refs/heads/local-dev:refs/heads/feature/remote-name');
    git('fetch', '-q', 'origin');
    git('branch', '--set-upstream-to=origin/feature/remote-name', 'local-dev');

    await writeFile(path.join(root, 'local.txt'), 'from local-dev\n');
    git('add', 'local.txt');
    git('commit', '-qm', 'local dev commit');
    head = git('rev-parse', 'HEAD');

    const pushed = await operate({
      kind: 'push',
      remote: 'origin',
      branch: 'local-dev',
      remoteBranch: 'feature/remote-name',
      expectedHead: head,
      confirmed: true,
    });
    expect(pushed.state, pushed.output).toBe('complete');
    const remoteHeads = git('ls-remote', '--heads', bare);
    expect(remoteHeads).toContain(`${head}\trefs/heads/feature/remote-name`);
    expect(remoteHeads).not.toContain('refs/heads/local-dev');

    const peer = path.join(root, 'peer');
    git('clone', '-q', '-b', 'feature/remote-name', bare, peer);
    const peerGit = (...args: string[]) => git('-C', peer, ...args);
    peerGit('config', 'user.name', 'Peer');
    peerGit('config', 'user.email', 'peer@example.test');
    peerGit('config', 'commit.gpgsign', 'false');
    await writeFile(path.join(peer, 'peer.txt'), 'from peer\n');
    peerGit('add', 'peer.txt');
    peerGit('commit', '-qm', 'peer commit');
    const peerHead = peerGit('rev-parse', 'HEAD');
    peerGit('push', '-q', 'origin', 'feature/remote-name');

    const pulled = await operate({
      kind: 'pull',
      remote: 'origin',
      branch: 'local-dev',
      remoteBranch: 'feature/remote-name',
      expectedHead: head,
    });
    expect(pulled.state, pulled.output).toBe('complete');
    expect(git('rev-parse', 'HEAD')).toBe(peerHead);
    expect(git('branch', '--show-current')).toBe('local-dev');

    const pushedNew = await operate({
      kind: 'push',
      remote: 'origin',
      branch: 'local-dev',
      remoteBranch: 'feature/other',
      setUpstream: true,
      expectedHead: peerHead,
      confirmed: true,
    });
    expect(pushedNew.state, pushedNew.output).toBe('complete');
    expect(git('config', '--get', 'branch.local-dev.merge')).toBe('refs/heads/feature/other');
    expect(git('ls-remote', '--heads', bare)).toContain(`${peerHead}\trefs/heads/feature/other`);

    expect(
      await operate({
        kind: 'pull',
        remote: 'origin',
        branch: 'local-dev',
        remoteBranch: 'bad..name',
        expectedHead: peerHead,
      })
    ).toMatchObject({ state: 'blocked', reason: 'invalidInput' });
    expect(
      await operate({
        kind: 'push',
        remote: 'origin',
        branch: 'local-dev',
        remoteBranch: 'bad..name',
        expectedHead: peerHead,
        confirmed: true,
      })
    ).toMatchObject({ state: 'blocked', reason: 'invalidInput' });
    expect(
      await operate({
        kind: 'push',
        remote: 'origin',
        branch: 'local-dev',
        remoteBranch: 'bad.lock',
        expectedHead: peerHead,
        confirmed: true,
      })
    ).toMatchObject({ state: 'blocked', reason: 'invalidName' });
  });
  it('supports fetch prune, noTags, and allRemotes across multiple bare remotes', async () => {
    const bare1 = path.join(root, 'remote1.git');
    const bare2 = path.join(root, 'remote2.git');
    git('init', '-q', '--bare', bare1);
    git('init', '-q', '--bare', bare2);
    git('remote', 'add', 'origin', bare1);
    git('remote', 'add', 'backup', bare2);
    git('branch', 'temp');
    git('push', '-q', 'origin', 'main', 'temp');
    git('push', '-q', 'backup', 'main');
    git('fetch', '-q', 'origin');
    expect(git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin/temp')).toBe('refs/remotes/origin/temp');

    const peer1 = path.join(root, 'peer1');
    git('clone', '-q', '-b', 'main', bare1, peer1);
    const peer1Git = (...args: string[]) => git('-C', peer1, ...args);
    peer1Git('config', 'user.name', 'Peer1');
    peer1Git('config', 'user.email', 'peer1@example.test');
    peer1Git('config', 'commit.gpgsign', 'false');
    peer1Git('push', '-q', 'origin', '--delete', 'temp');
    await writeFile(path.join(peer1, 'p1.txt'), 'peer1\n');
    peer1Git('add', 'p1.txt');
    peer1Git('commit', '-qm', 'peer1 commit');
    const peer1Head = peer1Git('rev-parse', 'HEAD');
    peer1Git('tag', 'remote-only-tag');
    peer1Git('push', '-q', 'origin', 'main', 'remote-only-tag');

    const fetched = await operate({ kind: 'fetch', remote: 'origin', prune: true, noTags: true });
    expect(fetched.state, fetched.output).toBe('complete');
    expect(git('for-each-ref', '--format=%(refname)', 'refs/remotes/origin/temp')).toBe('');
    expect(git('tag', '--list', 'remote-only-tag')).toBe('');
    expect(git('rev-parse', 'refs/remotes/origin/main')).toBe(peer1Head);

    await writeFile(path.join(peer1, 'p1.txt'), 'peer1 second\n');
    peer1Git('commit', '-qam', 'peer1 second');
    const peer1Head2 = peer1Git('rev-parse', 'HEAD');
    peer1Git('push', '-q', 'origin', 'main');

    const peer2 = path.join(root, 'peer2');
    git('clone', '-q', '-b', 'main', bare2, peer2);
    const peer2Git = (...args: string[]) => git('-C', peer2, ...args);
    peer2Git('config', 'user.name', 'Peer2');
    peer2Git('config', 'user.email', 'peer2@example.test');
    peer2Git('config', 'commit.gpgsign', 'false');
    await writeFile(path.join(peer2, 'p2.txt'), 'peer2\n');
    peer2Git('add', 'p2.txt');
    peer2Git('commit', '-qm', 'peer2 commit');
    const peer2Head = peer2Git('rev-parse', 'HEAD');
    peer2Git('push', '-q', 'origin', 'main');

    const fetchedAll = await operate({ kind: 'fetch', remote: 'origin', allRemotes: true });
    expect(fetchedAll.state, fetchedAll.output).toBe('complete');
    expect(git('rev-parse', 'refs/remotes/origin/main')).toBe(peer1Head2);
    expect(git('rev-parse', 'refs/remotes/backup/main')).toBe(peer2Head);
  });
  it('auto-stashes tracked local changes during pull and drops stash on clean reapply', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    git('remote', 'add', 'origin', bare);
    git('push', '-q', 'origin', 'main');
    const peer = path.join(root, 'peer');
    git('clone', '-q', '-b', 'main', bare, peer);
    const peerGit = (...args: string[]) => git('-C', peer, ...args);
    peerGit('config', 'user.name', 'Peer');
    peerGit('config', 'user.email', 'peer@example.test');
    peerGit('config', 'commit.gpgsign', 'false');
    await writeFile(path.join(peer, 'peer.txt'), 'from peer\n');
    peerGit('add', 'peer.txt');
    peerGit('commit', '-qm', 'peer commit');
    const peerHead = peerGit('rev-parse', 'HEAD');
    peerGit('push', '-q', 'origin', 'main');

    // The user's own older stash must survive: only the auto-stash is applied and dropped.
    await writeFile(path.join(root, 'file.txt'), 'user stash\n');
    git('stash', 'push', '-q', '-m', 'user stash');
    const userStash = git('rev-parse', 'refs/stash');
    await writeFile(path.join(root, 'file.txt'), 'local edit\n');

    const pulled = await operate({
      kind: 'pull',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      expectedHead: head,
      autoStash: true,
    });
    expect(pulled.state, pulled.output).toBe('complete');
    expect(git('rev-parse', 'HEAD')).toBe(peerHead);
    expect(await readFile(path.join(root, 'peer.txt'), 'utf8')).toBe('from peer\n');
    expect(await readFile(path.join(root, 'file.txt'), 'utf8')).toBe('local edit\n');
    expect(git('stash', 'list').split(/\r?\n/).filter(Boolean)).toHaveLength(1);
    expect(git('rev-parse', 'refs/stash')).toBe(userStash);
  });
  it('keeps the auto-stash with reason autoStashKept when reapplying conflicts with incoming edits', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    git('remote', 'add', 'origin', bare);
    git('push', '-q', 'origin', 'main');
    const peer = path.join(root, 'peer');
    git('clone', '-q', '-b', 'main', bare, peer);
    const peerGit = (...args: string[]) => git('-C', peer, ...args);
    peerGit('config', 'user.name', 'Peer');
    peerGit('config', 'user.email', 'peer@example.test');
    peerGit('config', 'commit.gpgsign', 'false');
    await writeFile(path.join(peer, 'file.txt'), 'remote line\n');
    peerGit('commit', '-qam', 'remote edit');
    peerGit('push', '-q', 'origin', 'main');

    await writeFile(path.join(root, 'file.txt'), 'local conflicting line\n');

    const pulled = await operate({
      kind: 'pull',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      expectedHead: head,
      autoStash: true,
    });
    expect(pulled).toMatchObject({ state: 'conflict', reason: 'autoStashKept' });
    expect(git('stash', 'list').split(/\r?\n/).filter(Boolean)).toHaveLength(1);
  });
  it('restores local changes and drops stash when autoStash ff-only pull fails on a diverged branch', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    git('remote', 'add', 'origin', bare);
    git('push', '-q', 'origin', 'main');
    const peer = path.join(root, 'peer');
    git('clone', '-q', '-b', 'main', bare, peer);
    const peerGit = (...args: string[]) => git('-C', peer, ...args);
    peerGit('config', 'user.name', 'Peer');
    peerGit('config', 'user.email', 'peer@example.test');
    peerGit('config', 'commit.gpgsign', 'false');
    await writeFile(path.join(peer, 'peer.txt'), 'peer\n');
    peerGit('add', 'peer.txt');
    peerGit('commit', '-qm', 'peer commit');
    peerGit('push', '-q', 'origin', 'main');

    await writeFile(path.join(root, 'local-commit.txt'), 'local commit\n');
    git('add', 'local-commit.txt');
    git('commit', '-qm', 'local diverge');
    head = git('rev-parse', 'HEAD');
    await writeFile(path.join(root, 'file.txt'), 'unsaved local work\n');

    const pulled = await operate({
      kind: 'pull',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      expectedHead: head,
      strategy: 'ff-only',
      autoStash: true,
    });
    expect(pulled.state).not.toBe('complete');
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(await readFile(path.join(root, 'file.txt'), 'utf8')).toBe('unsaved local work\n');
    expect(git('stash', 'list')).toBe('');
  });
  it('supports forceWithLease push, maps staleLease and pushRejected, and pushes tags with pushTags', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    git('remote', 'add', 'origin', bare);
    git('push', '-q', 'origin', 'main');
    const initialRemoteHead = head;

    await writeFile(path.join(root, 'file.txt'), 'amended\n');
    git('commit', '-qam', 'amended commit', '--amend');
    const amendedHead = git('rev-parse', 'HEAD');

    const leased = await operate({
      kind: 'push',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      forceWithLease: initialRemoteHead,
      expectedHead: amendedHead,
      confirmed: true,
    });
    expect(leased.state, leased.output).toBe('complete');
    expect(git('ls-remote', '--heads', bare, 'main')).toContain(`${amendedHead}\trefs/heads/main`);

    const peer = path.join(root, 'peer');
    git('clone', '-q', '-b', 'main', bare, peer);
    const peerGit = (...args: string[]) => git('-C', peer, ...args);
    peerGit('config', 'user.name', 'Peer');
    peerGit('config', 'user.email', 'peer@example.test');
    peerGit('config', 'commit.gpgsign', 'false');
    await writeFile(path.join(peer, 'peer.txt'), 'peer ahead\n');
    peerGit('add', 'peer.txt');
    peerGit('commit', '-qm', 'peer ahead');
    const peerHead = peerGit('rev-parse', 'HEAD');
    peerGit('push', '-q', 'origin', 'main');

    await writeFile(path.join(root, 'file.txt'), 'amended again\n');
    git('commit', '-qam', 'amended again', '--amend');
    const localHead2 = git('rev-parse', 'HEAD');

    const rejected = await operate({
      kind: 'push',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      expectedHead: localHead2,
      confirmed: true,
    });
    expect(rejected).toMatchObject({ state: 'error', reason: 'pushRejected' });
    expect(git('ls-remote', '--heads', bare, 'main')).toContain(`${peerHead}\trefs/heads/main`);

    const stale = await operate({
      kind: 'push',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      forceWithLease: amendedHead,
      expectedHead: localHead2,
      confirmed: true,
    });
    expect(stale).toMatchObject({ state: 'error', reason: 'staleLease' });
    expect(git('ls-remote', '--heads', bare, 'main')).toContain(`${peerHead}\trefs/heads/main`);

    git('tag', 'v1.0.0');
    const withTags = await operate({
      kind: 'push',
      remote: 'origin',
      branch: 'main',
      remoteBranch: 'main',
      forceWithLease: peerHead,
      pushTags: true,
      expectedHead: localHead2,
      confirmed: true,
    });
    expect(withTags.state, withTags.output).toBe('complete');
    expect(git('ls-remote', '--tags', bare)).toContain('refs/tags/v1.0.0');
  });
  it('creates an annotated tag, pushes it with expectedRef guard, and rejects invalid inputs', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);

    expect(await operate({ kind: 'fetch', remote: 'origin', allRemotes: true })).toMatchObject({
      state: 'blocked',
      reason: 'invalidInput',
    });

    git('remote', 'add', 'origin', bare);
    const created = await operate({ kind: 'tag.create', name: 'v2.0.0', target: head, message: 'Release 2.0.0' });
    expect(created.state, created.output).toBe('complete');
    expect(git('cat-file', '-t', 'v2.0.0')).toBe('tag');
    const tagHash = git('rev-parse', 'refs/tags/v2.0.0');

    expect(
      await operate({ kind: 'tag.push', name: 'v2.0.0', remote: 'origin', expectedRef: '0'.repeat(40) })
    ).toMatchObject({ state: 'blocked', reason: 'refChanged' });
    expect(git('ls-remote', '--tags', bare)).toBe('');

    const pushed = await operate({ kind: 'tag.push', name: 'v2.0.0', remote: 'origin', expectedRef: tagHash });
    expect(pushed.state, pushed.output).toBe('complete');
    expect(git('ls-remote', '--tags', bare)).toContain(`${tagHash}\trefs/tags/v2.0.0`);

    expect(
      await operate({
        kind: 'push',
        remote: 'origin',
        branch: 'main',
        remoteBranch: 'main',
        forceWithLease: 'abc',
        expectedHead: head,
        confirmed: true,
      })
    ).toMatchObject({ state: 'blocked', reason: 'invalidInput' });
    expect(
      await operate({
        kind: 'fetch',
        remote: 'origin',
        unexpectedField: true,
      } as unknown as GitOperationRequest)
    ).toMatchObject({ state: 'blocked', reason: 'invalidInput' });
  });
  it('creates a tracking local branch from a remote ref and aborts when upstream is missing', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    git('remote', 'add', 'origin', bare);
    git('push', '-q', 'origin', 'refs/heads/main:refs/heads/feature/x');
    git('fetch', '-q', 'origin');

    const created = await operate({
      kind: 'branch.create',
      name: 'local-x',
      startPoint: 'refs/remotes/origin/feature/x',
      upstream: 'refs/remotes/origin/feature/x',
      expectedHead: head,
    });
    expect(created.state, created.output).toBe('complete');
    expect(git('config', '--get', 'branch.local-x.remote')).toBe('origin');
    expect(git('config', '--get', 'branch.local-x.merge')).toBe('refs/heads/feature/x');

    const missing = await operate({
      kind: 'branch.create',
      name: 'missing-track',
      startPoint: head,
      upstream: 'refs/remotes/origin/missing',
      expectedHead: head,
    });
    expect(missing.state).not.toBe('complete');
    expect(git('branch', '--list', 'missing-track')).toBe('');
  });
  it('sets and removes a branch upstream with expectedRef and remote-ref guards', async () => {
    const bare = path.join(root, 'remote.git');
    git('init', '-q', '--bare', bare);
    git('remote', 'add', 'origin', bare);
    git('push', '-q', 'origin', 'refs/heads/main:refs/heads/feature/x');
    git('fetch', '-q', 'origin');
    git('branch', 'topic');

    expect(
      await operate({
        kind: 'branch.setUpstream',
        name: 'topic',
        upstream: 'refs/heads/main',
        expectedRef: head,
      })
    ).toMatchObject({ state: 'blocked', reason: 'invalidInput' });
    expect(
      await operate({
        kind: 'branch.setUpstream',
        name: 'topic',
        upstream: 'refs/remotes/origin/feature/x',
        expectedRef: '0'.repeat(40),
      })
    ).toMatchObject({ state: 'blocked', reason: 'refChanged' });

    const setRes = await operate({
      kind: 'branch.setUpstream',
      name: 'topic',
      upstream: 'refs/remotes/origin/feature/x',
      expectedRef: head,
    });
    expect(setRes.state, setRes.output).toBe('complete');
    expect(git('config', '--get', 'branch.topic.remote')).toBe('origin');
    expect(git('config', '--get', 'branch.topic.merge')).toBe('refs/heads/feature/x');

    const unsetRes = await operate({
      kind: 'branch.setUpstream',
      name: 'topic',
      upstream: null,
      expectedRef: head,
    });
    expect(unsetRes.state, unsetRes.output).toBe('complete');
    expect(git('config', '--list')).not.toContain('branch.topic.merge=');
    expect(git('for-each-ref', '--format=%(upstream)', 'refs/heads/topic')).toBe('');
  });
  it('switches branches with autoStash when local edits would otherwise block checkout', async () => {
    const baseLines = Array.from({ length: 12 }, (_, idx) => `line ${idx + 1}`);
    await writeFile(path.join(root, 'notes.txt'), `${baseLines.join('\n')}\n`);
    git('add', 'notes.txt');
    git('commit', '-qm', 'add notes');
    head = git('rev-parse', 'HEAD');

    git('checkout', '-qb', 'other');
    const otherLines = [...baseLines];
    otherLines[0] = 'line 1 on other';
    await writeFile(path.join(root, 'notes.txt'), `${otherLines.join('\n')}\n`);
    git('commit', '-qam', 'edit line 1 on other');

    git('checkout', '-q', 'main');
    const localLines = [...baseLines];
    localLines[9] = 'line 10 edited locally';
    await writeFile(path.join(root, 'notes.txt'), `${localLines.join('\n')}\n`);

    const blocked = await operate({ kind: 'branch.switch', name: 'other', expectedHead: head });
    expect(blocked).toMatchObject({ state: 'blocked', reason: 'localChanges' });
    expect(git('branch', '--show-current')).toBe('main');

    const switched = await operate({ kind: 'branch.switch', name: 'other', autoStash: true, expectedHead: head });
    expect(switched.state, switched.output).toBe('complete');
    expect(git('branch', '--show-current')).toBe('other');
    const content = await readFile(path.join(root, 'notes.txt'), 'utf8');
    expect(content).toContain('line 1 on other');
    expect(content).toContain('line 10 edited locally');
    expect(git('stash', 'list')).toBe('');
  });
  it('allows untracked files for merge while blocking dirty tracked files and untracked rebase', async () => {
    git('checkout', '-qb', 'feature');
    await writeFile(path.join(root, 'feature.txt'), 'feature\n');
    git('add', 'feature.txt');
    git('commit', '-qm', 'feature commit');
    const featureHead = git('rev-parse', 'HEAD');

    git('checkout', '-qb', 'feature2');
    await writeFile(path.join(root, 'feature2.txt'), 'feature2\n');
    git('add', 'feature2.txt');
    git('commit', '-qm', 'feature2 commit');
    const feature2Head = git('rev-parse', 'HEAD');

    git('checkout', '-q', 'main');
    await writeFile(path.join(root, 'main-only.txt'), 'main\n');
    git('add', 'main-only.txt');
    git('commit', '-qm', 'main commit');
    const mainHead = git('rev-parse', 'HEAD');

    await writeFile(path.join(root, 'untracked.txt'), 'keep me\n');

    expect(
      await operate({
        kind: 'rebase',
        target: featureHead,
        expectedHead: mainHead,
        expectedBranch: 'main',
        confirmed: true,
      })
    ).toMatchObject({ state: 'blocked', reason: 'dirtyWorktree' });

    const merged = await operate({
      kind: 'merge',
      target: featureHead,
      expectedHead: mainHead,
      expectedBranch: 'main',
      confirmed: true,
    });
    expect(merged.state, merged.output).toBe('complete');
    expect(await readFile(path.join(root, 'feature.txt'), 'utf8')).toBe('feature\n');
    expect(await readFile(path.join(root, 'untracked.txt'), 'utf8')).toBe('keep me\n');

    const afterMergeHead = git('rev-parse', 'HEAD');
    await writeFile(path.join(root, 'file.txt'), 'modified tracked\n');
    expect(
      await operate({
        kind: 'merge',
        target: feature2Head,
        expectedHead: afterMergeHead,
        expectedBranch: 'main',
        confirmed: true,
      })
    ).toMatchObject({ state: 'blocked', reason: 'dirtyWorktree' });
  });
  it('serializes checked preparation against operations in a linked worktree sharing refs', async () => {
    const linked = path.join(root, 'linked');
    git('worktree', 'add', '-q', '-b', 'linked', linked);
    await writeFile(path.join(root, 'file.txt'), 'changed\n');
    let announce!: () => void;
    const started = new Promise<void>((resolve) => {
      announce = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const workflow = createCommitWorkflowService(createGitCommandService(), { run: repositoryCoordinator.run });
    const preparing = workflow.prepare({
      repoPath: root,
      branch: 'main',
      selectedPaths: ['file.txt'],
      scannerConfigs: [{ tool: 'clang-tidy', executablePath: 'unused', scope: 'selected', arguments: [] }],
      checks: { scanners: ['clang-tidy'], autoRepair: false, compile: false },
      scan: async () => {
        announce();
        await gate;
        return { tool: 'clang-tidy', diagnostics: [], exitCode: 0, stdout: '', stderr: '' };
      },
    });
    await started;
    const service = createGitOperationService({ resolveRoot: async () => linked });
    const creating = service.operate(scope, {
      kind: 'branch.create',
      name: 'after-check',
      startPoint: head,
      expectedHead: head,
    });
    expect(git('branch', '--list', 'after-check')).toBe('');
    release();
    expect((await preparing).state).toBe('confirmation');
    expect((await creating).state).toBe('complete');
  });
});
