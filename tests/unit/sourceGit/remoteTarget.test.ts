/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { GitRemote } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import {
  defaultRemoteName,
  defaultTarget,
  remoteBranchesOf,
  splitUpstream,
} from '@/renderer/pages/sourceGit/shared/remoteTarget';

const makeRemote = (name: string): GitRemote => ({
  name,
  fetchUrl: `https://example.test/${name}.git`,
  pushUrl: `https://example.test/${name}.git`,
});

const makeRef = (type: GitWorkbenchRef['type'], name: string): GitWorkbenchRef => ({
  fullName: type === 'local' ? `refs/heads/${name}` : type === 'remote' ? `refs/remotes/${name}` : `refs/tags/${name}`,
  name,
  type,
  hash: 'a'.repeat(40),
  current: false,
  ahead: 0,
  behind: 0,
});

describe('defaultRemoteName', () => {
  it('prefers origin over other remotes', () => {
    expect(defaultRemoteName([makeRemote('upstream'), makeRemote('origin')])).toBe('origin');
  });

  it('falls back to the first remote when origin is absent and returns empty string when none exist', () => {
    expect(defaultRemoteName([makeRemote('upstream'), makeRemote('fork')])).toBe('upstream');
    expect(defaultRemoteName([])).toBe('');
  });
});

describe('splitUpstream', () => {
  const remotes = [makeRemote('origin'), makeRemote('team'), makeRemote('team/a')];

  it('picks the longest matching remote name when remote names share prefixes', () => {
    expect(splitUpstream('team/a/feat/x', remotes)).toEqual({ remote: 'team/a', branch: 'feat/x' });
    expect(splitUpstream('origin/feature/meter-v2', remotes)).toEqual({
      remote: 'origin',
      branch: 'feature/meter-v2',
    });
  });

  it('returns null for an unknown remote', () => {
    expect(splitUpstream('other/main', remotes)).toBeNull();
  });

  it('returns null when upstream is empty, missing, or has no branch part', () => {
    expect(splitUpstream(null, remotes)).toBeNull();
    expect(splitUpstream(undefined, remotes)).toBeNull();
    expect(splitUpstream('', remotes)).toBeNull();
    expect(splitUpstream('team/a/', remotes)).toBeNull();
  });
});

describe('remoteBranchesOf', () => {
  const refs: GitWorkbenchRef[] = [
    makeRef('local', 'origin/fake-local'),
    makeRef('tag', 'origin/v1'),
    makeRef('remote', 'origin/release/v2'),
    makeRef('remote', 'origin/alpha'),
    makeRef('remote', 'origin/alpha'),
    makeRef('remote', 'upstream/main'),
    makeRef('remote', 'origin/'),
  ];

  it('filters to remote refs on the given remote, strips the prefix, deduplicates, and sorts', () => {
    expect(remoteBranchesOf(refs, 'origin')).toEqual(['alpha', 'release/v2']);
  });

  it('returns an empty list when the remote is empty or has no matching refs', () => {
    expect(remoteBranchesOf(refs, 'fork')).toEqual([]);
    expect(remoteBranchesOf(refs, '')).toEqual([]);
  });
});

describe('defaultTarget', () => {
  const remotes = [makeRemote('upstream'), makeRemote('origin')];

  it('uses the tracked upstream with hasUpstream=true when present', () => {
    expect(defaultTarget({ branch: 'dev', upstream: 'upstream/feature/meter-v2' }, remotes)).toEqual({
      remote: 'upstream',
      remoteBranch: 'feature/meter-v2',
      hasUpstream: true,
    });
  });

  it('falls back to the default remote and local branch with hasUpstream=false when untracked', () => {
    expect(defaultTarget({ branch: 'dev', upstream: null }, remotes)).toEqual({
      remote: 'origin',
      remoteBranch: 'dev',
      hasUpstream: false,
    });
    expect(defaultTarget({ branch: 'dev', upstream: 'removed/dev' }, remotes)).toEqual({
      remote: 'origin',
      remoteBranch: 'dev',
      hasUpstream: false,
    });
  });

  it('returns null when detached, missing working tree, or without remotes', () => {
    expect(defaultTarget(null, remotes)).toBeNull();
    expect(defaultTarget({ branch: null, upstream: 'origin/main' }, remotes)).toBeNull();
    expect(defaultTarget({ branch: 'dev', upstream: null }, [])).toBeNull();
  });
});
