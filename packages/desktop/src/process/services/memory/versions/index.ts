import path from 'node:path';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { MemoryEntry, MemoryProposal, RevisionInfo } from '@/common/types/memory';

const database = (directory: string) => path.join(directory, '.versions.sqlite');

// Open for one synchronous operation. Never keep a database handle across an await or project switch.
function access<T>(directory: string, work: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(database(directory));
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS revisions (
        id TEXT, file TEXT, number INTEGER, snapshot TEXT NOT NULL, PRIMARY KEY(id, file, number)
      );
      CREATE TABLE IF NOT EXISTS proposals (
        id TEXT PRIMARY KEY, file TEXT, base TEXT, proposal TEXT NOT NULL, UNIQUE(file,base,proposal)
      );
      CREATE TABLE IF NOT EXISTS deliveries (
        id TEXT, conversation TEXT, number INTEGER, PRIMARY KEY(id, conversation)
      );
      CREATE TABLE IF NOT EXISTS dismissed (
        file TEXT, base TEXT, source TEXT, message TEXT, PRIMARY KEY(file,base,source,message)
      );
    `);
    return work(db);
  } finally {
    db.close();
  }
}

/** An unversioned project note begins at V1 on its first edit. */
export function readRevision(value?: string): RevisionInfo | undefined {
  if (!value) return undefined;
  try {
    const rev = JSON.parse(value) as RevisionInfo;
    if (!rev || typeof rev.id !== 'string' || !/^[\da-f-]{36}$/i.test(rev.id)) return undefined;
    if (!Number.isSafeInteger(rev.number) || rev.number < 1) return undefined;
    if (!['create', 'edit', 'merge', 'approve', 'restore', 'retire', 'pending', 'conflict'].includes(rev.action))
      return undefined;
    if (rev.source !== undefined && typeof rev.source !== 'string') return undefined;
    if (rev.explanation !== undefined && typeof rev.explanation !== 'string') return undefined;
    if (rev.restoredFrom !== undefined && !Number.isSafeInteger(rev.restoredFrom)) return undefined;
    return rev;
  } catch {
    return undefined;
  }
}

/** Store the predecessor first. Only the atomic Markdown replacement advances the visible revision. */
export function archive(directory: string, entry: MemoryEntry, revision: RevisionInfo): void {
  access(directory, (db) => {
    db.prepare('INSERT OR REPLACE INTO revisions VALUES (?, ?, ?, ?)').run(
      revision.id,
      entry.file,
      revision.number,
      JSON.stringify({ ...entry, revision })
    );
  });
}

/** An external edit keeps the old header. Treat the live text as one unsaved successor
 * so the next panel edit archives both the original snapshot and the external changes. */
export function detectExternalEdits(directory: string, entries: MemoryEntry[]): void {
  if (!entries.length || !existsSync(database(directory))) return;
  access(directory, (db) => {
    const find = db.prepare(
      "SELECT json_extract(snapshot, '$.version') AS version FROM revisions WHERE id=? AND file=? AND number=?"
    );
    for (const entry of entries) {
      const revision = entry.revision;
      if (!revision) continue;
      const stored = find.get(revision.id, entry.file, revision.number);
      if (!stored || stored.version === entry.version) continue;
      const action = ['pending', 'conflict', 'retire'].includes(revision.action) ? revision.action : 'edit';
      entry.revision = { id: revision.id, number: revision.number + 1, action };
      entry.origin = 'manual';
    }
  });
}

/** Only return snapshots from the same audience and the committed lineage of this file. */
export function historyOf(directory: string, entry: MemoryEntry, limit = 1000): MemoryEntry[] {
  const rev = entry.revision;
  if (!rev || rev.number === 1 || !existsSync(database(directory))) return [];
  return access(directory, (db) =>
    db
      .prepare('SELECT snapshot FROM revisions WHERE id=? AND file=? AND number < ? ORDER BY number DESC LIMIT ?')
      .all(rev.id, entry.file, rev.number, limit)
      .map((row) => JSON.parse(String(row.snapshot)) as MemoryEntry)
      .filter(
        (old) =>
          old.agentConversation === entry.agentConversation && Boolean(old.shareTeam) === Boolean(entry.shareTeam)
      )
  );
}

/** A proposal belongs to exactly one content hash. A later edit makes it ineligible for approval. */
export function proposalsFor(directory: string, entries: MemoryEntry[]): MemoryProposal[] {
  if (!entries.length || !existsSync(database(directory))) return [];
  return access(directory, (db) => {
    const select = db.prepare('SELECT proposal FROM proposals WHERE file=? AND base=? ORDER BY rowid DESC');
    return entries.flatMap((entry) =>
      select.all(entry.file, entry.version ?? '').map((row) => JSON.parse(String(row.proposal)) as MemoryProposal)
    );
  });
}

/** Avoid re-creating the same suggestion when another hidden turn reads the same conversation. */
export function suggest(directory: string, proposal: MemoryProposal): boolean {
  return access(directory, (db) => {
    if (
      proposal.messageId &&
      db
        .prepare('SELECT 1 FROM dismissed WHERE file=? AND base=? AND source=? AND message=?')
        .get(proposal.file, proposal.version, proposal.source, proposal.messageId)
    )
      return false;
    const rows = db
      .prepare('SELECT proposal FROM proposals WHERE file=? AND base=?')
      .all(proposal.file, proposal.version);
    if (
      rows.some((row) => {
        const old = JSON.parse(String(row.proposal)) as MemoryProposal;
        return old.body === proposal.body && old.change === proposal.change && old.name === proposal.name;
      })
    )
      return false;
    db.prepare('INSERT INTO proposals VALUES (?,?,?,?)').run(
      proposal.id,
      proposal.file,
      proposal.version,
      JSON.stringify(proposal)
    );
    return true;
  });
}

/** Drop a single proposal without changing the active Markdown file. */
export function dismiss(directory: string, proposal: MemoryProposal): boolean {
  return access(directory, (db) => {
    if (proposal.messageId)
      db.prepare('INSERT OR IGNORE INTO dismissed VALUES (?,?,?,?)').run(
        proposal.file,
        proposal.version,
        proposal.source,
        proposal.messageId
      );
    return (
      db
        .prepare('DELETE FROM proposals WHERE id=? AND file=? AND base=?')
        .run(proposal.id, proposal.file, proposal.version).changes === 1
    );
  });
}

/** Only accepted sends count. Late receipts cannot move a conversation back to an older version. */
export function recordDelivery(directory: string, conversation: string, revisions: RevisionInfo[]): void {
  if (!revisions.length) return;
  access(directory, (db) => {
    const put = db.prepare(`INSERT INTO deliveries VALUES (?,?,?) ON CONFLICT(id,conversation)
      DO UPDATE SET number=max(number,excluded.number)`);
    for (const rev of revisions) put.run(rev.id, conversation, rev.number);
  });
}

/** Find just the conversations that have seen a prior version. */
export function recipientsFor(directory: string, rev: RevisionInfo) {
  if (!existsSync(database(directory))) return [];
  return access(directory, (db) =>
    db
      .prepare('SELECT conversation,number FROM deliveries WHERE id=? AND number<?')
      .all(rev.id, rev.number)
      .map((row) => ({ conversationId: String(row.conversation), number: Number(row.number) }))
  );
}

/** Collect outstanding changes for one recipient in a single read. */
export function deliveriesFor(directory: string, conversation: string): Map<string, number> {
  if (!existsSync(database(directory))) return new Map();
  return access(
    directory,
    (db) =>
      new Map(
        db
          .prepare('SELECT id,number FROM deliveries WHERE conversation=?')
          .all(conversation)
          .map((row) => [String(row.id), Number(row.number)])
      )
  );
}
