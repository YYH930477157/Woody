import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ITeamQuestionChangedEvent, ITeamUserQuestion, TTeam } from '@/common/types/team/teamTypes';
import { useSiderTeamQuestions } from '@/renderer/components/layout/Sider/TeamTree/useSiderTeamQuestions';

type QuestionChangedHandler = (event: ITeamQuestionChangedEvent) => void;
type ReconnectedHandler = (event: { timestamp: number }) => void;

const bridgeMocks = vi.hoisted(() => {
  const handlers: Record<string, unknown> = {};
  const unsubscribes: Record<string, ReturnType<typeof vi.fn>> = {};
  const makeOn = (name: string) =>
    vi.fn((handler: unknown) => {
      handlers[name] = handler;
      const unsubscribe = vi.fn();
      unsubscribes[name] = unsubscribe;
      return unsubscribe;
    });

  return {
    handlers,
    unsubscribes,
    listQuestions: vi.fn(),
    on: {
      questionChanged: makeOn('questionChanged'),
      reconnected: makeOn('reconnected'),
    },
  };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      listQuestions: { invoke: bridgeMocks.listQuestions },
      questionChanged: { on: bridgeMocks.on.questionChanged },
    },
    realtime: {
      reconnected: { on: bridgeMocks.on.reconnected },
    },
  },
}));

const makeTeam = (id: string): TTeam => ({
  id,
  user_id: 'user-1',
  name: id,
  workspace: `/tmp/${id}`,
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-lead',
  assistants: [],
  created_at: 1,
  updated_at: 1,
});

const makeQuestion = (
  overrides: Partial<ITeamUserQuestion> & { id: string; team_id: string; slot_id: string }
): ITeamUserQuestion => ({
  conversation_id: `conv-${overrides.slot_id}`,
  questions: [{ question: 'Confirm requirement?', options: [{ label: 'Yes' }] }],
  created_at: 1,
  ...overrides,
});

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

const deferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const emitQuestionChanged = (event: ITeamQuestionChangedEvent) => {
  act(() => {
    (bridgeMocks.handlers.questionChanged as QuestionChangedHandler)(event);
  });
};

const emitReconnect = () => {
  act(() => {
    (bridgeMocks.handlers.reconnected as ReconnectedHandler)({ timestamp: Date.now() });
  });
};

describe('useSiderTeamQuestions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bridgeMocks.listQuestions.mockReset();
    bridgeMocks.listQuestions.mockResolvedValue([]);
    Object.keys(bridgeMocks.handlers).forEach((key) => delete bridgeMocks.handlers[key]);
    Object.keys(bridgeMocks.unsubscribes).forEach((key) => delete bridgeMocks.unsubscribes[key]);
  });

  it('loads open questions per team on mount and exposes slotIds and count', async () => {
    bridgeMocks.listQuestions.mockImplementation(async ({ team_id }: { team_id: string }) =>
      team_id === 'team-1'
        ? [
            makeQuestion({ id: 'q-1', team_id: 'team-1', slot_id: 'slot-lead' }),
            makeQuestion({ id: 'q-2', team_id: 'team-1', slot_id: 'slot-2' }),
          ]
        : []
    );

    const { result } = renderHook(() => useSiderTeamQuestions([makeTeam('team-1'), makeTeam('team-2')]));

    await waitFor(() => expect(result.current.getTeamQuestions('team-1').count).toBe(2));
    expect(result.current.getTeamQuestions('team-1').slotIds.has('slot-lead')).toBe(true);
    expect(result.current.getTeamQuestions('team-1').slotIds.has('slot-2')).toBe(true);
    expect(result.current.getTeamQuestions('team-2').count).toBe(0);
    expect(result.current.getTeamQuestions('team-2').slotIds.size).toBe(0);
  });

  it('reloads only the affected team when questionChanged fires', async () => {
    const { result } = renderHook(() => useSiderTeamQuestions([makeTeam('team-1'), makeTeam('team-2')]));
    await waitFor(() => expect(bridgeMocks.listQuestions).toHaveBeenCalledTimes(2));

    const asked = makeQuestion({ id: 'q-1', team_id: 'team-2', slot_id: 'slot-lead' });
    bridgeMocks.listQuestions.mockResolvedValueOnce([asked]);
    emitQuestionChanged({ team_id: 'team-2', question: asked, change: 'asked' });

    await waitFor(() => expect(result.current.getTeamQuestions('team-2').count).toBe(1));
    expect(bridgeMocks.listQuestions).toHaveBeenCalledTimes(3);
    expect(bridgeMocks.listQuestions).toHaveBeenLastCalledWith({ team_id: 'team-2' });
    expect(result.current.getTeamQuestions('team-2').slotIds.has('slot-lead')).toBe(true);

    bridgeMocks.listQuestions.mockResolvedValueOnce([]);
    emitQuestionChanged({ team_id: 'team-2', question: asked, change: 'answered' });
    await waitFor(() => expect(result.current.getTeamQuestions('team-2').count).toBe(0));
  });

  it('reloads all listed teams on realtime reconnect', async () => {
    const { result } = renderHook(() => useSiderTeamQuestions([makeTeam('team-1'), makeTeam('team-2')]));
    await waitFor(() => expect(bridgeMocks.listQuestions).toHaveBeenCalledTimes(2));

    bridgeMocks.listQuestions.mockImplementation(async ({ team_id }: { team_id: string }) => [
      makeQuestion({ id: `q-${team_id}`, team_id, slot_id: 'slot-lead' }),
    ]);

    emitReconnect();

    await waitFor(() => expect(result.current.getTeamQuestions('team-1').count).toBe(1));
    await waitFor(() => expect(result.current.getTeamQuestions('team-2').count).toBe(1));
    expect(bridgeMocks.listQuestions).toHaveBeenCalledTimes(4);
  });

  it('ignores stale responses, keeps state on failure, and cleans up on removal/unmount', async () => {
    const initialLoad = deferred<ITeamUserQuestion[]>();
    const reloadAfterEvent = deferred<ITeamUserQuestion[]>();
    bridgeMocks.listQuestions.mockReturnValueOnce(initialLoad.promise).mockReturnValueOnce(reloadAfterEvent.promise);

    const { result, rerender, unmount } = renderHook(({ teams }: { teams: TTeam[] }) => useSiderTeamQuestions(teams), {
      initialProps: { teams: [makeTeam('team-1')] },
    });
    await waitFor(() => expect(bridgeMocks.listQuestions).toHaveBeenCalledTimes(1));

    const q = makeQuestion({ id: 'q-1', team_id: 'team-1', slot_id: 'slot-lead' });
    emitQuestionChanged({ team_id: 'team-1', question: q, change: 'asked' });
    await waitFor(() => expect(bridgeMocks.listQuestions).toHaveBeenCalledTimes(2));

    await act(async () => reloadAfterEvent.resolve([q]));
    await act(async () => initialLoad.resolve([]));
    expect(result.current.getTeamQuestions('team-1').count).toBe(1);

    // Failed reload keeps last known questions; unknown team events are ignored.
    bridgeMocks.listQuestions.mockRejectedValueOnce(new Error('offline'));
    emitReconnect();
    await waitFor(() => expect(bridgeMocks.listQuestions).toHaveBeenCalledTimes(3));
    expect(result.current.getTeamQuestions('team-1').count).toBe(1);

    emitQuestionChanged({
      team_id: 'team-unknown',
      question: makeQuestion({ id: 'q-x', team_id: 'team-unknown', slot_id: 'slot-9' }),
      change: 'asked',
    });
    expect(bridgeMocks.listQuestions).toHaveBeenCalledTimes(3);

    rerender({ teams: [] });
    expect(result.current.getTeamQuestions('team-1').count).toBe(0);

    unmount();
    expect(Object.values(bridgeMocks.unsubscribes)).toHaveLength(2);
    expect(Object.values(bridgeMocks.unsubscribes).every((fn) => fn.mock.calls.length === 1)).toBe(true);
  });
});
