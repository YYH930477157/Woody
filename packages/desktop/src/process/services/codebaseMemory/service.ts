import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type {
  CodebaseMemoryConfig,
  CodebaseMemoryDirectoryItem,
  CodebaseMemoryFileSnippet,
  CodebaseMemoryInspection,
  CodebaseMemoryStatus,
  CodebaseMemorySymbolInspection,
  InspectionRange,
  ModuleCards,
  ModuleCardsRequest,
} from '@/common/types/codebaseMemory/types';
import type { ExpertPackManifest, ExpertPacksState } from '@/common/types/team/expertPack';
import type { ModuleExpertsFile, ModuleExpertsState } from '@/common/types/team/moduleExperts';
import { createExpertPacksStore } from './expertPacks';
import { createExpertsStore } from './experts';
import { createLensManager, type LensProject } from './lens';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';

export type CodebaseMemoryServiceOptions = {
  binaryPath: string;
  adapterPath: string;
  cacheRoot: string;
  skillPath: string;
  userPacksDir?: string;
  /** Leave an indexer open between queries instead of starting one for each. */
  keepIndexer?: boolean;
  openExternal?: (url: string) => Promise<void>;
  openPath?: (filePath: string) => Promise<string>;
};

export type CodebaseMemorySession = {
  enabled: boolean;
  transport?: { type: 'stdio'; command: string; args: string[]; env?: Record<string, string> };
  skillPath?: string;
};

export type CodebaseMemoryService = {
  get(repoPath: string): Promise<CodebaseMemoryStatus>;
  save(repoPath: string, config: CodebaseMemoryConfig): Promise<CodebaseMemoryStatus>;
  /** `language` is the panel's: files the first index creates use it. */
  start(repoPath: string, options?: { bypassPrecheck?: boolean; language?: string }): Promise<CodebaseMemoryStatus>;
  /** Add a folder the last index skipped by name to the project's .cbmignore, then index again. */
  include(repoPath: string, folder: string): Promise<CodebaseMemoryStatus>;
  /** Write .woody/architecture.md and the expert cards from the index, with headings in `language`. */
  architecture(repoPath: string, options?: { language?: string }): Promise<CodebaseMemoryStatus>;
  cancel(repoPath: string): Promise<CodebaseMemoryStatus>;
  session(repoPath: string): Promise<CodebaseMemorySession>;
  openLens(repoPath: string): Promise<CodebaseMemoryStatus>;
  /** The module experts saved in the project's `.woody/experts.json`, and its feature card ids. */
  experts(repoPath: string): Promise<ModuleExpertsState>;
  saveExperts(repoPath: string, file: ModuleExpertsFile): Promise<ModuleExpertsState>;
  /** Normalize a drifted `.woody/experts.json` back into valid v1 schema. */
  repairExperts(repoPath: string): Promise<ModuleExpertsState>;
  /** Remove `.woody/experts.json` so the user can rebuild experts cleanly. */
  resetExperts(repoPath: string): Promise<ModuleExpertsState>;
  /** Open `.woody/experts.json` in the system editor so the user can inspect or fix it. */
  openExpertsFile(repoPath: string): Promise<void>;
  /** Built-in, user-global, and project-local (`.woody/pack.json`) domain expert packs. */
  expertPacks(repoPath: string): Promise<ExpertPacksState>;
  saveExpertPack(repoPath: string, manifest: ExpertPackManifest): Promise<ExpertPacksState>;
  /** State of each expert's feature card, and the detected modules; can write missing briefs first. */
  moduleCards(repoPath: string, options?: ModuleCardsRequest): Promise<ModuleCards>;
  /** List project directories up to depth 3 with auto-exclusion hints for the exclusion config modal. */
  listDirs(repoPath: string): Promise<CodebaseMemoryDirectoryItem[]>;
  /** Full structured inspection payload for the native Architecture Workbench. */
  inspect(repoPath: string): Promise<CodebaseMemoryInspection>;
  /** Search indexed symbols and return callers, callees, and a source snippet. */
  inspectSymbol(repoPath: string, query: string): Promise<CodebaseMemorySymbolInspection>;
  /** Read a safe in-project source snippet with optional highlighted line ranges. */
  readFileSnippet(
    repoPath: string,
    relativePath: string,
    highlightRanges?: InspectionRange[]
  ): Promise<CodebaseMemoryFileSnippet>;
  dispose(): Promise<void>;
};

/** Load the same packaged runtime used by MCP so locking and config never diverge. */
export function createCodebaseMemoryService(options: CodebaseMemoryServiceOptions): CodebaseMemoryService {
  const load = createRequire(path.resolve(options.adapterPath));
  const shared = load('./runtime.cjs') as {
    createRuntime(
      options: CodebaseMemoryServiceOptions
    ): Omit<CodebaseMemoryService, 'openLens' | 'dispose'> & { dispose(): void };
    canonical(repoPath: string): string;
    identity(root: string, cacheRoot: string): LensProject;
    forgetKeptSettings(project: LensProject): void;
    terminateOwnedProcess(child: ChildProcessWithoutNullStreams): Promise<void>;
    findPowerShell(): string | undefined;
    looksLikeText(bytes: Buffer): boolean;
    readFileThroughPowerShellSync(executable: string, file: string): Buffer;
  };
  const runtime = shared.createRuntime(options);
  const powerShell = shared.findPowerShell();
  const experts = createExpertsStore({
    canonical: shared.canonical,
    looksLikeText: shared.looksLikeText,
    plainReader: powerShell ? (file) => shared.readFileThroughPowerShellSync(powerShell, file) : undefined,
  });
  const expertPacks = createExpertPacksStore({
    canonical: shared.canonical,
    looksLikeText: shared.looksLikeText,
    plainReader: powerShell ? (file) => shared.readFileThroughPowerShellSync(powerShell, file) : undefined,
    userPacksDir: options.userPacksDir,
  });
  const lenses = createLensManager({
    binaryPath: options.binaryPath,
    terminateProcess: shared.terminateOwnedProcess,
    validateProject: async (project) => {
      const status = await runtime.get(project.root);
      if (!status.config.enabled) throw new Error('Codebase memory is disabled for this project');
      if (status.phase !== 'succeeded')
        throw new Error('Initialize the project index successfully before opening Lens');
    },
    openExternal:
      options.openExternal ??
      (async () => {
        throw new Error('Browser launcher is unavailable');
      }),
  });
  const projectFor = (repoPath: string) => shared.identity(shared.canonical(repoPath), path.resolve(options.cacheRoot));
  return {
    ...runtime,
    async get(repoPath) {
      const status = await runtime.get(repoPath);
      if (!status.config.enabled) await lenses.stop(projectFor(repoPath).name);
      return status;
    },
    async save(repoPath, config) {
      const status = await runtime.save(repoPath, config);
      if (!status.config.enabled) await lenses.stop(projectFor(repoPath).name);
      return status;
    },
    async openLens(repoPath) {
      const status = await runtime.get(repoPath);
      if (!status.config.enabled) throw new Error('Codebase memory is disabled for this project');
      if (!status.available) throw new Error('Bundled codebase-memory executable is unavailable');
      if (status.phase !== 'succeeded')
        throw new Error('Initialize the project index successfully before opening Lens');
      const project = projectFor(repoPath);
      try {
        await lenses.open(project);
      } finally {
        // The visualization stored its page as switched on; the next kept indexer switches it off again.
        shared.forgetKeptSettings(project);
      }
      return runtime.get(repoPath);
    },
    async experts(repoPath) {
      return experts.read(repoPath);
    },
    async saveExperts(repoPath, file) {
      return experts.save(repoPath, file);
    },
    async repairExperts(repoPath) {
      return experts.repair(repoPath);
    },
    async resetExperts(repoPath) {
      return experts.reset(repoPath);
    },
    async openExpertsFile(repoPath) {
      const target = experts.filePath(repoPath);
      if (!fs.existsSync(target)) throw new Error('.woody/experts.json does not exist');
      if (!options.openPath) throw new Error('File launcher is unavailable');
      const failure = await options.openPath(target);
      if (failure) throw new Error(failure);
    },
    async expertPacks(repoPath) {
      return expertPacks.list(repoPath);
    },
    async saveExpertPack(repoPath, manifest) {
      return expertPacks.saveProjectPack(repoPath, manifest);
    },
    async dispose() {
      runtime.dispose();
      await lenses.dispose();
    },
  };
}
