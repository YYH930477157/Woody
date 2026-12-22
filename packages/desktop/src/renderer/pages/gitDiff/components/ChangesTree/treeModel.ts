/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { GitWorkingFile, GitWorkingFileStatus } from '@/common/types/sourceControl/workingTreeTypes';

export type ChangeEntryItem = {
  path: string;
  oldPath?: string;
  basename: string;
  dirname: string;
  status: GitWorkingFileStatus;
  untracked: boolean;
  staged: boolean;
  unstaged: boolean;
  additions?: number;
  deletions?: number;
  binary?: boolean;
  rawFile: GitWorkingFile;
};

export type CompactFolderNode = {
  kind: 'folder';
  key: string;
  label: string;
  children: Array<CompactFolderNode | CompactFileNode>;
  descendantPaths: string[];
};

export type CompactFileNode = {
  kind: 'file';
  key: string;
  item: ChangeEntryItem;
};

function splitDirAndBase(posixPath: string): { dirname: string; basename: string } {
  const normalized = posixPath.replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  if (idx < 0) {
    return { dirname: '', basename: normalized || posixPath };
  }
  return {
    dirname: normalized.slice(0, idx),
    basename: normalized.slice(idx + 1) + (posixPath.endsWith('/') ? '/' : ''),
  };
}

/**
 * Merge `staged` and `unstaged` working tree entries into a unified Direct-Commit list
 * representing all local modifications relative to `HEAD` (DiffCode's default non-locking workflow).
 */
export function mergeDirectWorkingChanges(
  staged: readonly GitWorkingFile[],
  unstaged: readonly GitWorkingFile[]
): ChangeEntryItem[] {
  const byPath = new Map<string, ChangeEntryItem>();

  for (const s of staged) {
    const { dirname, basename } = splitDirAndBase(s.path);
    byPath.set(s.path, {
      path: s.path,
      oldPath: s.oldPath,
      basename,
      dirname,
      status: (s.indexStatus || 'M') as GitWorkingFileStatus,
      untracked: s.untracked,
      staged: true,
      unstaged: false,
      additions: s.additions,
      deletions: s.deletions,
      binary: s.binary,
      rawFile: s,
    });
  }

  for (const u of unstaged) {
    const existing = byPath.get(u.path);
    if (existing) {
      const combinedStatus: GitWorkingFileStatus =
        u.worktreeStatus === 'D'
          ? 'D'
          : existing.status === 'A'
            ? 'A'
            : existing.status === 'R'
              ? 'R'
              : ((u.worktreeStatus || existing.status || 'M') as GitWorkingFileStatus);
      const hasAdd = existing.additions !== undefined || u.additions !== undefined;
      const hasDel = existing.deletions !== undefined || u.deletions !== undefined;
      byPath.set(u.path, {
        ...existing,
        oldPath: existing.oldPath ?? u.oldPath,
        status: combinedStatus,
        unstaged: true,
        additions: hasAdd ? (existing.additions ?? 0) + (u.additions ?? 0) : undefined,
        deletions: hasDel ? (existing.deletions ?? 0) + (u.deletions ?? 0) : undefined,
        binary: Boolean(existing.binary || u.binary),
        rawFile: u,
      });
    } else {
      const { dirname, basename } = splitDirAndBase(u.path);
      byPath.set(u.path, {
        path: u.path,
        oldPath: u.oldPath,
        basename,
        dirname,
        status: (u.worktreeStatus || (u.untracked ? '?' : 'M')) as GitWorkingFileStatus,
        untracked: u.untracked,
        staged: false,
        unstaged: true,
        additions: u.additions,
        deletions: u.deletions,
        binary: u.binary,
        rawFile: u,
      });
    }
  }

  return [...byPath.values()].toSorted((a, b) => a.path.localeCompare(b.path));
}

export function toSectionEntries(files: readonly GitWorkingFile[], isStagedSection: boolean): ChangeEntryItem[] {
  return files.map((file) => {
    const { dirname, basename } = splitDirAndBase(file.path);
    const status = (
      isStagedSection ? file.indexStatus || 'M' : file.worktreeStatus || (file.untracked ? '?' : 'M')
    ) as GitWorkingFileStatus;
    return {
      path: file.path,
      oldPath: file.oldPath,
      basename,
      dirname,
      status,
      untracked: file.untracked,
      staged: isStagedSection,
      unstaged: !isStagedSection,
      additions: file.additions,
      deletions: file.deletions,
      binary: file.binary,
      rawFile: file,
    };
  });
}

type MutableTrie = {
  name: string;
  fullPath: string;
  folders: Map<string, MutableTrie>;
  files: ChangeEntryItem[];
};

function finalizeTrie(node: MutableTrie): CompactFolderNode {
  const folderChildren: CompactFolderNode[] = [...node.folders.values()]
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map((child) => {
      let cur = finalizeTrie(child);
      // Compact single-child intermediate directory chains (`src` -> `renderer` -> `src/renderer`)
      while (cur.children.length === 1 && cur.children[0].kind === 'folder') {
        const inner = cur.children[0];
        cur = {
          kind: 'folder',
          key: inner.key,
          label: `${cur.label}/${inner.label}`,
          children: inner.children,
          descendantPaths: inner.descendantPaths,
        };
      }
      return cur;
    });

  const fileChildren: CompactFileNode[] = node.files
    .toSorted((a, b) => a.basename.localeCompare(b.basename))
    .map((item) => ({
      kind: 'file',
      key: item.path,
      item,
    }));

  const children: Array<CompactFolderNode | CompactFileNode> = [...folderChildren, ...fileChildren];
  const descendantPaths = [
    ...folderChildren.flatMap((f) => f.descendantPaths),
    ...fileChildren.map((f) => f.item.path),
  ];

  return {
    kind: 'folder',
    key: node.fullPath || '__root__',
    label: node.name,
    children,
    descendantPaths,
  };
}

/**
 * Build an IDE-style compacted directory tree from flat changed file entries.
 */
export function buildCompactChangesTree(items: readonly ChangeEntryItem[]): Array<CompactFolderNode | CompactFileNode> {
  const root: MutableTrie = {
    name: '',
    fullPath: '',
    folders: new Map(),
    files: [],
  };

  for (const item of items) {
    const segments = item.dirname ? item.dirname.split('/').filter(Boolean) : [];
    let cursor = root;
    let builtPath = '';
    for (const seg of segments) {
      builtPath = builtPath ? `${builtPath}/${seg}` : seg;
      let next = cursor.folders.get(seg);
      if (!next) {
        next = { name: seg, fullPath: builtPath, folders: new Map(), files: [] };
        cursor.folders.set(seg, next);
      }
      cursor = next;
    }
    cursor.files.push(item);
  }

  return finalizeTrie(root).children;
}
