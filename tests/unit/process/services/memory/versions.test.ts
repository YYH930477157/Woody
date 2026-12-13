import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isActive, listMemories, saveMemory } from '@process/services/memory/store';
import {
  historyOf,
  proposalsFor,
  suggest,
  recordDelivery,
  recipientsFor,
  deliveriesFor,
} from '@process/services/memory/versions';
import { decide } from '@process/services/memory/versions/decisions';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woody-versions-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
const initial = { name: 'Freeze', description: 'billing', body: '15 min', type: 'project' as const };
const ref = (note: { file: string; version?: string }) => ({ workspace: dir, file: note.file, version: note.version! });
describe('requirement history', () => {
  it('archives a legacy Markdown note as V1 and does not renew an expired note on restore', async () => {
    fs.writeFileSync(path.join(dir, 'freeze.md'), '---\nname: Freeze\n---\n\n15 min\n');
    const [legacy] = await listMemories(dir);
    const expired = await saveMemory(dir, { ...legacy, body: '30 min', expiresAt: 1 });
    expect(expired.revision?.number).toBe(2);
    const restored = await decide(dir, { ...ref(expired), action: 'restore', number: 1 });
    expect(restored).toMatchObject({ body: '15 min', expiresAt: 1, revision: { number: 3 } });
    expect(isActive(restored, Date.now())).toBe(false);
  });
  it('retains the original text and the external edit when the user next saves in the panel', async () => {
    const a = await saveMemory(dir, initial, undefined, 'distilled');
    fs.appendFileSync(path.join(dir, a.file), 'edited outside');
    const [edited] = await listMemories(dir);
    expect(edited).toMatchObject({ origin: 'manual', revision: { action: 'edit', number: 2 } });
    expect(historyOf(dir, edited)[0].body).toBe(initial.body);
    const next = await saveMemory(dir, { ...edited, body: '30 min' });
    expect(next.revision?.number).toBe(3);
    expect(historyOf(dir, next).map((e) => e.body)).toEqual(['15 min\nedited outside', '15 min']);
  });
  it('serializes opposite decisions and prevents rejected suggestions from the same message returning', async () => {
    const a = await saveMemory(dir, initial);
    const p = {
      ...initial,
      file: a.file,
      version: a.version!,
      id: 'p',
      body: '20 min',
      source: 'c',
      kind: 'pending' as const,
      change: 'edit' as const,
      createdAt: 1,
      messageId: 'm',
    };
    suggest(dir, p);
    const requests = await Promise.allSettled(
      (['reject', 'approve'] as const).map((action) => decide(dir, { ...ref(a), action, proposalId: p.id }))
    );
    expect(requests.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(suggest(dir, { ...p, id: 'replay' })).toBe(false);
    expect(suggest(dir, { ...p, id: 'fresh', messageId: 'next' })).toBe(true);
    expect((await listMemories(dir))[0].body).toBe(initial.body);
  });
  it('prevents duplicate active requirements from concurrent automatic extractions', async () => {
    const changes = await Promise.allSettled(['one', 'two'].map((slug) => saveMemory(dir, initial, slug, 'distilled')));
    expect(changes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await listMemories(dir)).toHaveLength(1);
  });
  it('preserves A, B and retirement when restoring A as a new version', async () => {
    const a = await saveMemory(dir, initial);
    const b = await saveMemory(dir, { ...a, body: '30 min', explanation: 'Customer change' });
    expect(historyOf(dir, b).map((v) => v.body)).toEqual(['15 min']);
    const retired = await decide(dir, { ...ref(b), action: 'retire' });
    expect(isActive(retired, Date.now())).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8')).not.toContain('Freeze');
    const restored = await decide(dir, { ...ref(retired), action: 'restore', number: 1 });
    expect(restored.revision).toMatchObject({ number: 4, restoredFrom: 1, id: a.revision?.id });
    const [current] = await listMemories(dir);
    expect(current.body).toBe('15 min');
    expect(historyOf(dir, current).map((v) => v.revision?.action)).toEqual(['retire', 'edit', 'create']);
    expect(historyOf(dir, current)[1].revision?.explanation).toBe('Customer change');
    await expect(decide(dir, { ...ref(b), action: 'restore', number: 1 })).rejects.toThrow('memory.conflict');
  });
  it('isolates private history and refuses stale or wrong-audience decisions', async () => {
    const a = await saveMemory(dir, { ...initial, agentConversation: 'me' });
    await expect(decide(dir, { ...ref(a), conversationId: 'other', action: 'retire' })).rejects.toThrow(
      'memory.conflict'
    );
    const b = await saveMemory(dir, { ...a, body: 'shared', agentConversation: undefined, shareTeam: true });
    expect(historyOf(dir, b)).toEqual([]);
    await expect(decide(dir, { ...ref(b), action: 'restore', number: 1 })).rejects.toThrow('memory.conflict');
    const changes = await Promise.allSettled([
      saveMemory(dir, { ...b, body: 'x' }),
      saveMemory(dir, { ...b, body: 'y' }),
    ]);
    expect(changes.filter((v) => v.status === 'fulfilled')).toHaveLength(1);
  });
  it('keeps proposals out of the active file, rejects duplicates and accepts one exactly once', async () => {
    const a = await saveMemory(dir, initial);
    const p = {
      ...initial,
      file: a.file,
      version: a.version!,
      id: 'one',
      body: '30 min',
      source: 'c',
      kind: 'pending' as const,
      change: 'edit' as const,
      createdAt: 1,
    };
    expect(suggest(dir, p)).toBe(true);
    expect(suggest(dir, { ...p, id: 'two' })).toBe(false);
    expect((await listMemories(dir))[0].body).toBe(initial.body);
    await decide(dir, { ...ref(a), action: 'reject', proposalId: 'one' });
    expect(proposalsFor(dir, [a])).toEqual([]);
    suggest(dir, p);
    const b = await decide(dir, { ...ref(a), action: 'approve', proposalId: 'one' });
    expect(b.body).toBe('30 min');
    expect(b.revision).toMatchObject({ number: 2, action: 'approve', source: 'c' });
    expect(proposalsFor(dir, [b])).toEqual([]);
    await expect(decide(dir, { ...ref(a), action: 'approve', proposalId: 'one' })).rejects.toThrow('memory.conflict');
  });
  it('tracks only recipients of older versions even when receipts arrive late', async () => {
    const a = await saveMemory(dir, initial);
    const b = await saveMemory(dir, { ...a, body: '30 min' });
    recordDelivery(dir, 'first', [a.revision!]);
    recordDelivery(dir, 'second', [b.revision!]);
    recordDelivery(dir, 'second', [a.revision!]);
    expect(recipientsFor(dir, b.revision!)).toEqual([{ conversationId: 'first', number: 1 }]);
    expect(deliveriesFor(dir, 'second').get(a.revision!.id)).toBe(2);
  });
});
