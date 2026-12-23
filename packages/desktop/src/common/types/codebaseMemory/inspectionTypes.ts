/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ModuleExpert } from '../team/moduleExperts';
import type { CodebaseMemorySkippedFolder, ModuleCardState } from './types';

export type InspectionRange = {
  start: number;
  end: number;
};

export type InspectionFileStatus = 'ok' | 'partial' | 'unusable' | 'skipped';

export type InspectionFileEntry = {
  path: string;
  dir: string;
  status: InspectionFileStatus;
  drift?: 'A' | 'M' | 'D';
  functionsCount: number;
  expertIds: string[];
  shared: boolean;
  partialRanges?: InspectionRange[];
  skipReason?: 'ignored' | 'requested' | 'manual';
  symbols: Array<{ name: string; line: number }>;
};

export type InspectionTask = {
  id: string;
  name: string;
  file: string;
  line: number;
  site: string;
  waits: string[];
  condition?: string;
  /** Not an RTOS task: the start-up path from `main`. */
  boot?: boolean;
  tables: string[];
};

export type InspectionTableEntry = {
  seq: number;
  fn: string;
  file?: string;
  line?: number;
  expertIds: string[];
  cond?: string;
  note?: string;
};

export type InspectionTable = {
  name: string;
  file: string;
  line: number;
  taskIds: string[];
  entries: InspectionTableEntry[];
};

export type InspectionGraphNode = {
  id: string;
  label: string;
  kind: 'expert' | 'unowned' | 'shared';
  filesCount: number;
  functionsCount: number;
  cardState?: ModuleCardState;
};

export type InspectionGraphEdge = {
  id: string;
  from: string;
  to: string;
  kind: 'call' | 'global';
  count: number;
  samples: string[];
};

export type InspectionUnownedDir = {
  path: string;
  filesCount: number;
  sampleFiles: string[];
};

export type CodebaseMemoryInspection = {
  repoPath: string;
  indexedAt?: number;
  summary: {
    indexedFiles: number;
    okFiles: number;
    partialFiles: number;
    unreadableFiles: number;
    skippedFiles: number;
    driftCount: number;
    tasksCount: number;
    tablesCount: number;
  };
  files: InspectionFileEntry[];
  skippedFolders: CodebaseMemorySkippedFolder[];
  tasks: InspectionTask[];
  tables: InspectionTable[];
  graph: {
    nodes: InspectionGraphNode[];
    edges: InspectionGraphEdge[];
    /** Why the call edges are missing, when the index could not list the calls. */
    callsError?: string;
  };
  unownedDirs: InspectionUnownedDir[];
  expertsError?: string;
  experts: ModuleExpert[];
  shared: string[];
  cardStates: Record<string, ModuleCardState>;
};

export type SymbolCallRef = {
  name: string;
  file: string;
  line: number;
  kind: string;
  expertIds: string[];
};

export type CodebaseMemorySnippetLine = {
  ln: number;
  text: string;
  hl?: boolean;
};

export type CodebaseMemorySymbolInspection = {
  query: string;
  matches: Array<{
    name: string;
    file: string;
    line: number;
    kind: string;
    expertIds: string[];
    status: 'ok' | 'partial' | 'unusable';
  }>;
  active?: {
    name: string;
    file: string;
    line: number;
    endLine: number;
    kind: string;
    expertIds: string[];
    status: 'ok' | 'partial' | 'unusable';
    callers: SymbolCallRef[];
    callees: SymbolCallRef[];
    snippet: CodebaseMemorySnippetLine[];
  };
};

export type CodebaseMemoryFileSnippet = {
  path: string;
  totalLines: number;
  lines: CodebaseMemorySnippetLine[];
};
