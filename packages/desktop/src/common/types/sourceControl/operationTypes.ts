import type { GitStashFile } from './workingTreeTypes';

export type GitPullStrategy = 'ff-only' | 'rebase' | 'merge';
export type GitResetMode = 'soft' | 'mixed' | 'hard';

export type GitOperationRequest =
  | { kind: 'inspect' }
  | {
      kind: 'history.reword';
      commit: string;
      message: string;
      expectedHead: string;
      expectedBranch: string;
      confirmed: true;
    }
  | {
      kind: 'history.squash';
      commits: string[];
      message?: string;
      expectedHead: string;
      expectedBranch: string;
      confirmed: true;
    }
  | {
      kind: 'history.fixup' | 'history.drop';
      commits: string[];
      expectedHead: string;
      expectedBranch: string;
      confirmed: true;
    }
  | {
      kind: 'merge' | 'cherry-pick' | 'revert' | 'rebase';
      target: string;
      expectedHead: string;
      expectedBranch: string;
      confirmed: true;
    }
  | { kind: 'history.recover'; confirmed: true }
  | {
      kind: 'history.continue' | 'history.abort';
      operation: 'merge' | 'cherry-pick' | 'revert' | 'rebase';
      expectedHead: string;
      expectedBranch: string | null;
      confirmed: true;
    }
  | {
      kind: 'reset';
      target: string;
      mode: GitResetMode;
      expectedHead: string;
      expectedBranch: string | null;
      confirmed: true;
    }
  | {
      kind: 'branch.create';
      name: string;
      startPoint: string;
      /** Full remote-tracking ref (`refs/remotes/<remote>/<branch>`) for the new branch to track. */
      upstream?: string;
      expectedHead: string;
    }
  | {
      kind: 'branch.switch';
      name: string;
      /** Stash tracked local changes before switching and reapply them afterwards. */
      autoStash?: boolean;
      expectedHead: string;
    }
  | { kind: 'branch.rename'; name: string; newName: string; expectedRef: string; expectedHead: string; confirmed: true }
  | {
      kind: 'branch.setUpstream';
      name: string;
      /** Full remote-tracking ref (`refs/remotes/<remote>/<branch>`), or `null` to remove the upstream. */
      upstream: string | null;
      expectedRef: string;
    }
  | {
      kind: 'branch.delete';
      name: string;
      expectedRef: string;
      expectedHead: string;
      force?: boolean;
      confirmed: true;
    }
  | {
      kind: 'tag.create';
      name: string;
      target: string;
      /** Non-empty message creates an annotated tag (`git tag -a -m`). */
      message?: string;
    }
  | {
      kind: 'tag.push';
      name: string;
      remote: string;
      /** Raw tag object hash (`objectHash ?? hash`) to guard against concurrent replacement. */
      expectedRef: string;
    }
  | { kind: 'tag.delete'; name: string; expectedRef: string; confirmed: true }
  | {
      kind: 'fetch';
      remote: string;
      /** Fetch all configured remotes (`--all`). */
      allRemotes?: boolean;
      /** Do not fetch tags (`--no-tags`). */
      noTags?: boolean;
      /** Prune remote-tracking branches removed on the remote (`--prune`). */
      prune?: boolean;
    }
  | {
      kind: 'pull';
      remote: string;
      /** Local branch name (must match current HEAD). */
      branch: string;
      /** Remote branch name without the remote prefix (e.g. `feature/meter-v2`). */
      remoteBranch: string;
      expectedHead: string;
      strategy?: GitPullStrategy;
      /** Stash tracked local changes before merging and reapply them afterwards. */
      autoStash?: boolean;
    }
  | {
      kind: 'push';
      remote: string;
      /** Local branch name to push from. */
      branch: string;
      /** Remote branch name without the remote prefix (e.g. `feature/meter-v2`). */
      remoteBranch: string;
      /** Set the pushed remote branch as the local branch's upstream (`--set-upstream`). */
      setUpstream?: boolean;
      /** Also push all local tags (`--tags`). */
      pushTags?: boolean;
      /** Skip the pre-push hook (`--no-verify`). */
      noVerify?: boolean;
      /** Force push only if the remote branch is still at this commit hash (`--force-with-lease`). */
      forceWithLease?: string;
      expectedHead: string;
      confirmed: true;
    }
  | { kind: 'remote.list' }
  | { kind: 'remote.add'; name: string; url: string }
  | { kind: 'remote.setUrl'; name: string; url: string; expectedUrl: string; confirmed: true }
  | { kind: 'remote.remove'; name: string; expectedUrl: string; confirmed: true }
  | { kind: 'worktree.list' }
  | { kind: 'stash.list' }
  | { kind: 'stash.save'; message: string; includeUntracked: boolean; expectedHead: string }
  | { kind: 'stash.apply'; ref: string; expectedRef: string; expectedHead: string }
  | { kind: 'stash.pop'; ref: string; expectedRef: string; expectedHead: string; confirmed: true }
  | { kind: 'stash.drop'; ref: string; expectedRef: string; confirmed: true }
  | { kind: 'stash.show'; ref: string; expectedRef: string }
  | { kind: 'stash.files'; ref: string; expectedRef: string }
  | { kind: 'stash.fileDiff'; ref: string; expectedRef: string; file: string };

export type GitRemote = { name: string; fetchUrl: string; pushUrl: string };
export type GitStash = { ref: string; hash: string; subject: string; date: number };
export type GitWorktree = {
  path: string;
  head?: string;
  branch?: string;
  bare: boolean;
  detached: boolean;
  locked: boolean;
  prunable: boolean;
  main: boolean;
};
/** The repository around a folder chosen for a new team, before a team worktree is made from it. */
export type TeamWorktreeSource = {
  root: string;
  /** Null on a detached HEAD, which leaves no branch to merge back into. */
  branch: string | null;
  /** Null in a repository without commits. */
  head: string | null;
  /** Uncommitted or untracked changes, which a new worktree does not carry over. */
  dirty: boolean;
};

export type TeamWorktreeCreated = {
  /** The team's workspace: the worktree, or the same subfolder inside it. */
  workspace: string;
  worktree: string;
  branch: string;
  base: string;
};

export type TeamWorktreeCreateResult =
  | { state: 'complete'; worktree: TeamWorktreeCreated }
  | { state: 'blocked' | 'error'; reason?: string; output: string };

/** A team worktree as Woody made it: its own branch, and the branch it merges back into. */
export type TeamWorktreeInfo = {
  worktree: string;
  branch: string;
  base: string;
  baseExists: boolean;
  /** Commits on the team branch that the base branch does not have. */
  ahead: number;
  /** Commits on the base branch that the team branch does not have. */
  behind: number;
  dirty: boolean;
  operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect' | null;
};

export type GitOperationProgress = {
  phase: 'counting' | 'compressing' | 'receiving' | 'resolving' | 'writing';
  percent: number;
};

export type GitOperationOutcome = {
  state: 'complete' | 'blocked' | 'conflict' | 'error' | 'cancelled';
  output: string;
  reason?: string;
  files?: string[];
  data?: {
    remotes?: GitRemote[];
    stashes?: GitStash[];
    stashFiles?: GitStashFile[];
    worktrees?: GitWorktree[];
    patch?: string;
    binary?: boolean;
    truncated?: boolean;
    head?: string | null;
    branch?: string | null;
    operation?: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'bisect' | null;
  };
};
