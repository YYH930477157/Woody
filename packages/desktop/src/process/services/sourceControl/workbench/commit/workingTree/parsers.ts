/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  GitActiveOperation,
  GitWorkingFile,
  GitWorkingFileStatus,
  GitWorkingTreeStatus,
} from '@/common/types/sourceControl/workingTreeTypes';

const VALID_STATUS_CHAR = new Set<string>(['M', 'A', 'D', 'R', 'C', 'T', 'U', '?']);

function toFileStatus(char: string): GitWorkingFileStatus | '' {
  return VALID_STATUS_CHAR.has(char) ? (char as GitWorkingFileStatus) : '';
}

/**
 * Parse `git status --porcelain=v2 -z --branch --untracked-files=all` stdout into structured
 * branch metadata and categorized staged / unstaged / conflicted file lists.
 */
export function parsePorcelainV2Status(output: string, operation: GitActiveOperation): GitWorkingTreeStatus {
  let head: string | null = null;
  let branch: string | null = null;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;
  let detached = false;

  const staged: GitWorkingFile[] = [];
  const unstaged: GitWorkingFile[] = [];
  const conflicted: GitWorkingFile[] = [];

  const records = output.split('\0');
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!record) continue;

    if (record.startsWith('# ')) {
      if (record.startsWith('# branch.oid ')) {
        const oid = record.slice('# branch.oid '.length).trim();
        head = oid && oid !== '(initial)' ? oid : null;
      } else if (record.startsWith('# branch.head ')) {
        const name = record.slice('# branch.head '.length).trim();
        if (name === '(detached)') {
          detached = true;
          branch = null;
        } else {
          detached = false;
          branch = name || null;
        }
      } else if (record.startsWith('# branch.upstream ')) {
        upstream = record.slice('# branch.upstream '.length).trim() || null;
      } else if (record.startsWith('# branch.ab ')) {
        const match = /\+(\d+)\s+-(\d+)/.exec(record);
        if (match) {
          ahead = Number(match[1]);
          behind = Number(match[2]);
        }
      }
      continue;
    }

    const kind = record[0];
    if (kind === '1') {
      // Ordinary changed entry:
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const parts = record.split(' ');
      if (parts.length < 9) continue;
      const xy = parts[1];
      const filePath = parts.slice(8).join(' ');
      const indexStatus = toFileStatus(xy[0] ?? '');
      const worktreeStatus = toFileStatus(xy[1] ?? '');
      const item: GitWorkingFile = {
        path: filePath,
        xy,
        indexStatus,
        worktreeStatus,
        conflicted: false,
        untracked: false,
      };
      if (indexStatus) staged.push(item);
      if (worktreeStatus) unstaged.push(item);
    } else if (kind === '2') {
      // Renamed or copied entry:
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
      const parts = record.split(' ');
      if (parts.length < 10) continue;
      const xy = parts[1];
      const filePath = parts.slice(9).join(' ');
      const oldPath = records[++i] ?? '';
      const indexStatus = toFileStatus(xy[0] ?? '');
      const worktreeStatus = toFileStatus(xy[1] ?? '');
      const item: GitWorkingFile = {
        path: filePath,
        oldPath: oldPath || undefined,
        xy,
        indexStatus,
        worktreeStatus,
        conflicted: false,
        untracked: false,
      };
      if (indexStatus) staged.push(item);
      if (worktreeStatus) unstaged.push(item);
    } else if (kind === 'u') {
      // Unmerged (conflicted) entry:
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const parts = record.split(' ');
      if (parts.length < 11) continue;
      const xy = parts[1];
      const filePath = parts.slice(10).join(' ');
      conflicted.push({
        path: filePath,
        xy,
        indexStatus: 'U',
        worktreeStatus: 'U',
        conflicted: true,
        untracked: false,
      });
    } else if (kind === '?') {
      // Untracked file:
      // ? <path>
      const filePath = record.slice(2);
      if (!filePath) continue;
      unstaged.push({
        path: filePath,
        xy: '??',
        indexStatus: '',
        worktreeStatus: '?',
        conflicted: false,
        untracked: true,
      });
    }
  }

  return {
    head,
    branch,
    upstream,
    ahead,
    behind,
    detached,
    operation,
    staged,
    unstaged,
    conflicted,
  };
}

/**
 * Build a synthetic unified diff patch for an untracked UTF-8 text file so it can be rendered
 * in the same diff viewer as tracked files.
 */
export function buildUntrackedFilePatch(filePath: string, content: string): string {
  const normalizedPath = filePath.replaceAll('\\', '/');
  if (!content) {
    return [
      `diff --git a/${normalizedPath} b/${normalizedPath}`,
      'new file mode 100644',
      '--- /dev/null',
      `+++ b/${normalizedPath}`,
      '',
    ].join('\n');
  }

  const endsWithNewline = content.endsWith('\n');
  const lines = content.split('\n');
  if (endsWithNewline) lines.pop();

  const header = [
    `diff --git a/${normalizedPath} b/${normalizedPath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${normalizedPath}`,
    `@@ -0,0 +1,${lines.length} @@`,
  ];
  const body = lines.map((line) => `+${line}`);
  if (!endsWithNewline) body.push('\\ No newline at end of file');
  return `${[...header, ...body].join('\n')}\n`;
}

export type ParsedNumstat = {
  additions?: number;
  deletions?: number;
  binary: boolean;
};

/**
 * Parse `git diff --numstat -z` stdout into a path-keyed map of added/deleted line counts.
 * Handles both ordinary entries (`add\tdel\tpath\0`) and rename entries (`add\tdel\t\0old\0new\0`).
 */
export function parseNumstatZ(output: string): Map<string, ParsedNumstat> {
  const map = new Map<string, ParsedNumstat>();
  if (!output) return map;

  const tokens = output.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    const firstTab = token.indexOf('\t');
    if (firstTab < 0) continue;
    const secondTab = token.indexOf('\t', firstTab + 1);
    if (secondTab < 0) continue;

    const addRaw = token.slice(0, firstTab);
    const delRaw = token.slice(firstTab + 1, secondTab);
    let filePath = token.slice(secondTab + 1);

    if (filePath === '') {
      // Rename/copy entry: next two NUL-terminated tokens are oldPath and newPath.
      const _oldPath = tokens[++i] ?? '';
      filePath = tokens[++i] ?? '';
    }
    if (!filePath) continue;

    const binary = addRaw === '-' || delRaw === '-';
    map.set(filePath, {
      binary,
      ...(binary ? {} : { additions: Number(addRaw) || 0, deletions: Number(delRaw) || 0 }),
    });
  }

  return map;
}

export type ParsedNameStatusEntry = {
  path: string;
  oldPath?: string;
  status: GitWorkingFileStatus;
};

/**
 * Parse `git diff --name-status -z -M` stdout into structured file change records.
 */
export function parseNameStatusZ(output: string): ParsedNameStatusEntry[] {
  const items: ParsedNameStatusEntry[] = [];
  if (!output) return items;

  const tokens = output.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const statusToken = tokens[i];
    if (!statusToken) continue;
    const code = statusToken[0] ?? 'M';
    const status = toFileStatus(code) || 'M';
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[++i] ?? '';
      const newPath = tokens[++i] ?? '';
      if (newPath) {
        items.push({ path: newPath, oldPath: oldPath || undefined, status });
      }
    } else {
      const filePath = tokens[++i] ?? '';
      if (filePath) {
        items.push({ path: filePath, status });
      }
    }
  }

  return items;
}
