import type { MemoryEntry, RevisionDecision, RevisionRequest } from '@/common/types/memory';
import { listMemories, MemoryConflict, saveInQueue, serialize } from '../store';
import { dismiss, historyOf, proposalsFor } from './index';

/** Bind every decision to the revision the user actually inspected. */
export async function checkedNote(directory: string, request: RevisionRequest): Promise<MemoryEntry> {
  const note = (await listMemories(directory)).find((e) => e.file === request.file);
  if (
    !note ||
    !request.version ||
    note.version !== request.version ||
    (note.agentConversation && note.agentConversation !== request.conversationId)
  )
    throw new MemoryConflict();
  return note;
}

/** Restore content into a new version without broadening access or renewing an expired note. */
export async function decide(directory: string, request: RevisionDecision): Promise<MemoryEntry> {
  return serialize(directory, async () => {
    const note = await checkedNote(directory, request);
    const { action, explanation } = request;
    if (action === 'restore') {
      const previous = historyOf(directory, note).find((item) => item.revision?.number === request.number);
      if (!previous || ['pending', 'conflict', 'retire'].includes(previous.revision?.action ?? ''))
        throw new MemoryConflict();
      return saveInQueue(
        directory,
        {
          ...note,
          name: previous.name,
          description: previous.description,
          type: previous.type,
          body: previous.body,
          links: previous.links,
        },
        undefined,
        'manual',
        { action, restoredFrom: request.number, explanation }
      );
    }
    if (action === 'retire' && note.revision?.action !== 'retire')
      return saveInQueue(directory, note, undefined, 'manual', { action, explanation });
    if (action !== 'approve' && action !== 'reject') throw new MemoryConflict();
    if (!request.proposalId) {
      if (!['pending', 'conflict'].includes(note.revision?.action ?? '')) throw new MemoryConflict();
      return saveInQueue(directory, note, undefined, 'manual', {
        action: action === 'approve' ? 'approve' : 'retire',
        source: note.revision?.source,
        explanation: explanation || note.revision?.explanation,
      });
    }
    const proposal = proposalsFor(directory, [note]).find((p) => p.id === request.proposalId);
    if (!proposal) throw new MemoryConflict();
    if (action === 'reject') {
      if (!dismiss(directory, proposal)) throw new MemoryConflict();
      return note;
    }
    const retire = proposal.change === 'retire';
    return saveInQueue(
      directory,
      retire ? note : { ...note, name: proposal.name, description: proposal.description, body: proposal.body },
      undefined,
      'manual',
      {
        action: retire ? 'retire' : 'approve',
        source: proposal.source,
        explanation: explanation || proposal.explanation,
      }
    );
  });
}
