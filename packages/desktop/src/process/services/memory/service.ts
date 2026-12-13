import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  MemoryDistillResult,
  MemoryEntry,
  MemoryImportResult,
  MemoryInput,
  MemoryProject,
  MemoryRecall,
  MemorySettings,
  MemoryHistory,
  RevisionDecision,
  RevisionInfo,
  RevisionRequest,
} from '@/common/types/memory';
import { distillPrompt, parseDistilled } from './distill';
import { HiddenTurnError, latestUserMessage, startHiddenTurn, type HiddenTurn, type Request } from './hiddenTurn';
import { linkedNotes, impactedModules, type CodeStatus } from './bindings';
import type { SemanticIndex } from './semantic';
import { legacyMemoryDirectory, memoryDirectory } from './paths';
import { candidates, recallBlock, selectRecall, withReason } from './search';
import { MemoryConflict, isActive, listMemories, removeMemory, saveMemory } from './store';
import { deliveriesFor, historyOf, proposalsFor, recipientsFor, recordDelivery } from './versions';
import { checkedNote, decide } from './versions/decisions';
import { applyExtraction } from './versions/extraction';
import { selectVersions } from './versions/recall';

export type MemoryServiceOptions = {
  request: Request;
  semantic?: SemanticIndex;
  codeStatus?: CodeStatus;
  onChange?: (event: { workspace: string; recipients: string[] }) => void;
  /** The platform config folder aionrs uses (Electron's `appData`). */
  appData: string;
  /** Woody's own JSON state: settings and which conversations were distilled. */
  statePath: string;
  trash: (target: string) => Promise<void>;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  /** A conversation is distilled once it has been quiet this long. */
  idleMs?: number;
  intervalMs?: number;
  timeoutMs?: number;
};

type State = {
  version: 1;
  /** Conversations last changed before Woody first ran this are never distilled on their own. */
  baseline: number;
  settings: MemorySettings;
  conversations: Record<string, { distilledAt: number }>;
};

type ConversationRow = {
  id: string;
  type?: string;
  source?: string | null;
  modified_at?: number;
  extra?: Record<string, unknown>;
};

const DEFAULT_SETTINGS: MemorySettings = { autoDistill: true, autoRecall: true };

/** Only the user's own aionrs chats in a workspace: not channels, cron jobs or team members. */
function workspaceOf(row: ConversationRow): string | undefined {
  if (row.type !== 'aionrs') return undefined;
  if (row.source && row.source !== 'aionui') return undefined;
  const extra = row.extra ?? {};
  if (extra.cron_job_id || extra.cronJobId || extra.team_id || extra.teamId) return undefined;
  return typeof extra.workspace === 'string' && extra.workspace.trim() ? extra.workspace : undefined;
}

function pendingLegacy(entries: MemoryEntry[], old: MemoryEntry[]): MemoryEntry[] {
  return old.filter((item) => !entries.some((e) => e.name === item.name && e.body === item.body));
}

export function createMemoryService(options: MemoryServiceOptions) {
  const {
    request,
    appData,
    statePath,
    trash,
    env = process.env,
    now = () => Date.now(),
    wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    idleMs = 5 * 60_000,
    intervalMs = 60_000,
    timeoutMs = 10 * 60_000,
  } = options;
  let state: State | undefined;
  const running = new Map<string, HiddenTurn>();
  const given = new Map<string, Set<string>>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let ticking = false;
  let savingState: Promise<void> = Promise.resolve();

  const receipts = new Map<
    string,
    { conversationId: string; keys: string[]; expires: number; directory: string; revisions: RevisionInfo[] }
  >();
  function acknowledge(conversationId: string, receipt: string): void {
    const data = receipts.get(receipt);
    if (!data || data.conversationId !== conversationId) return;
    receipts.delete(receipt);
    if (data.expires < now()) return;
    recordDelivery(data.directory, conversationId, data.revisions);
    const seen = given.get(conversationId) ?? new Set<string>();
    for (const key of data.keys) seen.add(key);
    given.set(conversationId, seen);
  }
  async function scoresFor(workspace: string, text: string, entries: MemoryEntry[]): Promise<Map<string, number>> {
    if (!entries.length || !options.semantic || !(await loadState()).settings.semantic) return new Map();
    const directory = directoryFor(workspace);
    if (!statuses.has(directory) && !syncing.has(directory)) void refresh(workspace);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        options.semantic.search(workspace, text, entries),
        new Promise<Map<string, number>>((resolve) => {
          timeout = setTimeout(() => resolve(new Map()), 1200);
        }),
      ]);
    } catch {
      if (statuses.get(directory) !== 'noEmbedding') statuses.set(directory, 'offline');
      return new Map();
    } finally {
      clearTimeout(timeout);
    }
  }

  function saveState(): Promise<void> {
    const write = async (): Promise<void> => {
      if (!state) return;
      await fs.mkdir(path.dirname(statePath), { recursive: true });
      const temp = `${statePath}.${process.pid}.${randomUUID()}.tmp`;
      await fs.writeFile(temp, JSON.stringify(state, null, 2), 'utf8');
      await fs.rename(temp, statePath);
    };
    const next = savingState.then(write);
    savingState = next.catch((): void => {});
    return next;
  }
  let loadingState: Promise<State> | undefined;
  function loadState(): Promise<State> {
    loadingState ??= readState().finally(() => {
      loadingState = undefined;
    });
    return loadingState;
  }
  async function readState(): Promise<State> {
    if (state) return state;
    try {
      const saved = JSON.parse(await fs.readFile(statePath, 'utf8')) as Partial<State>;
      state = {
        version: 1,
        baseline: typeof saved.baseline === 'number' ? saved.baseline : now(),
        settings: { ...DEFAULT_SETTINGS, ...saved.settings },
        conversations: saved.conversations ?? {},
      };
    } catch {
      // First run: everything that happened before now is left alone.
      state = { version: 1, baseline: now(), settings: { ...DEFAULT_SETTINGS }, conversations: {} };
      await saveState();
    }
    return state;
  }

  const directoryFor = (workspace: string) => memoryDirectory(workspace, appData, env);

  async function conversationWorkspace(conversationId: string): Promise<string | undefined> {
    const row = await request<ConversationRow>('GET', `/api/conversations/${encodeURIComponent(conversationId)}`);
    return workspaceOf(row);
  }

  const statuses = new Map<string, MemoryProject['semantic']>();
  const syncing = new Map<string, Promise<void>>();
  function refresh(workspace: string): Promise<void> {
    const directory = directoryFor(workspace);
    const previous = syncing.get(directory);
    const job = (previous ?? Promise.resolve())
      .then(async () => {
        if (!(await loadState()).settings.semantic || !options.semantic) return;
        statuses.set(directory, 'syncing');
        await options.semantic.sync(
          workspace,
          (await listMemories(directory)).filter((e) => isActive(e, now()))
        );
        if ((await loadState()).settings.semantic) statuses.set(directory, 'ready');
      })
      .catch((err: unknown) => {
        statuses.set(
          directory,
          err instanceof Error && err.message === 'memory.noEmbedding' ? 'noEmbedding' : 'offline'
        );
      })
      .finally(() => {
        if (syncing.get(directory) === job) syncing.delete(directory);
      });
    syncing.set(directory, job);
    return job;
  }
  async function visibleNotes(directory: string, conversationId?: string, team = false) {
    return (await listMemories(directory)).filter((note) =>
      note.agentConversation ? note.agentConversation === conversationId : !team || note.shareTeam
    );
  }
  function attachProposals(directory: string, entries: MemoryEntry[]) {
    for (const proposal of proposalsFor(directory, entries)) {
      const note = entries.find((e) => e.file === proposal.file);
      if (note) (note.proposals ??= []).push(proposal);
    }
    return entries;
  }
  function changed(workspace: string, note: MemoryEntry) {
    const rev = note.revision;
    if (!rev || !options.onChange) return;
    const recipients = note.shareTeam ? recipientsFor(directoryFor(workspace), rev).map((r) => r.conversationId) : [];
    options.onChange({ workspace, recipients });
  }
  async function history(params: RevisionRequest): Promise<MemoryHistory> {
    const directory = directoryFor(params.workspace);
    const note = await checkedNote(directory, params);
    const previous = note.shareTeam && note.revision ? recipientsFor(directory, note.revision) : [];
    const recipients = await Promise.all(
      previous.map(async (item) => {
        const row = await request<{ name?: string; runtime?: { is_processing?: boolean } }>(
          'GET',
          `/api/conversations/${encodeURIComponent(item.conversationId)}`
        ).catch((): undefined => undefined);
        return {
          conversationId: item.conversationId,
          number: item.number,
          label: row?.name,
          running: row?.runtime?.is_processing,
        };
      })
    );
    return {
      versions: [note, ...historyOf(directory, note)],
      recipients,
      modules: await impactedModules(note, params.workspace, options.codeStatus),
    };
  }
  async function review(params: RevisionDecision) {
    const note = await decide(directoryFor(params.workspace), params);
    if (note.version !== params.version) {
      changed(params.workspace, note);
      void refresh(params.workspace);
    } else options.onChange?.({ workspace: params.workspace, recipients: [] });
    return note;
  }
  async function list(workspace: string, conversationId?: string): Promise<MemoryProject> {
    const directory = directoryFor(workspace);
    const [entries, old, current] = await Promise.all([
      visibleNotes(directory, conversationId),
      listMemories(legacyMemoryDirectory(workspace, appData, env)).catch((): MemoryEntry[] => []),
      loadState(),
    ]);
    const legacy = pendingLegacy(entries, old).map(({ name, file, version }) => ({ name, file, version }));
    if (current.settings.semantic && !statuses.has(directory) && !syncing.has(directory)) void refresh(workspace);
    return {
      workspace,
      directory,
      entries: attachProposals(directory, await linkedNotes(entries, workspace, '', options.codeStatus)),
      legacy,
      semantic: current.settings.semantic ? (statuses.get(directory) ?? 'syncing') : undefined,
    };
  }
  async function importLegacy(workspace: string, file: string, version: string) {
    const old = await listMemories(legacyMemoryDirectory(workspace, appData, env));
    const entry = old.find((item) => item.file === file && item.version === version);
    if (!entry) throw new MemoryConflict();
    const { name, description, type, body } = entry;
    await saveMemory(directoryFor(workspace), { name, description, type, body }, file.slice(0, -3), 'imported');
    void refresh(workspace);
  }
  async function importAllLegacy(workspace: string): Promise<MemoryImportResult> {
    const directory = directoryFor(workspace);
    const [entries, old] = await Promise.all([
      visibleNotes(directory),
      listMemories(legacyMemoryDirectory(workspace, appData, env)).catch((): MemoryEntry[] => []),
    ]);
    const pending = pendingLegacy(entries, old);
    let imported = 0;
    let skipped = 0;
    try {
      for (const entry of pending) {
        const { name, description, type, body, file } = entry;
        try {
          // eslint-disable-next-line no-await-in-loop
          await saveMemory(directory, { name, description, type, body }, file.slice(0, -3), 'imported');
          imported++;
        } catch (error) {
          if (error instanceof MemoryConflict) skipped++;
          else throw error;
        }
      }
    } finally {
      if (imported > 0) void refresh(workspace);
    }
    return { imported, skipped };
  }

  async function search(workspace: string, query: string, conversationId?: string): Promise<MemoryEntry[]> {
    const entries = await linkedNotes(
      await visibleNotes(directoryFor(workspace), conversationId),
      workspace,
      query,
      options.codeStatus
    );
    attachProposals(directoryFor(workspace), entries);
    if (!query.trim()) return entries;
    const scores = await scoresFor(
      workspace,
      query,
      entries.filter((e) => isActive(e, now()))
    );
    return candidates(entries, query, scores, false, now()).map(withReason);
  }

  const save = async (workspace: string, input: MemoryInput): Promise<MemoryEntry> => {
    const saved = await saveMemory(directoryFor(workspace), input);
    changed(workspace, saved);
    void refresh(workspace);
    return saved;
  };
  const remove = async (workspace: string, file: string, version?: string): Promise<void> => {
    await removeMemory(directoryFor(workspace), file, trash, version);
    void refresh(workspace);
  };

  async function distill(conversationId: string): Promise<MemoryDistillResult> {
    const current = await loadState();
    if (running.has(conversationId)) throw new Error('Memories are already being distilled from this conversation');
    const workspace = await conversationWorkspace(conversationId);
    if (!workspace) throw new Error('Only aionrs conversations with a workspace keep memories');
    const directory = directoryFor(workspace);
    const { text: userText, id: messageId } = await latestUserMessage(request, conversationId);
    const notes = await linkedNotes(await visibleNotes(directory), workspace, userText, options.codeStatus);
    const active = notes.filter((e) => isActive(e, now()) && !e.stale);
    const scores = userText ? await scoresFor(workspace, userText, active) : new Map<string, number>();
    const entries = active.toSorted((a, b) => (scores.get(b.file) ?? 0) - (scores.get(a.file) ?? 0));
    const index = entries.map((e) => '- [' + e.name + '](' + e.file + ') — ' + e.description).join('\n');
    if (running.has(conversationId)) throw new HiddenTurnError('busy');
    const editableFiles = new Set<string>();
    let editable = '';
    for (const entry of entries) {
      const line = JSON.stringify([entry.file, entry.body, entry.origin ?? 'manual']) + '\n';
      if (editable.length + line.length > 10000) continue;
      editable += line;
      editableFiles.add(entry.file);
    }
    const turn = startHiddenTurn(request, conversationId, distillPrompt(index, editable), { wait, timeoutMs, now });
    running.set(conversationId, turn);
    try {
      const answer = await turn.answer;
      const memories = parseDistilled(answer, new Set(entries.map((entry) => entry.file)));
      const result = await applyExtraction(
        directory,
        conversationId,
        userText,
        memories,
        entries,
        editableFiles,
        now(),
        (note) => changed(workspace, note),
        messageId
      );
      if (result.proposed) options.onChange?.({ workspace, recipients: [] });
      if (result.added || result.updated || result.retired) void refresh(workspace);
      return result;
    } finally {
      running.delete(conversationId);
      // The hidden turn itself changed the conversation; only later activity counts as new.
      const row = await request<ConversationRow>(
        'GET',
        `/api/conversations/${encodeURIComponent(conversationId)}`
      ).catch((): undefined => undefined);
      current.conversations[conversationId] = { distilledAt: row?.modified_at ?? now() };
      await saveState().catch((): void => {});
    }
  }

  async function recall(conversationId: string, text: string, team = false): Promise<MemoryRecall> {
    // The user is writing: a distill running in this conversation gives way.
    const turn = running.get(conversationId);
    if (turn) await turn.cancel();
    const current = await loadState();
    if (!current.settings.autoRecall || !text.trim()) return { block: '', names: [] };
    try {
      const row = team
        ? await request<ConversationRow>('GET', '/api/conversations/' + encodeURIComponent(conversationId))
        : undefined;
      const workspace = team
        ? row?.type === 'aionrs' &&
          typeof row.extra?.workspace === 'string' &&
          !row.extra.cron_job_id &&
          !row.extra.cronJobId
          ? row.extra.workspace
          : undefined
        : await conversationWorkspace(conversationId);
      if (!workspace) return { block: '', names: [] };
      const directory = directoryFor(workspace);
      const visible = await visibleNotes(directory, conversationId, team);
      const entries = await linkedNotes(visible, workspace, text, options.codeStatus);
      const seen = given.get(conversationId);
      const identity = (entry: MemoryEntry) => JSON.stringify([directory, entry.file, entry.version, entry.updatedAt]);
      const ignored = new Set(entries.filter((e) => seen?.has(identity(e))).map((e) => e.file));
      const eligible = entries.filter((e) => isActive(e, now()) && !e.stale);
      const scores = await scoresFor(workspace, text, eligible);
      const normal = selectRecall(eligible, text, ignored, scores, now());
      const chosen = selectVersions(
        directory,
        entries,
        normal,
        text,
        scores,
        deliveriesFor(directory, conversationId),
        now()
      );
      if (!chosen.length) return { block: '', names: [] };
      for (const [key, data] of receipts) if (data.expires <= now()) receipts.delete(key);
      const receipt = randomUUID();
      const delivered = chosen.filter((e) => e.reason !== 'history');
      receipts.set(receipt, {
        conversationId,
        keys: delivered.map(identity),
        expires: now() + 120000,
        directory,
        revisions: delivered.flatMap((e) => (e.revision ? [e.revision] : [])),
      });
      return { block: recallBlock(chosen, text.length), names: chosen.map((entry) => entry.name), receipt };
    } catch {
      // Memory is a help, never a reason a message cannot be sent.
      return { block: '', names: [] };
    }
  }

  /** One scheduler step: distill the most recent conversation that has gone quiet. */
  async function tick(): Promise<void> {
    if (ticking || running.size) return;
    ticking = true;
    try {
      const current = await loadState();
      if (!current.settings.autoDistill) return;
      const page = await request<{ items?: ConversationRow[] }>('GET', '/api/conversations?limit=30');
      const candidate = (page.items ?? []).find((row) => {
        const modified = row.modified_at ?? 0;
        return (
          workspaceOf(row) !== undefined &&
          modified >= current.baseline &&
          now() - modified >= idleMs &&
          modified > (current.conversations[row.id]?.distilledAt ?? 0)
        );
      });
      if (!candidate) return;
      await distill(candidate.id).catch((error: unknown) => {
        // A busy conversation is tried again on a later tick; any other failure waits
        // for new activity, so a model that cannot answer in JSON is not asked every minute.
        if (error instanceof HiddenTurnError && (error.reason === 'busy' || error.reason === 'cancelled')) {
          delete current.conversations[candidate.id];
          void saveState().catch((): void => {});
        }
      });
    } catch {
      // The backend may be restarting; the next tick tries again.
    } finally {
      ticking = false;
    }
  }

  return {
    list,
    history,
    review,
    importLegacy,
    importAllLegacy,
    refresh,
    search,
    save,
    remove,
    distill,
    recall,
    acknowledge,
    tick,
    directoryFor,
    workspaceOf: conversationWorkspace,
    async getSettings(): Promise<MemorySettings> {
      return { ...(await loadState()).settings };
    },
    async setSettings(settings: MemorySettings): Promise<MemorySettings> {
      const current = await loadState();
      current.settings = {
        autoDistill: settings.autoDistill === true,
        autoRecall: settings.autoRecall === true,
        ...(settings.semantic === true ? { semantic: true } : {}),
      };
      if (!current.settings.semantic) statuses.clear();
      await saveState();
      return { ...current.settings };
    },
    start(): void {
      if (timer) return;
      timer = setInterval(() => void tick(), intervalMs);
      timer.unref?.();
    },
    async dispose(): Promise<void> {
      if (timer) clearInterval(timer);
      timer = undefined;
      await Promise.all([...running.values()].map((turn) => turn.cancel()));
    },
  };
}

export type MemoryService = ReturnType<typeof createMemoryService>;
