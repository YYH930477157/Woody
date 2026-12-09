import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { CmakeTools } from '@/common/types/cmake';
import { isInside, readBounded } from './index';

/** Where passed tool checks are kept, relative to the workspace. */
export const CHECK_HISTORY_FILE = '.woody/cmake/history.json';

export type CheckedCompiler = 'cCompiler' | 'cxxCompiler';

/**
 * A tool check that passed for one configuration hash. The hash covers the tool paths, their size and modification
 * time, the variant settings and the 32-bit option, so a changed toolchain never matches an old record.
 */
export type ToolCheckRecord = {
  hash: string;
  checkedAt: string;
  compilers: CheckedCompiler[];
  versions: Partial<Record<keyof CmakeTools, string>>;
};

const MAX_RECORDS = 20;
const GITIGNORE = '# Woody keeps the CMake tool checks of this computer here. None of them belong in Git.\n*\n';
const TOOL_NAMES = new Set<string>(['cmake', 'ctest', 'cCompiler', 'cxxCompiler', 'make']);

function folderOf(workspace: string): string {
  return path.join(workspace, ...path.dirname(CHECK_HISTORY_FILE).split('/'));
}

function validRecord(value: unknown): value is ToolCheckRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  const versions = record.versions;
  return (
    typeof record.hash === 'string' &&
    /^[0-9a-f]{1,64}$/.test(record.hash) &&
    typeof record.checkedAt === 'string' &&
    !Number.isNaN(Date.parse(record.checkedAt)) &&
    Array.isArray(record.compilers) &&
    record.compilers.every((name) => name === 'cCompiler' || name === 'cxxCompiler') &&
    !!versions &&
    typeof versions === 'object' &&
    !Array.isArray(versions) &&
    Object.entries(versions).every(([name, text]) => TOOL_NAMES.has(name) && typeof text === 'string')
  );
}

/** Read the records; a missing, unreadable or foreign file counts as no history, so the checks simply run again. */
async function readRecords(workspace: string): Promise<ToolCheckRecord[]> {
  try {
    const file = await fs.realpath(path.join(folderOf(workspace), path.basename(CHECK_HISTORY_FILE)));
    if (!isInside(await fs.realpath(workspace), file)) return [];
    const value = JSON.parse(await readBounded(file)) as { version?: unknown; checks?: unknown };
    return value?.version === 1 && Array.isArray(value.checks) ? value.checks.filter(validRecord) : [];
  } catch {
    return [];
  }
}

/** The passed check recorded for this configuration hash, if any. */
export async function findToolCheck(workspace: string, hash: string): Promise<ToolCheckRecord | undefined> {
  return (await readRecords(workspace)).find((record) => record.hash === hash);
}

/** Keep the newest records first; the file stays out of Git through its own .gitignore. */
export async function recordToolCheck(workspace: string, record: ToolCheckRecord): Promise<void> {
  const folder = folderOf(workspace);
  await fs.mkdir(folder, { recursive: true });
  if (!isInside(await fs.realpath(workspace), await fs.realpath(folder))) throw new Error('cmake.historyPath');
  await fs.writeFile(path.join(folder, '.gitignore'), GITIGNORE, { flag: 'wx' }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
  const records = [record, ...(await readRecords(workspace)).filter((entry) => entry.hash !== record.hash)];
  const file = path.join(folder, path.basename(CHECK_HISTORY_FILE));
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(
      temporary,
      `${JSON.stringify({ version: 1, checks: records.slice(0, MAX_RECORDS) }, null, 2)}\n`
    );
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}
