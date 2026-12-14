/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { GitRemote } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';

export type RemoteBranchTarget = {
  remote: string;
  remoteBranch: string;
  hasUpstream: boolean;
};

/**
 * Return `'origin'` if present in `remotes`, otherwise the first remote's name, or `''` when none exist.
 */
export function defaultRemoteName(remotes: GitRemote[]): string {
  return remotes.find((r) => r.name === 'origin')?.name ?? remotes[0]?.name ?? '';
}

/**
 * Split a tracked upstream ref (e.g. `origin/feature/meter-v2`) into its remote and remote branch names.
 * Matches the longest configured remote name `r` with `upstream.startsWith(`${r}/`)` so remote names
 * containing `/` resolve unambiguously. Returns `null` when upstream is empty, no remote matches, or
 * the branch portion is empty.
 */
export function splitUpstream(
  upstream: string | null | undefined,
  remotes: GitRemote[]
): { remote: string; branch: string } | null {
  if (!upstream) return null;
  let matchedRemote = '';
  for (const remote of remotes) {
    if (!remote.name) continue;
    if (upstream.startsWith(`${remote.name}/`) && remote.name.length > matchedRemote.length) {
      matchedRemote = remote.name;
    }
  }
  if (!matchedRemote) return null;
  const branch = upstream.slice(matchedRemote.length + 1);
  if (!branch) return null;
  return { remote: matchedRemote, branch };
}

/**
 * Return sorted, unique branch names on `remote` from `type === 'remote'` refs, with `${remote}/` stripped.
 */
export function remoteBranchesOf(refs: GitWorkbenchRef[], remote: string): string[] {
  if (!remote) return [];
  const prefix = `${remote}/`;
  const names = new Set<string>();
  for (const ref of refs) {
    if (ref.type !== 'remote' || !ref.name.startsWith(prefix)) continue;
    const branch = ref.name.slice(prefix.length);
    if (branch) names.add(branch);
  }
  return [...names].toSorted((a, b) => a.localeCompare(b));
}

/**
 * Resolve the default remote and remote branch target for pull/push operations.
 * Uses the tracked upstream when configured (`hasUpstream: true`); otherwise falls back to
 * `defaultRemoteName(remotes)` and the local branch name (`hasUpstream: false`).
 * Returns `null` when there is no local branch or no remote.
 */
export function defaultTarget(
  workingTree: { branch: string | null; upstream: string | null } | null | undefined,
  remotes: GitRemote[]
): RemoteBranchTarget | null {
  if (!workingTree?.branch) return null;
  const upstream = splitUpstream(workingTree.upstream, remotes);
  if (upstream) {
    return { remote: upstream.remote, remoteBranch: upstream.branch, hasUpstream: true };
  }
  const remote = defaultRemoteName(remotes);
  if (!remote) return null;
  return { remote, remoteBranch: workingTree.branch, hasUpstream: false };
}
