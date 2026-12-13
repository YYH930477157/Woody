import { randomUUID } from 'node:crypto';
import type { MemoryDistillResult, MemoryEntry, RevisionInfo } from '@/common/types/memory';
import type { DistilledMemory } from '../distill';
import { MemoryConflict, saveMemory } from '../store';
import { suggest } from './index';

const hypothetical =
  /[?？]|如果|假如|能否|是否|可否|能不能|要不要|考虑|可能|讨论|暂不|先不|不确定|不再考虑|之前|原来|曾经|[别未不没](?:要|用|能|想|有|打算|再|会|允许)?(?:改|调整|确认|取消|变更|废弃|决定|设为|新增|撤销)|\b(?:if|maybe|could|would|should|discuss|consider|not|never|don't|didn't|previously)\b/i;
const decision =
  /改[成为到回]|调整|变更|确定|确认|决定|恢复|改用|设为|新增|增加|补充|要求|按.{1,40}执行|\b(?:change|replace|switch|set|confirm(?:ed)?|decide[ds]?|restore|add|must|use)\b/i;
const cancellation = /取消|废弃|作废|撤销|不再需要|\b(?:cancel|retire|remove|withdraw|deprecate)\b/i;
const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, '');
const numbers = (text: string) => text.match(/\d+(?:\.\d+)?/g) ?? [];

/** Keep the original scope and never let an ambiguous rewrite replace the last confirmed decision. */
export async function applyExtraction(
  directory: string,
  source: string,
  userText: string,
  items: DistilledMemory[],
  entries: MemoryEntry[],
  complete: Set<string>,
  now: number,
  onSave: (note: MemoryEntry) => void,
  messageId?: string
): Promise<MemoryDistillResult> {
  const result: MemoryDistillResult = { added: 0, updated: 0 };
  const conflict = () => {
    result.conflicts = (result.conflicts ?? 0) + 1;
  };
  const proposed = () => {
    result.proposed = (result.proposed ?? 0) + 1;
  };
  const handled = new Set<string>();
  for (const item of items) {
    const { action, slug, evidence, explanation, ...input } = item;
    const named = entries.filter((e) => normalize(e.name) === normalize(input.name) && e.type === input.type);
    const same = entries.find((e) => e.file === input.file) ?? named[0];
    if (named.some((entry) => entry.file !== same?.file)) {
      conflict();
      continue;
    }
    const key = same?.file ?? normalize(input.name);
    if (handled.has(key)) continue;
    handled.add(key);
    const retire = action === 'retire';
    if (!retire && same && normalize(same.body) === normalize(input.body)) continue;
    const question = hypothetical.test(userText);
    const quoted = evidence && userText.includes(evidence);
    const supported = new Set([...numbers(same?.body ?? ''), ...numbers(userText)]);
    const grounded = numbers(input.body).every((value) => supported.has(value));
    const explicit = quoted && (retire ? cancellation : decision).test(evidence) && !question && (retire || grounded);
    const kind =
      action === 'conflict' || (same && action === 'add')
        ? 'conflict'
        : action === 'pending' || question || (!same && (!quoted || !grounded))
          ? 'pending'
          : undefined;
    if (
      same &&
      (!complete.has(same.file) || same.origin !== 'distilled' || !explicit || kind || same.type !== input.type)
    ) {
      if (!same.version || !complete.has(same.file)) {
        conflict();
        continue;
      }
      if (same.origin !== 'distilled' || !kind) conflict();
      if (
        suggest(directory, {
          id: randomUUID(),
          file: same.file,
          version: same.version,
          kind: kind ?? 'conflict',
          change: retire ? 'retire' : action === 'merge' ? 'merge' : 'edit',
          name: input.name,
          description: input.description,
          body: input.body,
          source,
          messageId,
          createdAt: now,
          explanation,
        })
      )
        proposed();
      continue;
    }
    const next: RevisionInfo['action'] = same
      ? retire
        ? 'retire'
        : action === 'merge'
          ? 'merge'
          : 'edit'
      : (kind ?? 'create');
    try {
      // eslint-disable-next-line no-await-in-loop
      const saved = await saveMemory(
        directory,
        retire && same
          ? same
          : {
              ...input,
              file: same?.file,
              version: same?.version,
              links: same?.links,
              expiresAt: same?.expiresAt,
              shareTeam: same?.shareTeam,
            },
        slug,
        'distilled',
        { source, explanation, action: next }
      );
      if (next === 'retire') result.retired = (result.retired ?? 0) + 1;
      else if (next === 'pending' || next === 'conflict') proposed();
      else if (same) result.updated++;
      else result.added++;
      onSave(saved);
    } catch (error) {
      if (!(error instanceof MemoryConflict)) throw error;
      conflict();
    }
  }
  return result;
}
