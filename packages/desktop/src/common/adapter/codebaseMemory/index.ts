import { bridge } from '@/common/platform/bridge';
import type {
  CodebaseMemoryConfig,
  CodebaseMemoryDirectoryItem,
  CodebaseMemoryFileSnippet,
  CodebaseMemoryInspection,
  CodebaseMemorySession,
  CodebaseMemoryStatus,
  CodebaseMemorySymbolInspection,
  InspectionRange,
  ModuleCards,
  ModuleCardsRequest,
} from '@/common/types/codebaseMemory/types';
import type { ExpertPackManifest, ExpertPacksState } from '@/common/types/team/expertPack';
import type { ModuleExpertsFile, ModuleExpertsState } from '@/common/types/team/moduleExperts';

type Reply<T> = { ok: true; value: T } | { ok: false; error: string };
type ProjectRequest = { repoPath: string };

/** Native events must return an error envelope, otherwise a thrown provider leaves the caller pending. */
function provider<T, P>(name: string) {
  const wire = bridge.buildProvider<Reply<T>, P>(name);
  return {
    provider(handler: (params: P) => T | Promise<T>) {
      return wire.provider((async (params: P): Promise<Reply<T>> => {
        try {
          return { ok: true, value: await handler(params) };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      }) as Parameters<typeof wire.provider>[0]);
    },
    async invoke(params: P): Promise<T> {
      const result = await (wire.invoke as (params: P) => Promise<Reply<T>>)(params);
      if (result.ok === false) throw new Error(result.error);
      return result.value;
    },
  };
}

export const codebaseMemory = {
  get: provider<CodebaseMemoryStatus, ProjectRequest>('codebase-memory.get'),
  save: provider<CodebaseMemoryStatus, ProjectRequest & { config: CodebaseMemoryConfig }>('codebase-memory.save'),
  start: provider<CodebaseMemoryStatus, ProjectRequest & { bypassPrecheck?: boolean; language?: string }>(
    'codebase-memory.start'
  ),
  include: provider<CodebaseMemoryStatus, ProjectRequest & { folder: string }>('codebase-memory.include'),
  architecture: provider<CodebaseMemoryStatus, ProjectRequest & { language?: string }>('codebase-memory.architecture'),
  cancel: provider<CodebaseMemoryStatus, ProjectRequest>('codebase-memory.cancel'),
  session: provider<CodebaseMemorySession, ProjectRequest>('codebase-memory.session'),
  openLens: provider<CodebaseMemoryStatus, ProjectRequest>('codebase-memory.open-lens'),
  experts: provider<ModuleExpertsState, ProjectRequest>('codebase-memory.experts'),
  saveExperts: provider<ModuleExpertsState, ProjectRequest & { file: ModuleExpertsFile }>(
    'codebase-memory.save-experts'
  ),
  repairExperts: provider<ModuleExpertsState, ProjectRequest>('codebase-memory.repair-experts'),
  resetExperts: provider<ModuleExpertsState, ProjectRequest>('codebase-memory.reset-experts'),
  openExpertsFile: provider<void, ProjectRequest>('codebase-memory.open-experts-file'),
  expertPacks: provider<ExpertPacksState, ProjectRequest>('codebase-memory.expert-packs'),
  saveExpertPack: provider<ExpertPacksState, ProjectRequest & { manifest: ExpertPackManifest }>(
    'codebase-memory.save-expert-pack'
  ),
  moduleCards: provider<ModuleCards, ProjectRequest & ModuleCardsRequest>('codebase-memory.module-cards'),
  listDirs: provider<CodebaseMemoryDirectoryItem[], ProjectRequest>('codebase-memory.list-dirs'),
  inspect: provider<CodebaseMemoryInspection, ProjectRequest>('codebase-memory.inspect'),
  inspectSymbol: provider<CodebaseMemorySymbolInspection, ProjectRequest & { query: string }>(
    'codebase-memory.inspect-symbol'
  ),
  readFileSnippet: provider<
    CodebaseMemoryFileSnippet,
    ProjectRequest & { relativePath: string; highlightRanges?: InspectionRange[] }
  >('codebase-memory.read-file-snippet'),
};
