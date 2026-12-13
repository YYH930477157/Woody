import type { MemoryEntry } from '@/common/types/memory';
import { candidates } from '../search';
import { isActive } from '../store';
import { historyOf } from './index';

const historical =
  /历史版本|旧版|变更历史|变更记录|以前|之前.{0,12}(是|怎么|为什么)|为什么.{0,15}(?:改|调整)|\b(?:history|previous version|why did .+ change|used to)\b/i;

/** Push corrections only to prior recipients. History is opt-in and labelled as non-operative. */
export function selectVersions(
  directory: string,
  entries: MemoryEntry[],
  normal: MemoryEntry[],
  text: string,
  scores: Map<string, number>,
  received: Map<string, number>,
  now: number
): MemoryEntry[] {
  if (historical.test(text)) {
    const matches = candidates(
      entries.filter(
        (e) => e.revision && e.revision.number > 1 && !['pending', 'conflict'].includes(e.revision.action)
      ),
      text,
      scores,
      false,
      now
    );
    const note = matches[0]?.entry;
    if (note) {
      const lines = [note, ...historyOf(directory, note, 5)]
        .filter((e) => !['pending', 'conflict'].includes(e.revision?.action ?? ''))
        .map((e, i) => {
          const status =
            i === 0 && isActive(e, now) && !e.stale
              ? 'current'
              : e.revision?.action === 'retire'
                ? 'withdrawn'
                : 'historical, do not implement';
          return `V${e.revision?.number} (${status}) ${e.revision?.explanation ?? ''} ${e.revision?.action === 'retire' ? '' : e.body.slice(0, 180)}`;
        });
      return [{ ...note, reason: 'history', body: lines.join('\n') }];
    }
  }
  const changes: MemoryEntry[] = [];
  for (const entry of entries) {
    const rev = entry.revision;
    if (!rev || (received.get(rev.id) ?? Infinity) >= rev.number) continue;
    if (rev.action === 'retire') {
      changes.push({
        ...entry,
        reason: 'changed',
        body: `V${rev.number}: This requirement was withdrawn. Disregard earlier instructions for it.`,
      });
    } else if (isActive(entry, now) && !entry.stale) {
      changes.push({ ...entry, reason: 'changed', body: `V${rev.number} supersedes previous versions. ${entry.body}` });
    }
  }
  return [...changes, ...normal.filter((e) => !changes.some((c) => c.file === e.file))].slice(0, 3);
}
