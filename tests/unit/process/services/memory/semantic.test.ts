import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createSemanticIndex } from '@process/services/memory/semantic';
import type { MemoryEntry } from '@/common/types/memory';

const url = process.env.AION_MEMORY_TEST_QDRANT;
describe('Mem0 project index', () => {
  it('requires an explicit embedding model', async () => {
    const index = createSemanticIndex(async () => null);
    await expect(index.sync('w', [])).rejects.toThrow('memory.noEmbedding');
  });
  it.runIf(url)(
    'persists real Qdrant records across clients, isolates projects and rejects obsolete revisions',
    async () => {
      const server = createServer(async (req, res) => {
        let raw = '';
        for await (const part of req) raw += part;
        if (req.url !== '/v1/embeddings') {
          res.writeHead(404).end();
          return;
        }
        const { input } = JSON.parse(raw);
        const data = [input].flat().map((text: string, index) => ({
          index,
          object: 'embedding',
          embedding: /串口|UART/.test(text) ? [1, 0, 0, 0] : [0, 1, 0, 0],
        }));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data }));
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      try {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Missing port');
        const model = { model: 'fixture', base_url: 'http://127.0.0.1:' + address.port + '/v1', api_key: 'local' };
        const create = () => createSemanticIndex(async () => model, { AION_MEMORY_QDRANT_URL: url });
        const index = create();
        const a = randomUUID() + '/商城';
        const b = randomUUID() + '/财务';
        const note: MemoryEntry = {
          name: 'UART',
          body: '中断约束',
          file: 'uart.md',
          description: '',
          updatedAt: 1,
          version: 'v1',
        };
        await index.sync(a, [note]);
        await index.sync(a, [note]);
        expect((await create().search(a, '串口', [note])).has('uart.md')).toBe(true);
        expect((await index.search(b, '串口', [note])).size).toBe(0);
        const changed = { ...note, version: 'v2' };
        expect((await index.search(a, '串口', [changed])).size).toBe(0);
        await index.sync(a, [changed]);
        expect((await index.search(a, '串口', [changed])).size).toBe(1);
        await index.sync(a, []);
        expect((await index.search(a, '串口', [changed])).size).toBe(0);
      } finally {
        server.closeAllConnections();
        server.close();
      }
    },
    30000
  );
});
