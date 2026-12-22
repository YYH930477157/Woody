/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { GitExternalDiffCodeStatus } from '@/common/types/sourceControl/workingTreeTypes';

export const DIFFCODE_RELEASES_URL = 'https://github.com/ihou/DiffCode/releases/latest';

async function isExecutableFile(candidate: string): Promise<boolean> {
  try {
    await access(candidate, process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function candidateExecutables(): string[] {
  const pathEntries = (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((entry) => entry.trim())
    .filter(Boolean);

  const candidates: string[] = [];

  if (process.platform === 'win32') {
    for (const dir of pathEntries) {
      candidates.push(path.join(dir, 'DiffCode.exe'), path.join(dir, 'diffcode.exe'));
    }
    const localAppData = process.env.LOCALAPPDATA;
    const programFiles = process.env.ProgramFiles;
    if (localAppData) {
      candidates.push(
        path.join(localAppData, 'Programs', 'DiffCode', 'DiffCode.exe'),
        path.join(localAppData, 'DiffCode', 'DiffCode.exe')
      );
    }
    if (programFiles) {
      candidates.push(path.join(programFiles, 'DiffCode', 'DiffCode.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/DiffCode.app/Contents/MacOS/DiffCode',
      path.join(os.homedir(), 'Applications', 'DiffCode.app', 'Contents', 'MacOS', 'DiffCode'),
      '/usr/local/bin/diffcode',
      '/opt/homebrew/bin/diffcode',
      '/usr/local/bin/dif',
      '/opt/homebrew/bin/dif'
    );
    for (const dir of pathEntries) {
      candidates.push(path.join(dir, 'diffcode'), path.join(dir, 'dif'));
    }
  } else {
    candidates.push(
      path.join(os.homedir(), '.local', 'bin', 'DiffCode'),
      path.join(os.homedir(), '.local', 'bin', 'diffcode')
    );
    for (const dir of pathEntries) {
      candidates.push(path.join(dir, 'DiffCode'), path.join(dir, 'diffcode'));
    }
  }

  return [...new Set(candidates)];
}

/**
 * Detect whether the standalone native DiffCode desktop application is installed on the host OS.
 */
export async function detectExternalDiffCode(customCandidates?: string[]): Promise<GitExternalDiffCodeStatus> {
  const list = customCandidates ?? candidateExecutables();
  for (const candidate of list) {
    // eslint-disable-next-line no-await-in-loop
    if (await isExecutableFile(candidate)) {
      return { installed: true, executable: candidate };
    }
  }
  return { installed: false };
}

/**
 * Launch the external native DiffCode process pointing at `repoRoot` as an independent OS window.
 */
export async function launchExternalDiffCode(
  repoRoot: string,
  options?: {
    customCandidates?: string[];
    openExternalUrl?: (url: string) => Promise<void>;
    openDownloadIfMissing?: boolean;
    spawnProcess?: typeof spawn;
  }
): Promise<{ opened: boolean; downloadUrl?: string }> {
  const detected = await detectExternalDiffCode(options?.customCandidates);
  if (!detected.installed || !detected.executable) {
    if (options?.openDownloadIfMissing && options.openExternalUrl) {
      await options.openExternalUrl(DIFFCODE_RELEASES_URL);
    }
    return { opened: false, downloadUrl: DIFFCODE_RELEASES_URL };
  }

  const spawner = options?.spawnProcess ?? spawn;
  await new Promise<void>((resolve, reject) => {
    const child = spawner(detected.executable!, [repoRoot], {
      cwd: repoRoot,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });

  return { opened: true };
}
