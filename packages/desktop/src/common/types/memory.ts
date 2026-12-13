/** Project notes are authoritative Markdown files. The vector index can be rebuilt. */

export type MemoryType = 'user' | 'feedback' | 'project' | 'reference';

export type RevisionInfo = {
  id: string;
  number: number;
  action: 'create' | 'edit' | 'merge' | 'approve' | 'restore' | 'retire' | 'pending' | 'conflict';
  source?: string;
  explanation?: string;
  restoredFrom?: number;
};

export type MemoryProposal = {
  id: string;
  file: string;
  version: string;
  kind: 'pending' | 'conflict';
  change: 'edit' | 'merge' | 'retire';
  name: string;
  description: string;
  body: string;
  source: string;
  messageId?: string;
  explanation?: string;
  createdAt: number;
};

export type RevisionRequest = {
  workspace: string;
  conversationId?: string;
  file: string;
  version: string;
};

export type RevisionDecision = RevisionRequest & {
  action: 'approve' | 'reject' | 'restore' | 'retire';
  proposalId?: string;
  number?: number;
  explanation?: string;
};

export type MemoryHistory = {
  versions: MemoryEntry[];
  modules: { id: string; experts: string[] }[];
  recipients: { conversationId: string; number: number; label?: string; running?: boolean }[];
};

export type MemoryEntry = {
  /** File name inside the memory folder, such as `cmake-build.md`. */
  file: string;
  name: string;
  description: string;
  type?: MemoryType;
  body: string;
  updatedAt: number;
  linked?: boolean;
  stale?: boolean;
  reason?: 'preference' | 'keyword' | 'semantic' | 'hybrid' | 'module' | 'history' | 'changed';
  revision?: RevisionInfo;
  proposals?: MemoryProposal[];
  version?: string;
  expiresAt?: number;
  links?: string;
  shareTeam?: boolean;
  agentConversation?: string;
  origin?: 'manual' | 'distilled' | 'imported';
};

export type MemoryProject = {
  workspace: string;
  semantic?: 'ready' | 'syncing' | 'offline' | 'noEmbedding';
  legacy?: Pick<MemoryEntry, 'name' | 'file' | 'version'>[];
  directory: string;
  entries: MemoryEntry[];
};

export type MemorySettings = {
  /** Distill memories from a conversation once it has been quiet for five minutes. */
  autoDistill: boolean;
  /** Add the most relevant memories to each message sent to the agent. */
  autoRecall: boolean;
  semantic?: boolean;
};

export type MemoryInput = {
  /** Update this file; omit to create a new memory. */
  file?: string;
  version?: string;
  explanation?: string;
  expiresAt?: number;
  links?: string;
  shareTeam?: boolean;
  agentConversation?: string;
  name: string;
  description: string;
  type?: MemoryType;
  body: string;
};

export type MemoryImportResult = {
  imported: number;
  skipped: number;
};

export type MemoryDistillResult = {
  added: number;
  updated: number;
  conflicts?: number;
  proposed?: number;
  retired?: number;
};

export type MemoryRecall = {
  /** Block to append to the message, or empty when nothing is relevant. */
  block: string;
  names: string[];
  receipt?: string;
};
