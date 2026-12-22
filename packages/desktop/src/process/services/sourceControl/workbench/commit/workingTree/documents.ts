/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  GitBranchCompareFile,
  GitBranchCompareResult,
  GitFileDocument,
  GitFileDocumentRequest,
  GitLineEnding,
  GitWriteWorkingFileRequest,
  GitWriteWorkingFileResult,
} from '@/common/types/sourceControl/workingTreeTypes';
import type { GitExecutor } from '../../executor';
import { OperationBlocked } from '../../operations/engine';
import { parseNameStatusZ, parseNumstatZ } from './parsers';

const MAX_TEXT_DOCUMENT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_DOCUMENT_BYTES = 4 * 1024 * 1024;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
};

function imageMimeForPath(filePath: string): string | undefined {
  const ext = path.extname(filePath).toLowerCase();
  return IMAGE_MIME_BY_EXT[ext];
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

export async function assertSafeWorktreeTarget(root: string, relativeFile: string): Promise<string> {
  const canonicalRoot = await realpath(root);
  const target = path.resolve(canonicalRoot, relativeFile);
  const rel = path.relative(canonicalRoot, target);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new OperationBlocked('Path escapes repository root', 'invalidInput');
  }

  // Ensure neither the file nor an ancestor directory is a symlink escaping the repository root.
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink()) {
      throw new OperationBlocked('Symbolic links cannot be edited directly here', 'invalidInput');
    }
    const resolvedTarget = await realpath(target);
    const resolvedRel = path.relative(canonicalRoot, resolvedTarget);
    if (!resolvedRel || resolvedRel.startsWith('..') || path.isAbsolute(resolvedRel)) {
      throw new OperationBlocked('Path resolves outside repository root', 'invalidInput');
    }
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    const parent = path.dirname(target);
    try {
      const resolvedParent = await realpath(parent);
      const parentRel = path.relative(canonicalRoot, resolvedParent);
      if (parentRel.startsWith('..') || path.isAbsolute(parentRel)) {
        throw new OperationBlocked('Parent folder resolves outside repository root', 'invalidInput');
      }
    } catch (parentErr) {
      if (!isNotFoundError(parentErr)) throw parentErr;
    }
  }

  return target;
}

type RawSidePayload = {
  exists: boolean;
  binary: boolean;
  truncated: boolean;
  text: string;
  lineEnding: GitLineEnding;
  sha256?: string;
  imageDataUrl?: string;
};

function decodeBufferPayload(buf: Buffer, truncated: boolean, imageMime?: string, computeSha = false): RawSidePayload {
  const sha256 = computeSha ? createHash('sha256').update(buf).digest('hex') : undefined;
  if (imageMime) {
    return {
      exists: true,
      binary: true,
      truncated,
      text: '',
      lineEnding: 'lf',
      sha256,
      imageDataUrl: truncated ? undefined : `data:${imageMime};base64,${buf.toString('base64')}`,
    };
  }

  if (buf.includes(0)) {
    return {
      exists: true,
      binary: true,
      truncated,
      text: '',
      lineEnding: 'lf',
      sha256,
    };
  }

  const rawText = buf.toString('utf8');
  const crlfMatches = rawText.match(/\r\n/g)?.length ?? 0;
  const lfMatches = rawText.match(/(?<!\r)\n/g)?.length ?? 0;
  const lineEnding: GitLineEnding = crlfMatches > 0 && crlfMatches >= lfMatches ? 'crlf' : 'lf';
  return {
    exists: true,
    binary: false,
    truncated,
    text: rawText.replaceAll('\r\n', '\n'),
    lineEnding,
    sha256,
  };
}

const EMPTY_SIDE: RawSidePayload = {
  exists: false,
  binary: false,
  truncated: false,
  text: '',
  lineEnding: 'lf',
};

async function readGitObjectSide(
  root: string,
  git: GitExecutor,
  objectSpec: string,
  imageMime?: string
): Promise<RawSidePayload> {
  const exists = await git(root, ['cat-file', '-e', objectSpec], true);
  if (exists.code !== 0) return EMPTY_SIDE;

  const limit = imageMime ? MAX_IMAGE_DOCUMENT_BYTES : MAX_TEXT_DOCUMENT_BYTES;
  const sizeRes = await git(root, ['cat-file', '-s', objectSpec], true);
  const totalSize = sizeRes.code === 0 ? Number(sizeRes.stdout.trim()) || 0 : 0;
  if (imageMime && totalSize > MAX_IMAGE_DOCUMENT_BYTES) {
    return {
      exists: true,
      binary: true,
      truncated: true,
      text: '',
      lineEnding: 'lf',
    };
  }

  const blob = await git(root, ['cat-file', 'blob', objectSpec], false, {
    binary: true,
    maxBuffer: limit,
    truncate: true,
  });
  const buf = blob.buffer ?? Buffer.from(blob.stdout, 'utf8');
  return decodeBufferPayload(buf, Boolean(blob.truncated) || totalSize > limit, imageMime, false);
}

async function readWorktreeFileSide(root: string, relativeFile: string, imageMime?: string): Promise<RawSidePayload> {
  const absolute = await assertSafeWorktreeTarget(root, relativeFile);
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(absolute);
  } catch (error) {
    if (isNotFoundError(error)) return EMPTY_SIDE;
    throw error;
  }
  if (info.isDirectory()) {
    return EMPTY_SIDE;
  }

  const limit = imageMime ? MAX_IMAGE_DOCUMENT_BYTES : MAX_TEXT_DOCUMENT_BYTES;
  const raw = await readFile(absolute);
  const truncated = raw.byteLength > limit;
  const slice = truncated ? raw.subarray(0, limit) : raw;
  const decoded = decodeBufferPayload(slice, truncated, imageMime, false);
  const fullSha = createHash('sha256').update(raw).digest('hex');
  return {
    ...decoded,
    sha256: fullSha,
  };
}

/**
 * Read full-context left & right file contents for side-by-side / unified diffing without
 * writing to the repository or acquiring `.git/index.lock`.
 */
export async function readWorkingFileDocument(
  root: string,
  git: GitExecutor,
  request: GitFileDocumentRequest
): Promise<GitFileDocument> {
  const normalizedNew = request.file.replaceAll('\\', '/');
  const normalizedOld = (request.oldPath ?? request.file).replaceAll('\\', '/');
  const imageMime = imageMimeForPath(normalizedNew) ?? imageMimeForPath(normalizedOld);

  let oldSide: RawSidePayload = EMPTY_SIDE;
  let newSide: RawSidePayload = EMPTY_SIDE;
  let editable = false;

  if (request.source === 'staged') {
    const headRes = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
    const hasHead = headRes.code === 0;
    [oldSide, newSide] = await Promise.all([
      hasHead ? readGitObjectSide(root, git, `HEAD:${normalizedOld}`, imageMime) : Promise.resolve(EMPTY_SIDE),
      readGitObjectSide(root, git, `:0:${normalizedNew}`, imageMime),
    ]);
  } else if (request.source === 'worktree') {
    if (request.untracked) {
      newSide = await readWorktreeFileSide(root, normalizedNew, imageMime);
    } else if (request.againstHead) {
      const headRes = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
      const hasHead = headRes.code === 0;
      [oldSide, newSide] = await Promise.all([
        hasHead ? readGitObjectSide(root, git, `HEAD:${normalizedOld}`, imageMime) : Promise.resolve(EMPTY_SIDE),
        readWorktreeFileSide(root, normalizedNew, imageMime),
      ]);
    } else {
      const indexSide = await readGitObjectSide(root, git, `:0:${normalizedOld}`, imageMime);
      if (indexSide.exists) {
        oldSide = indexSide;
      } else {
        const headRes = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
        if (headRes.code === 0) {
          oldSide = await readGitObjectSide(root, git, `HEAD:${normalizedOld}`, imageMime);
        }
      }
      newSide = await readWorktreeFileSide(root, normalizedNew, imageMime);
    }
    editable = newSide.exists && !newSide.binary && !newSide.truncated;
  } else if (request.source === 'compare') {
    if (!request.baseRef) {
      throw new OperationBlocked('Base branch reference is required for comparison', 'invalidInput');
    }
    const baseCommit = (
      await git(root, ['rev-parse', '--verify', '--end-of-options', `${request.baseRef}^{commit}`])
    ).stdout.trim();
    const headRes = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
    const mergeBase =
      headRes.code === 0 ? (await git(root, ['merge-base', 'HEAD', baseCommit])).stdout.trim() : baseCommit;
    [oldSide, newSide] = await Promise.all([
      request.untracked
        ? Promise.resolve(EMPTY_SIDE)
        : readGitObjectSide(root, git, `${mergeBase}:${normalizedOld}`, imageMime),
      readWorktreeFileSide(root, normalizedNew, imageMime),
    ]);
    editable = newSide.exists && !newSide.binary && !newSide.truncated;
  } else if (request.source === 'commit') {
    if (!request.targetRef) {
      throw new OperationBlocked('Target commit is required', 'invalidInput');
    }
    const targetCommit = (
      await git(root, ['rev-parse', '--verify', '--end-of-options', `${request.targetRef}^{commit}`])
    ).stdout.trim();
    const parentRes = await git(root, ['rev-parse', '--verify', '--end-of-options', `${targetCommit}^1`], true);
    const parentCommit = request.baseRef
      ? (await git(root, ['rev-parse', '--verify', '--end-of-options', `${request.baseRef}^{commit}`])).stdout.trim()
      : parentRes.code === 0
        ? parentRes.stdout.trim()
        : null;
    [oldSide, newSide] = await Promise.all([
      parentCommit
        ? readGitObjectSide(root, git, `${parentCommit}:${normalizedOld}`, imageMime)
        : Promise.resolve(EMPTY_SIDE),
      readGitObjectSide(root, git, `${targetCommit}:${normalizedNew}`, imageMime),
    ]);
  }

  const isImage = Boolean(imageMime) && (oldSide.exists || newSide.exists);
  const binary = isImage || oldSide.binary || newSide.binary;
  const lineEnding: GitLineEnding = newSide.exists ? newSide.lineEnding : oldSide.lineEnding;

  return {
    file: normalizedNew,
    ...(request.oldPath ? { oldPath: normalizedOld } : {}),
    oldContent: binary ? '' : oldSide.text,
    newContent: binary ? '' : newSide.text,
    oldExists: oldSide.exists,
    newExists: newSide.exists,
    binary,
    isImage,
    ...(oldSide.imageDataUrl ? { oldImageDataUrl: oldSide.imageDataUrl } : {}),
    ...(newSide.imageDataUrl ? { newImageDataUrl: newSide.imageDataUrl } : {}),
    truncated: oldSide.truncated || newSide.truncated,
    editable: editable && !oldSide.truncated && !binary,
    lineEnding,
    ...(newSide.sha256 ? { newSha256: newSide.sha256 } : {}),
  };
}

/**
 * Save in-place edits to a working-tree file while preserving its line endings and refusing
 * to overwrite concurrent changes made on disk by an external editor or coding agent.
 */
export async function writeWorkingTreeFile(
  root: string,
  request: GitWriteWorkingFileRequest
): Promise<GitWriteWorkingFileResult> {
  const absolute = await assertSafeWorktreeTarget(root, request.file);
  if (request.expectedSha256) {
    let existingBuf: Buffer;
    try {
      existingBuf = await readFile(absolute);
    } catch (error) {
      if (isNotFoundError(error)) {
        throw new OperationBlocked('File was removed on disk; reload diff before saving', 'refChanged');
      }
      throw error;
    }
    const diskSha = createHash('sha256').update(existingBuf).digest('hex');
    if (diskSha !== request.expectedSha256.toLowerCase()) {
      throw new OperationBlocked(
        'File was modified on disk (for example by an agent); reload diff to avoid overwriting it',
        'refChanged'
      );
    }
  }

  const normalized = request.content.replaceAll('\r\n', '\n');
  const encodedText = request.lineEnding === 'crlf' ? normalized.replaceAll('\n', '\r\n') : normalized;
  const outBuf = Buffer.from(encodedText, 'utf8');
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, outBuf);
  const sha256 = createHash('sha256').update(outBuf).digest('hex');
  return { sha256 };
}

/**
 * Compare the live working tree (committed + uncommitted changes) against the fork point
 * (`git merge-base HEAD <baseRef>`) of another branch, ideal for reviewing coding agent work.
 */
export async function compareWorkingTreeWithBranch(
  root: string,
  git: GitExecutor,
  baseRef: string
): Promise<GitBranchCompareResult> {
  const baseCommit = (
    await git(root, ['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`])
  ).stdout.trim();
  const headRes = await git(root, ['rev-parse', '--verify', 'HEAD'], true);
  if (headRes.code !== 0) {
    throw new OperationBlocked('Repository has no commits yet', 'invalidInput');
  }

  const mergeBase = (await git(root, ['merge-base', 'HEAD', baseCommit])).stdout.trim();
  const [countsRes, nameStatusRes, numstatRes, untrackedRes] = await Promise.all([
    git(root, ['rev-list', '--left-right', '--count', `${baseCommit}...HEAD`], true),
    git(root, ['diff', '--name-status', '-z', '-M', mergeBase, '--']),
    git(root, ['diff', '--numstat', '-z', '-M', mergeBase, '--']),
    git(root, ['ls-files', '--others', '--exclude-standard', '-z']),
  ]);

  let behind = 0;
  let ahead = 0;
  if (countsRes.code === 0) {
    const parts = countsRes.stdout.trim().split(/\s+/);
    behind = Number(parts[0]) || 0;
    ahead = Number(parts[1]) || 0;
  }

  const numstats = parseNumstatZ(numstatRes.stdout);
  const trackedEntries = parseNameStatusZ(nameStatusRes.stdout);
  const trackedSet = new Set(trackedEntries.map((item) => item.path));

  const files: GitBranchCompareFile[] = trackedEntries.map((entry) => {
    const statInfo = numstats.get(entry.path);
    return Object.assign(
      { path: entry.path },
      entry.oldPath ? { oldPath: entry.oldPath } : {},
      { status: entry.status, untracked: false },
      statInfo?.additions !== undefined ? { additions: statInfo.additions } : {},
      statInfo?.deletions !== undefined ? { deletions: statInfo.deletions } : {},
      statInfo?.binary ? { binary: true } : {}
    );
  });

  for (const rawPath of untrackedRes.stdout.split('\0')) {
    if (!rawPath || trackedSet.has(rawPath)) continue;
    files.push({
      path: rawPath,
      status: '?',
      untracked: true,
    });
  }

  return {
    baseRef,
    mergeBase,
    ahead,
    behind,
    files,
  };
}
