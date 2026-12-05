/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_EXPERT_PACKS,
  EXPERT_PACK_FILE,
  EXPERT_PACK_MAX_BYTES,
  validateExpertPack,
  type ExpertPackEntry,
  type ExpertPackManifest,
  type ExpertPacksState,
} from '@/common/types/team/expertPack';
import type { ExpertsStoreOptions } from './experts';

export type ExpertPacksStoreOptions = ExpertsStoreOptions & {
  /** Optional global directory of user-shared pack JSON files (`<userData>/expert-packs`). */
  userPacksDir?: string;
};

/** Ensures a target file inside `.woody` stays within the canonical project root. */
function insideProject(root: string, target: string): string {
  for (const candidate of [path.dirname(target), target]) {
    try {
      const relative = path.relative(root, fs.realpathSync.native(candidate));
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error('The expert pack file points outside the project');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return target;
}

/**
 * Loads and persists Agency-style domain expert packs:
 * - Project-local `<project>/.woody/pack.json` (highest priority)
 * - User global `<userData>/expert-packs/*.json`
 * - Official built-in packs (`BUILTIN_EXPERT_PACKS`)
 */
export function createExpertPacksStore(options: ExpertPacksStoreOptions) {
  const projectFileOf = (root: string) => insideProject(root, path.join(root, '.woody', EXPERT_PACK_FILE));

  function readPackFile(file: string): ExpertPackManifest | null {
    let bytes: Buffer;
    try {
      if (fs.statSync(file).size > EXPERT_PACK_MAX_BYTES) {
        throw new Error('The expert pack file is larger than 64 KB');
      }
      bytes = fs.readFileSync(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }

    if (!options.looksLikeText(bytes)) {
      if (!options.plainReader) {
        throw new Error('The expert pack file is not readable as text, and PowerShell 7 was not found');
      }
      bytes = options.plainReader(file);
      if (!options.looksLikeText(bytes)) {
        throw new Error('The expert pack file is not readable as text, and PowerShell 7 also reads it as ciphertext');
      }
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      throw new Error(`Invalid JSON in ${path.basename(file)}: ${(error as Error).message}`, { cause: error });
    }
    return validateExpertPack(parsed);
  }

  return {
    list(repoPath: string): ExpertPacksState {
      const root = options.canonical(repoPath);
      const projectPackFile = projectFileOf(root);
      const warnings: string[] = [];
      const seenIds = new Set<string>();
      const packs: ExpertPackEntry[] = [];
      let projectPackId: string | undefined;

      // 1. Project-local pack (.woody/pack.json)
      try {
        const manifest = readPackFile(projectPackFile);
        if (manifest) {
          projectPackId = manifest.id;
          seenIds.add(manifest.id);
          packs.push({ source: 'project', file: projectPackFile, manifest });
        }
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : String(error));
      }

      // 2. Global user packs (<userData>/expert-packs/*.json)
      if (options.userPacksDir) {
        try {
          const entries = fs
            .readdirSync(options.userPacksDir, { withFileTypes: true })
            .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
            .toSorted((a, b) => a.name.localeCompare(b.name));
          for (const entry of entries) {
            const file = path.join(options.userPacksDir, entry.name);
            try {
              const manifest = readPackFile(file);
              if (manifest && !seenIds.has(manifest.id)) {
                seenIds.add(manifest.id);
                packs.push({ source: 'user', file, manifest });
              }
            } catch (error) {
              warnings.push(`${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
            }
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            warnings.push(error instanceof Error ? error.message : String(error));
          }
        }
      }

      // 3. Built-in packs
      for (const manifest of BUILTIN_EXPERT_PACKS) {
        if (!seenIds.has(manifest.id)) {
          seenIds.add(manifest.id);
          packs.push({ source: 'builtin', manifest });
        }
      }

      return { packs, projectPackFile, projectPackId, warnings };
    },

    /** Writes a validated pack manifest atomically to `<project>/.woody/pack.json`. */
    saveProjectPack(repoPath: string, manifest: ExpertPackManifest): ExpertPacksState {
      const root = options.canonical(repoPath);
      const file = projectFileOf(root);
      const validated = validateExpertPack(manifest);
      const data = `${JSON.stringify(validated, null, 2)}\n`;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
      try {
        fs.writeFileSync(temp, data, { flag: 'wx' });
        fs.renameSync(temp, file);
      } finally {
        fs.rmSync(temp, { force: true });
      }
      return this.list(repoPath);
    },
  };
}
