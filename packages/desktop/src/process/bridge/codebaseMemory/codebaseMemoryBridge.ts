import { app, shell } from 'electron';
import path from 'node:path';
import { codebaseMemory } from '@/common/adapter/codebaseMemory';
import { createCodebaseMemoryService } from '@process/services/codebaseMemory/service';
import { resolveCodebaseMemoryResources } from '@process/services/codebaseMemory/resources';
import { onConfirmedQuit } from '@process/startup/quitCleanup';

export function initCodebaseMemoryBridge(): ReturnType<typeof createCodebaseMemoryService> {
  const service = createCodebaseMemoryService({
    ...resolveCodebaseMemoryResources({
      resourceRoot: app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources'),
      localAppData: process.platform === 'win32' ? process.env.LOCALAPPDATA : undefined,
      userData: app.getPath('userData'),
    }),
    userPacksDir: path.join(app.getPath('userData'), 'expert-packs'),
    keepIndexer: true,
    openExternal: (url) => shell.openExternal(url),
    openPath: (filePath) => shell.openPath(filePath),
  });
  codebaseMemory.get.provider(({ repoPath }) => service.get(repoPath));
  codebaseMemory.save.provider(({ repoPath, config }) => service.save(repoPath, config));
  codebaseMemory.start.provider(({ repoPath, bypassPrecheck, language }) =>
    service.start(repoPath, { bypassPrecheck: bypassPrecheck === true, language })
  );
  codebaseMemory.include.provider(({ repoPath, folder }) => service.include(repoPath, folder));
  codebaseMemory.architecture.provider(({ repoPath, language }) => service.architecture(repoPath, { language }));
  codebaseMemory.cancel.provider(({ repoPath }) => service.cancel(repoPath));
  codebaseMemory.session.provider(({ repoPath }) => service.session(repoPath));
  codebaseMemory.openLens.provider(({ repoPath }) => service.openLens(repoPath));
  codebaseMemory.experts.provider(({ repoPath }) => service.experts(repoPath));
  codebaseMemory.saveExperts.provider(({ repoPath, file }) => service.saveExperts(repoPath, file));
  codebaseMemory.repairExperts.provider(({ repoPath }) => service.repairExperts(repoPath));
  codebaseMemory.resetExperts.provider(({ repoPath }) => service.resetExperts(repoPath));
  codebaseMemory.openExpertsFile.provider(({ repoPath }) => service.openExpertsFile(repoPath));
  codebaseMemory.expertPacks.provider(({ repoPath }) => service.expertPacks(repoPath));
  codebaseMemory.saveExpertPack.provider(({ repoPath, manifest }) => service.saveExpertPack(repoPath, manifest));
  codebaseMemory.moduleCards.provider(({ repoPath, refresh, ids, language }) =>
    service.moduleCards(repoPath, { refresh: refresh === true, ids, language })
  );
  codebaseMemory.listDirs.provider(({ repoPath }) => service.listDirs(repoPath));
  codebaseMemory.inspect.provider(({ repoPath }) => service.inspect(repoPath));
  codebaseMemory.inspectSymbol.provider(({ repoPath, query }) => service.inspectSymbol(repoPath, query));
  codebaseMemory.readFileSnippet.provider(({ repoPath, relativePath, highlightRanges }) =>
    service.readFileSnippet(repoPath, relativePath, highlightRanges)
  );
  onConfirmedQuit(() =>
    service.dispose().catch((error: unknown) => {
      console.error('[CodebaseMemory] Lens shutdown failed', error);
    })
  );
  return service;
}
