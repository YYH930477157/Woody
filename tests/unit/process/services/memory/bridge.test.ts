import { expect, it } from 'vitest';
import { bridge, type BridgeEventEmitter } from '@/common/platform/bridge';
import { memory } from '@/common/adapter/memory';
import { MemoryConflict } from '@process/services/memory/store';

it('round trips history, rejected decisions and body-free change notifications through the IPC adapter', async () => {
  let channel: BridgeEventEmitter;
  bridge.adapter({
    on(emitter) {
      channel = emitter;
    },
    emit(name, data) {
      channel.emit(name, JSON.parse(JSON.stringify(data)));
    },
  });
  const ref = { workspace: 'workspace', file: 'test.md', version: 'a' };
  const offHistory = memory.history.provider(({ file }) => ({
    versions: [{ file, name: 'test', body: 'a', updatedAt: 1, description: '' }],
    modules: [],
    recipients: [],
  }));
  const offReview = memory.review.provider(() => {
    throw new MemoryConflict();
  });
  const events: unknown[] = [];
  const offChange = memory.changed.on((value) => events.push(value));
  try {
    expect((await memory.history.invoke(ref)).versions[0].file).toBe(ref.file);
    await expect(memory.review.invoke({ ...ref, action: 'retire' })).rejects.toThrow('memory.conflict');
    memory.changed.emit({ workspace: ref.workspace, recipients: ['chat'] });
    expect(events).toEqual([{ workspace: ref.workspace, recipients: ['chat'] }]);
  } finally {
    offHistory();
    offReview();
    offChange();
    bridge.adapter({ on: () => {}, emit: () => {} });
  }
});
