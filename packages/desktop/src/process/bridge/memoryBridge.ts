import fs from 'node:fs/promises';
import path from 'node:path';
import { app, shell } from 'electron';
import { httpRequest } from '@/common/adapter/httpBridge';
import { memory } from '@/common/adapter/memory';
import { createMemoryService } from '@process/services/memory/service';
import type { CodeStatus } from '@process/services/memory/bindings';
import { createSemanticIndex } from '@process/services/memory/semantic';
import { getDocLibrary, resolveEndpoint } from '@process/services/memory/docLibrary';
import { getTodoDir } from '@process/services/todo/todoStore';
import { onConfirmedQuit } from '@process/startup/quitCleanup';

/** The aionrs agent's per-project memories: panel, recall before sending, distill when quiet. */
export function initMemoryBridge(codeStatus?: CodeStatus): void {
  const service = createMemoryService({
    request: (method, requestPath, body) => httpRequest(method, requestPath, body),
    onChange: ({ workspace, recipients }) => memory.changed.emit({ workspace, recipients }),
    codeStatus,
    semantic: createSemanticIndex(async () => {
      const {
        AION_MEMORY_EMBEDDING_URL: base_url,
        AION_MEMORY_EMBEDDING_MODEL: model,
        AION_MEMORY_EMBEDDING_KEY: api_key,
      } = process.env;
      if (base_url && model) return { base_url, model, api_key: api_key || '' };
      const choice = getDocLibrary(path.join(getTodoDir(), 'doc-library.json')).config.get();
      return resolveEndpoint(choice, () => httpRequest('GET', '/api/providers'));
    }),
    appData: app.getPath('appData'),
    statePath: path.join(app.getPath('userData'), 'memory', 'state.json'),
    trash: (target) => shell.trashItem(target),
  });
  memory.list.provider(({ workspace, conversationId }) => service.list(workspace, conversationId));
  memory.history.provider((request) => service.history(request));
  memory.review.provider((request) => service.review(request));
  memory.search.provider(({ workspace, query, conversationId }) => service.search(workspace, query, conversationId));
  memory.save.provider(({ workspace, input }) => service.save(workspace, input));
  memory.remove.provider(({ workspace, file, version }) => service.remove(workspace, file, version));
  memory.importLegacy.provider(({ workspace, file, version }) => service.importLegacy(workspace, file, version));
  memory.importAllLegacy.provider(({ workspace }) => service.importAllLegacy(workspace));
  memory.refresh.provider(({ workspace }) => service.refresh(workspace));
  memory.openFolder.provider(async ({ workspace }) => {
    const directory = service.directoryFor(workspace);
    await fs.mkdir(directory, { recursive: true });
    const failure = await shell.openPath(directory);
    if (failure) throw new Error(failure);
  });
  memory.distill.provider(({ conversationId }) => service.distill(conversationId));
  memory.acknowledge.provider(({ conversationId, receipt }) => service.acknowledge(conversationId, receipt));
  memory.recall.provider(({ conversationId, text, team }) => service.recall(conversationId, text, team === true));
  memory.workspaceOf.provider(async ({ conversationId }) => (await service.workspaceOf(conversationId)) ?? null);
  memory.getSettings.provider(() => service.getSettings());
  memory.setSettings.provider((settings) => service.setSettings(settings));
  service.start();
  onConfirmedQuit(() =>
    service.dispose().catch((error: unknown) => {
      console.error('[Memory] Stopping the memory service failed', error);
    })
  );
}
