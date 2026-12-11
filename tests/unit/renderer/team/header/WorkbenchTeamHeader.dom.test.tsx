/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TChatConversation } from '@/common/config/storage';
import type { TTeam } from '@/common/types/team/teamTypes';

const { ensureSessionMock, layoutState, makeEventChannel, todoCounts } = vi.hoisted(() => {
  const makeChannel = () => ({
    on: vi.fn(() => vi.fn()),
  });
  return {
    ensureSessionMock: vi.fn(async () => undefined),
    layoutState: { isMobile: false },
    makeEventChannel: makeChannel,
    todoCounts: { open: 0, defects: 0, overdue: 0, handedOff: 0 },
  };
});

const sampleTeam: TTeam = {
  id: 'team-header-1',
  user_id: 'user-1',
  name: 'Alpha workbench',
  workspace: '/tmp/alpha',
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-lead',
  assistants: [
    {
      slot_id: 'slot-lead',
      conversation_id: 'conv-lead',
      role: 'leader',
      assistant_backend: 'claude',
      assistant_name: 'Lead',
      status: 'idle',
      context_reset: { supported: false, availability: 'leader_not_targetable' },
    },
    {
      slot_id: 'slot-worker',
      conversation_id: 'conv-worker',
      role: 'teammate',
      assistant_backend: 'claude',
      assistant_name: 'Worker',
      status: 'idle',
      context_reset: { supported: true, availability: 'ready' },
    },
  ],
  created_at: 1,
  updated_at: 1,
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: 'en-US' },
  }),
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: {
      ...actual.Message,
      success: vi.fn(),
      warning: vi.fn(),
      error: vi.fn(),
      useMessage: () => [null, null],
    },
  };
});

vi.mock('@/renderer/hooks/context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => layoutState,
}));

vi.mock('@/renderer/hooks/ui/useResizableSplit', () => ({
  useResizableSplit: () => ({
    splitRatio: 260,
    setSplitRatio: vi.fn(),
    createDragHandle: () => null,
  }),
}));

vi.mock('@/renderer/pages/conversation/hooks/useWorkspaceCollapse', () => ({
  useWorkspaceCollapse: () => ({
    rightSiderCollapsed: true,
    setRightSiderCollapsed: vi.fn(),
  }),
}));

vi.mock('@/renderer/pages/conversation/components/ConversationTitleMinimap', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/conversation/components/ChatLayout/MobileWorkspaceOverlay', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/conversation/components/ChatLayout/WorkspacePanelHeader', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/conversation/Preview', () => ({
  PreviewPanel: () => null,
  usePreviewContext: () => ({
    isOpen: false,
    isMaximized: false,
    closePreview: () => {},
    closePreviewIfScopeChanged: () => {},
  }),
}));

vi.mock('@/renderer/pages/conversation/Preview/context/PreviewContext', () => ({
  useOptionalPreviewContext: () => null,
  usePreviewContext: () => ({
    isOpen: false,
    isMaximized: false,
    openPreview: vi.fn(),
    closePreview: () => {},
    closePreviewIfScopeChanged: () => {},
  }),
}));

vi.mock('@/renderer/pages/conversation/Preview/hooks/useLocalFilePreview', () => ({
  useLocalFilePreview: () => vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      get: { invoke: vi.fn(async () => sampleTeam) },
      renameTeam: { invoke: vi.fn(async () => undefined) },
      addAgent: { invoke: vi.fn() },
      removeAgent: { invoke: vi.fn() },
      setLead: { invoke: vi.fn() },
      attachAgent: { invoke: vi.fn(async () => undefined) },
      getConfigOptions: { invoke: vi.fn(async () => ({ config_options: [] })) },
      resetAgentContext: { invoke: vi.fn() },
      pauseSlotWork: { invoke: vi.fn() },
      updateGuardrails: { invoke: vi.fn(async () => ({})) },
      grantSharedWrite: { invoke: vi.fn(async () => undefined) },
      getRunState: { invoke: vi.fn(async () => ({ session_generation: null, active_run: null, slot_work: [] })) },
      activeLease: { invoke: vi.fn(async () => ({ renewed_count: 1 })) },
      ensureSession: { invoke: (...args: unknown[]) => ensureSessionMock(...args) },
      agentStatusChanged: makeEventChannel(),
      agentSpawned: makeEventChannel(),
      agentRemoved: makeEventChannel(),
      agentRenamed: makeEventChannel(),
      agentRuntimeStatusChanged: makeEventChannel(),
      sessionStatusChanged: makeEventChannel(),
      taskChanged: makeEventChannel(),
      sessionChanged: makeEventChannel(),
      runAccepted: makeEventChannel(),
      runStarted: makeEventChannel(),
      runUpdated: makeEventChannel(),
      runCompleted: makeEventChannel(),
      runCancelled: makeEventChannel(),
      runFailed: makeEventChannel(),
      childTurnStarted: makeEventChannel(),
      childTurnCompleted: makeEventChannel(),
      childTurnCancelled: makeEventChannel(),
      slotWorkChanged: makeEventChannel(),
      listChanged: makeEventChannel(),
      listMailbox: { invoke: vi.fn(async () => []) },
      withdrawMessage: { invoke: vi.fn() },
      mailboxChanged: makeEventChannel(),
      listQuestions: { invoke: vi.fn(async () => []) },
      answerQuestion: { invoke: vi.fn() },
      dismissQuestion: { invoke: vi.fn() },
      questionChanged: makeEventChannel(),
      policyViolation: makeEventChannel(),
      guardrailTriggered: makeEventChannel(),
      watchdogAlert: makeEventChannel(),
    },
    cron: { removeJob: { invoke: vi.fn() } },
    assistant: { list: { invoke: vi.fn(async () => []) } },
    conversation: {
      update: { invoke: vi.fn(async () => undefined) },
      stop: { invoke: vi.fn(async () => undefined) },
      listChanged: makeEventChannel(),
      confirmation: {
        list: { invoke: vi.fn(async () => []) },
        add: makeEventChannel(),
        remove: makeEventChannel(),
      },
    },
    realtime: { reconnected: makeEventChannel() },
    acpConversation: { responseStream: makeEventChannel() },
    mode: { listProviders: { invoke: vi.fn(async () => []) } },
  },
}));

vi.mock('@/renderer/pages/conversation/utils/conversationCache', () => ({
  getConversationOrNull: vi.fn(
    async (id: string) =>
      ({
        id,
        type: 'acp',
        name: id,
        created_at: 1,
        updated_at: 1,
        extra: { workspace: '/tmp/alpha' },
      }) as TChatConversation
  ),
  refreshConversationCache: vi.fn(async () => undefined),
}));

vi.mock('@renderer/pages/todo/workbench/useWorkbenches', () => ({
  useWorkbenchSettings: () => ({ settings: {} }),
  toWorkbench: (team: TTeam) => ({
    team,
    settings: { team_id: team.id, aliases: [], plane_projects: [], requirements_dir: null, updated_at: 0 },
    names: [team.name],
    plane_projects: [],
    taken: [],
  }),
}));

vi.mock('@renderer/pages/team/hooks/useTeamList', () => ({
  useTeamList: () => ({ teams: [sampleTeam] }),
}));

vi.mock('@renderer/pages/team/Workbench/useWorkbenchData', () => ({
  useWorkbenchTodos: () => ({
    todos: [],
    open: [],
    loading: false,
    counts: todoCounts,
    refresh: vi.fn(),
  }),
}));

vi.mock('@renderer/pages/todo', () => ({
  default: () => <div data-testid='mock-todo-page' />,
}));

vi.mock('@renderer/pages/team/Workbench/OverviewTab', () => ({
  default: () => <div data-testid='mock-overview-tab' />,
}));

vi.mock('@renderer/pages/team/Workbench/DocsTab', () => ({
  default: () => <div data-testid='mock-docs-tab' />,
}));

vi.mock('@renderer/pages/team/Workbench/NightDuty', () => ({
  default: ({ buttonClassName, labelClassName }: { buttonClassName?: string; labelClassName?: string }) => (
    <div
      data-testid='mock-night-duty'
      data-button-class={buttonClassName ?? ''}
      data-label-class={labelClassName ?? ''}
    />
  ),
}));

vi.mock('@renderer/pages/team/Workbench/WorkbenchSettingsModal', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/team/hooks/useTeamAssistantOptions', () => ({
  useTeamAssistantOptions: () => ({
    assistants: [],
    loading: false,
    error: undefined,
    filterByQuery: vi.fn(),
  }),
}));

vi.mock('@/renderer/pages/team/activity/Delivery/Overview', () => ({
  default: () => <div data-testid='mock-team-overview' />,
}));

vi.mock('@/renderer/pages/team/activity/TeamActivityView', () => ({
  default: () => <div data-testid='mock-team-activity-view' />,
}));

vi.mock('@/renderer/pages/team/components/TeamChatView', () => ({
  default: () => <div data-testid='mock-team-chat-view' />,
}));

vi.mock('@renderer/pages/conversation/components/ChatSlider.tsx', () => ({
  default: () => null,
}));

vi.mock('@/renderer/components/agent/AcpModelSelector', () => ({
  default: () => null,
}));

vi.mock('@/renderer/components/agent/AcpRuntimeRestartButton', () => ({
  useAcpRuntimeRestart: () => ({ restart: vi.fn(), restarting: false }),
  default: () => null,
}));

vi.mock('@/renderer/pages/conversation/platforms/aionrs/AionrsModelSelector', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/cron', () => ({
  CronJobManager: () => null,
}));

vi.mock('@/renderer/pages/team/questions/TeamQuestionDialog', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/team/components/TeamWarmupOverlay', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/team/components/AgentStatusBadge', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/team/components/TeamAgentIdentity', () => ({
  default: ({ assistant_name, nameTestId }: { assistant_name: string; nameTestId?: string }) => (
    <span data-testid={nameTestId}>{assistant_name}</span>
  ),
}));

import WorkbenchPage from '@/renderer/pages/team/Workbench/WorkbenchPage';
import styles from '@/renderer/pages/team/Workbench/WorkbenchPage.module.css';

const renderWorkbench = (initialPath = '/team/team-header-1?tab=team') =>
  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <WorkbenchPage team={sampleTeam} />
      </SWRConfig>
    </MemoryRouter>
  );

describe('WorkbenchPage and TeamPage unified header row', () => {
  beforeEach(() => {
    localStorage.clear();
    layoutState.isMobile = false;
    todoCounts.open = 0;
    todoCounts.defects = 0;
    todoCounts.overdue = 0;
    todoCounts.handedOff = 0;
    ensureSessionMock.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('shows the team name once and moves governance, lead, view, and terminal controls into the header', async () => {
    const { container } = renderWorkbench();

    const header = screen.getByTestId('workbench-header');
    const actionsSlot = screen.getByTestId('workbench-team-header-actions');

    await waitFor(() => {
      expect(within(actionsSlot).getByTestId('team-governance-entry')).toBeInTheDocument();
    });

    expect(container.querySelector('.chat-layout-header')).toBeNull();
    expect(screen.getAllByText('Alpha workbench')).toHaveLength(1);
    expect(within(header).getByText('Alpha workbench')).toBeInTheDocument();
    expect(within(actionsSlot).getByTestId('team-lead-settings-entry')).toBeInTheDocument();
    expect(within(actionsSlot).getByTestId('team-view-toggle')).toBeInTheDocument();
    expect(within(actionsSlot).getByRole('button', { name: 'tools.terminal.title' })).toBeInTheDocument();
    expect(within(header).getByTestId('workbench-team-header-divider')).toBeInTheDocument();
  });

  it('hides TeamTabs in overview view with the add-member icon, then shows TeamTabs in single and board', async () => {
    renderWorkbench();

    const actionsSlot = screen.getByTestId('workbench-team-header-actions');
    await waitFor(() => {
      expect(within(actionsSlot).getByTestId('team-header-add-member')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('team-tab-bar')).not.toBeInTheDocument();

    fireEvent.click(within(actionsSlot).getByTestId('team-view-toggle-single'));

    expect(await screen.findByTestId('team-tab-bar')).toBeInTheDocument();
    expect(within(actionsSlot).queryByTestId('team-header-add-member')).not.toBeInTheDocument();

    fireEvent.click(within(actionsSlot).getByTestId('team-view-toggle-board'));
    expect(screen.getByTestId('team-tab-bar')).toBeInTheDocument();
    expect(within(actionsSlot).queryByTestId('team-header-add-member')).not.toBeInTheDocument();
  });

  it('disables the overview add-member icon during warmup and enables it if warmup fails', async () => {
    let rejectWarmup: ((reason?: unknown) => void) | undefined;
    ensureSessionMock.mockReturnValue(
      new Promise<void>((_resolve, reject) => {
        rejectWarmup = reject;
      })
    );

    renderWorkbench();

    const addButton = await screen.findByTestId('team-header-add-member');
    expect(addButton).toBeDisabled();

    rejectWarmup?.(new Error('warmup failed'));
    await waitFor(() => {
      expect(screen.getByTestId('team-header-add-member')).not.toBeDisabled();
    });
  });

  it('removes the team actions container and divider when switching to another workbench tab', async () => {
    renderWorkbench();

    await waitFor(() => {
      expect(screen.getByTestId('team-governance-entry')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('workbench-tab-todos'));

    expect(screen.queryByTestId('workbench-team-header-actions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workbench-team-header-divider')).not.toBeInTheDocument();
    expect(screen.queryByTestId('team-governance-entry')).not.toBeInTheDocument();
  });

  it('applies container-query module classes to the workbench header row, team name, chips, and NightDuty', () => {
    todoCounts.defects = 2;
    todoCounts.overdue = 1;

    renderWorkbench();

    const header = screen.getByTestId('workbench-header');
    expect(header).toHaveClass(styles.header);
    expect(header.firstElementChild).toHaveClass(styles.headerRow);

    const teamName = screen.getByTestId('workbench-team-name');
    expect(teamName).toHaveClass(styles.teamName);
    expect(teamName).toHaveAttribute('title', 'Alpha workbench');

    const chips = screen.getByTestId('workbench-chips');
    expect(chips).toHaveClass(styles.chips);
    expect(chips.className).not.toContain('min-[900px]:inline-flex');

    const nightDuty = screen.getByTestId('mock-night-duty');
    expect(nightDuty).toHaveAttribute('data-button-class', styles.nightDutyBtn);
    expect(nightDuty).toHaveAttribute('data-label-class', styles.nightDutyLabel);
    expect(within(header).getByTestId('workbench-settings-btn')).toBeInTheDocument();
  });
});
