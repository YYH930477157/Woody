import { z } from 'zod';
import { hashSchema, relativePathSchema, revisionSchema } from '../validation';

export const operationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

const name = revisionSchema.refine((value) => !/[~^:?*[\\\s]|\.\.|@\{|\/$|^\//.test(value), 'Invalid ref name');
const remoteTrackingRef = name.refine((value) => value.startsWith('refs/remotes/'));
const remote = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/);
const stash = z.string().regex(/^stash@\{(?:0|[1-9][0-9]{0,5})\}$/);
/** Azure DevOps addresses repositories as `https://org@dev.azure.com/org/...`: there the user name is not a secret. */
const namesFirstPathSegment = (url: URL): boolean =>
  url.username.toLowerCase() === url.pathname.split('/')[1]?.toLowerCase();

/** Only native transports and filesystem URLs; never remote helpers or URL credentials. */
export const remoteUrlSchema = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => {
    if (/^[\s-]|::/.test(value) || [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))
      return false;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        return (
          ['https:', 'http:', 'ssh:', 'git:', 'file:'].includes(url.protocol) &&
          !url.password &&
          (!url.username || url.protocol === 'ssh:' || namesFirstPathSegment(url)) &&
          !url.search &&
          !url.hash
        );
      } catch {
        return false;
      }
    }
    return (
      !/^[a-z][a-z0-9+.-]*:/i.test(value) ||
      /^[A-Za-z]:[\\/]/.test(value) ||
      /^[^@\s]+@[^:\s]+:.+/.test(value) ||
      // An SSH config alias, `github-work:org/repo.git`. One letter would be a Windows drive.
      (/^[a-z0-9][a-z0-9._-]+:[^/\\]/i.test(value) && !/^(?:https?|ssh|git|file|ext|fd):/i.test(value))
    );
  }, 'Unsupported or credential-bearing remote URL');
/** Only compared with what Git reports, so it may be the redacted form shown for a URL holding credentials. */
const expectedUrl = z.string().min(1).max(8192);
const expectedHead = { expectedHead: hashSchema };
const expectedRef = { expectedRef: hashSchema };
const confirmed = { confirmed: z.literal(true) };
const message = z
  .string()
  .min(1)
  .max(1024 * 1024)
  .refine((value) => !value.includes('\0') && value.trim().length > 0);
const commits = z
  .array(hashSchema)
  .min(1)
  .max(200)
  .refine((values) => new Set(values).size === values.length);
export const operationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inspect') }).strict(),
  z
    .object({
      kind: z.literal('history.reword'),
      commit: hashSchema,
      message,
      expectedBranch: name,
      ...expectedHead,
      ...confirmed,
    })
    .strict(),
  z
    .object({
      kind: z.literal('history.squash'),
      commits: commits.refine((values) => values.length >= 2),
      message: message.optional(),
      expectedBranch: name,
      ...expectedHead,
      ...confirmed,
    })
    .strict(),
  z
    .object({
      kind: z.literal('history.fixup'),
      commits: commits.refine((values) => values.length >= 2),
      expectedBranch: name,
      ...expectedHead,
      ...confirmed,
    })
    .strict(),
  z.object({ kind: z.literal('history.drop'), commits, expectedBranch: name, ...expectedHead, ...confirmed }).strict(),
  z.object({ kind: z.literal('history.recover'), ...confirmed }).strict(),
  z
    .object({ kind: z.literal('merge'), target: hashSchema, expectedBranch: name, ...expectedHead, ...confirmed })
    .strict(),
  z
    .object({ kind: z.literal('cherry-pick'), target: hashSchema, expectedBranch: name, ...expectedHead, ...confirmed })
    .strict(),
  z
    .object({ kind: z.literal('revert'), target: hashSchema, expectedBranch: name, ...expectedHead, ...confirmed })
    .strict(),
  z
    .object({ kind: z.literal('rebase'), target: hashSchema, expectedBranch: name, ...expectedHead, ...confirmed })
    .strict(),
  z
    .object({
      kind: z.literal('history.continue'),
      operation: z.enum(['merge', 'cherry-pick', 'revert', 'rebase']),
      expectedBranch: name.nullable(),
      ...expectedHead,
      ...confirmed,
    })
    .strict(),
  z
    .object({
      kind: z.literal('history.abort'),
      operation: z.enum(['merge', 'cherry-pick', 'revert', 'rebase']),
      expectedBranch: name.nullable(),
      ...expectedHead,
      ...confirmed,
    })
    .strict(),
  z
    .object({
      kind: z.literal('reset'),
      target: hashSchema,
      mode: z.enum(['soft', 'mixed', 'hard']),
      expectedBranch: name.nullable(),
      ...expectedHead,
      ...confirmed,
    })
    .strict(),
  z
    .object({
      kind: z.literal('branch.create'),
      name,
      startPoint: revisionSchema,
      upstream: remoteTrackingRef.optional(),
      ...expectedHead,
    })
    .strict(),
  z.object({ kind: z.literal('branch.switch'), name, autoStash: z.boolean().optional(), ...expectedHead }).strict(),
  z
    .object({ kind: z.literal('branch.rename'), name, newName: name, ...expectedHead, ...expectedRef, ...confirmed })
    .strict(),
  z
    .object({
      kind: z.literal('branch.setUpstream'),
      name,
      upstream: remoteTrackingRef.nullable(),
      ...expectedRef,
    })
    .strict(),
  z
    .object({
      kind: z.literal('branch.delete'),
      name,
      force: z.boolean().optional(),
      ...expectedHead,
      ...expectedRef,
      ...confirmed,
    })
    .strict(),
  z.object({ kind: z.literal('tag.create'), name, target: revisionSchema, message: message.optional() }).strict(),
  z.object({ kind: z.literal('tag.push'), name, remote, ...expectedRef }).strict(),
  z.object({ kind: z.literal('tag.delete'), name, ...expectedRef, ...confirmed }).strict(),
  z
    .object({
      kind: z.literal('fetch'),
      remote,
      allRemotes: z.boolean().optional(),
      noTags: z.boolean().optional(),
      prune: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('pull'),
      remote,
      branch: name,
      remoteBranch: name,
      strategy: z.enum(['ff-only', 'rebase', 'merge']).optional(),
      autoStash: z.boolean().optional(),
      ...expectedHead,
    })
    .strict(),
  z
    .object({
      kind: z.literal('push'),
      remote,
      branch: name,
      remoteBranch: name,
      setUpstream: z.boolean().optional(),
      pushTags: z.boolean().optional(),
      noVerify: z.boolean().optional(),
      forceWithLease: hashSchema.optional(),
      ...expectedHead,
      ...confirmed,
    })
    .strict(),
  z.object({ kind: z.literal('remote.list') }).strict(),
  z.object({ kind: z.literal('remote.add'), name: remote, url: remoteUrlSchema }).strict(),
  z
    .object({
      kind: z.literal('remote.setUrl'),
      name: remote,
      url: remoteUrlSchema,
      expectedUrl,
      ...confirmed,
    })
    .strict(),
  z.object({ kind: z.literal('remote.remove'), name: remote, expectedUrl, ...confirmed }).strict(),
  z.object({ kind: z.literal('worktree.list') }).strict(),
  z.object({ kind: z.literal('stash.list') }).strict(),
  z
    .object({
      kind: z.literal('stash.save'),
      message: z
        .string()
        .max(4096)
        .refine((s) => !s.includes('\0')),
      includeUntracked: z.boolean(),
      ...expectedHead,
    })
    .strict(),
  z.object({ kind: z.literal('stash.apply'), ref: stash, ...expectedRef, ...expectedHead }).strict(),
  z.object({ kind: z.literal('stash.pop'), ref: stash, ...expectedRef, ...expectedHead, ...confirmed }).strict(),
  z.object({ kind: z.literal('stash.drop'), ref: stash, ...expectedRef, ...confirmed }).strict(),
  z.object({ kind: z.literal('stash.show'), ref: stash, ...expectedRef }).strict(),
  z.object({ kind: z.literal('stash.files'), ref: stash, ...expectedRef }).strict(),
  z
    .object({
      kind: z.literal('stash.fileDiff'),
      ref: stash,
      file: relativePathSchema.refine((value) => value.length > 0),
      ...expectedRef,
    })
    .strict(),
]);
