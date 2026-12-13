/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { z } from 'zod';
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
