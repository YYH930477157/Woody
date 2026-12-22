/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { z } from 'zod';
import type {
  GitFileDocumentRequest,
  GitSelectiveCommitRequest,
  GitWriteWorkingFileRequest,
} from '@/common/types/sourceControl/workingTreeTypes';
import { hashSchema, relativePathSchema } from '../../validation';

const nonEmptyRelativePath = relativePathSchema.refine(
  (value) => value.length > 0 && value.split(/[\\/]/).some((segment) => segment.length > 0 && segment !== '.'),
  'Path is required'
);

export const workingDiffRequestSchema = z
  .object({
    file: nonEmptyRelativePath,
    staged: z.boolean(),
    untracked: z.boolean().optional(),
  })
  .strict();

export const workingPathsRequestSchema = z
  .object({
    paths: z.array(nonEmptyRelativePath).min(1).max(2000),
  })
  .strict();

export const workingDiscardRequestSchema = z
  .object({
    paths: z.array(nonEmptyRelativePath).max(2000),
    untrackedPaths: z.array(nonEmptyRelativePath).max(2000).optional(),
  })
  .strict()
  .refine(
    (value) => value.paths.length > 0 || (value.untrackedPaths?.length ?? 0) > 0,
    'At least one path is required'
  );

export const hunkApplyRequestSchema = z
  .object({
    file: nonEmptyRelativePath,
    patch: z
      .string()
      .min(1)
      .max(2 * 1024 * 1024)
      .refine((value) => !value.includes('\0'), 'Patch must not contain NUL bytes'),
    mode: z.enum(['stage', 'unstage', 'discard']),
  })
  .strict();

export const workingCommitRequestSchema = z
  .object({
    message: z
      .string()
      .min(1)
      .max(1024 * 1024)
      .refine((value) => !value.includes('\0') && value.trim().length > 0, 'Commit message is required'),
    amend: z.boolean().optional(),
    expectedHead: hashSchema.nullable().optional(),
  })
  .strict();

const refSpecSchema = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (value) =>
      !value.startsWith('-') &&
      !value.includes('\0') &&
      (!/[\r\n\s~^:?*[\\]/.test(value) || /^[a-f0-9^~0-9]+$/i.test(value)),
    'Invalid Git reference'
  );

export const fileDocumentRequestSchema: z.ZodType<GitFileDocumentRequest> = z
  .object({
    file: nonEmptyRelativePath,
    oldPath: nonEmptyRelativePath.optional(),
    source: z.enum(['worktree', 'staged', 'compare', 'commit']),
    againstHead: z.boolean().optional(),
    baseRef: refSpecSchema.optional(),
    targetRef: refSpecSchema.optional(),
    untracked: z.boolean().optional(),
  })
  .strict() as z.ZodType<GitFileDocumentRequest>;

export const writeWorkingFileRequestSchema: z.ZodType<GitWriteWorkingFileRequest> = z
  .object({
    file: nonEmptyRelativePath,
    content: z
      .string()
      .max(8 * 1024 * 1024)
      .refine((value) => !value.includes('\0'), 'Text content must not contain NUL bytes'),
    expectedSha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/i, 'Invalid SHA-256')
      .optional(),
    lineEnding: z.enum(['lf', 'crlf']).optional(),
  })
  .strict() as z.ZodType<GitWriteWorkingFileRequest>;

export const selectiveCommitRequestSchema: z.ZodType<GitSelectiveCommitRequest> = z
  .object({
    message: z
      .string()
      .min(1)
      .max(1024 * 1024)
      .refine((value) => !value.includes('\0') && value.trim().length > 0, 'Commit message is required'),
    amend: z.boolean().optional(),
    expectedHead: hashSchema.nullable().optional(),
    files: z
      .array(
        z
          .object({
            path: nonEmptyRelativePath,
            oldPath: nonEmptyRelativePath.optional(),
            deleted: z.boolean().optional(),
            resolvedContent: z
              .string()
              .max(8 * 1024 * 1024)
              .refine((value) => !value.includes('\0'), 'Resolved content must not contain NUL bytes')
              .optional(),
          })
          .strict()
      )
      .min(1)
      .max(2000),
  })
  .strict() as z.ZodType<GitSelectiveCommitRequest>;

export const branchCompareRequestSchema = z
  .object({
    baseRef: z
      .string()
      .min(1)
      .max(256)
      .refine(
        (value) => !value.startsWith('-') && !value.includes('\0') && !/[\r\n]/.test(value),
        'Invalid base branch reference'
      ),
  })
  .strict();
