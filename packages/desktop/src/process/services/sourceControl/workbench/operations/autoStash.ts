import type { GitOperationOutcome } from '@/common/types/sourceControl/operationTypes';
import type { GitExecutor } from '../executor';

/**
 * Stash tracked local changes before running `body`, then reapply and drop the stash afterwards.
 * When `body` or stash reapplication hits conflicts (or reapplication fails), the stash is kept
 * and `reason: 'autoStashKept'` is returned with the stash identifier in `output`.
 */
export async function withAutoStash(
  root: string,
  git: GitExecutor,
  run: (args: string[]) => Promise<GitOperationOutcome>,
  body: () => Promise<GitOperationOutcome>,
  label: string
): Promise<GitOperationOutcome> {
  const dirty = (await git(root, ['status', '--porcelain=v1', '--untracked-files=no'])).stdout.trim().length > 0;
  if (!dirty) return body();

  const topOfStash = async (): Promise<string> => {
    const top = await git(root, ['rev-parse', '--verify', '--quiet', 'refs/stash'], true);
    return top.code === 0 ? top.stdout.trim() : '';
  };
  const before = await topOfStash();
  const saved = await run(['stash', 'push', '-m', label]);
  if (saved.state !== 'complete') return saved;

  // `stash push` can succeed without saving anything; never treat an older stash as ours.
  const stashHash = await topOfStash();
  if (!stashHash || stashHash === before) return body();
  const id = stashHash.slice(0, 10);
  const keptNotice = `Local changes were saved as stash ${id}; restore them from the stash list after resolving.`;

  const restore = async (): Promise<GitOperationOutcome> => {
    let applied = await run(['stash', 'apply', '--index', stashHash]);
    // When the staged part cannot be restored Git stops before touching files and suggests a plain apply.
    if (applied.state === 'error' || /Try without --index/i.test(applied.output)) {
      applied = await run(['stash', 'apply', stashHash]);
    }
    if (applied.state === 'complete') {
      const top = await git(root, ['rev-parse', '--verify', 'stash@{0}'], true);
      if (top.code === 0 && top.stdout.trim() === stashHash) {
        await run(['stash', 'drop', 'stash@{0}']);
      }
    }
    return applied;
  };

  let outcome: GitOperationOutcome;
  try {
    outcome = await body();
  } catch (error) {
    try {
      await restore();
    } catch {
      // Best-effort restore on unexpected/cancelled errors; rethrow the original failure.
    }
    throw error;
  }

  if (outcome.state === 'conflict') {
    return {
      ...outcome,
      reason: 'autoStashKept',
      output: [outcome.output, keptNotice].filter(Boolean).join('\n'),
    };
  }

  const applied = await restore();
  if (applied.state === 'complete') {
    return {
      ...outcome,
      output: [outcome.output, applied.output].filter(Boolean).join('\n'),
    };
  }

  return {
    state: applied.state === 'conflict' ? 'conflict' : 'error',
    reason: 'autoStashKept',
    ...(applied.files ? { files: applied.files } : {}),
    output: [outcome.output, applied.output, keptNotice].filter(Boolean).join('\n'),
  };
}
