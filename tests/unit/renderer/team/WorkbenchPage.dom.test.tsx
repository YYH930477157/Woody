import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { TeamFocusRequest } from '@/renderer/pages/team/TeamPage';
import WorkbenchPage from '@/renderer/pages/team/Workbench/WorkbenchPage';

const fixtures = vi.hoisted(() => ({
  refreshTodos: vi.fn(),
  lastHeaderActionsTarget: undefined as HTMLElement | null | undefined,
}));

const sampleTeam: TTeam = {
  id: 'team-1',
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
      context_reset: { supported: true, availability: 'ready' },
    },
    {
      slot_id: 'slot-2',
      conversation_id: 'conv-2',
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
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@arco-design/web-react', async () => {
  const ReactModule = await vi.importActual<typeof import('react')>('react');
  const Tabs = ({
    activeTab,
    onChange,
    children,
  }: {
    activeTab?: string;
    onChange?: (key: string) => void;
    children?: React.ReactNode;
  }) =>
    ReactModule.createElement(
      'div',
      { 'data-testid': 'workbench-tabs', 'data-active-tab': activeTab },
      ReactModule.Children.map(children, (child) => {
        if (!ReactModule.isValidElement<{ title?: React.ReactNode }>(child)) return child;
        const key = String(child.key ?? '').replace(/^\.\$/, '');
        return ReactModule.createElement(
          'button',
          { type: 'button', onClick: () => onChange?.(key) },
          child.props.title
        );
      })
    );
  Tabs.TabPane = ({ title }: { title?: React.ReactNode }) => ReactModule.createElement('span', null, title);

  return {
    Badge: ({ count }: { count?: number }) => ReactModule.createElement('span', null, count),
    Button: ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) =>
      ReactModule.createElement('button', { type: 'button', onClick }, children),
    Tabs,
    Tag: ({ children }: { children?: React.ReactNode }) => ReactModule.createElement('span', null, children),
    Tooltip: ({ children }: { children?: React.ReactNode }) =>
      ReactModule.createElement(ReactModule.Fragment, null, children),
  };
});

vi.mock('@renderer/components/icons', async () => {
  const ReactModule = await vi.importActual<typeof import('react')>('react');
  const icon = (name: string) =>
    function MockIcon(props: Record<string, unknown>) {
      return ReactModule.createElement('span', { ...props, 'data-mock-icon': name });
    };
  return {
    SettingTwo: icon('SettingTwo'),
    Workbench: icon('Workbench'),
  };
});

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
    counts: { open: 0, defects: 0, overdue: 0, handedOff: 0 },
    refresh: fixtures.refreshTodos,
  }),
}));

vi.mock('@renderer/pages/team/TeamPage', () => ({
  default: ({
    focus,
    headerActionsTarget,
  }: {
    team: TTeam;
    focus?: TeamFocusRequest | null;
    headerActionsTarget?: HTMLElement | null;
  }) => {
    fixtures.lastHeaderActionsTarget = headerActionsTarget;
    return (
      <div
        data-testid='mock-team-page'
        data-focus-slot={focus && 'slot_id' in focus ? focus.slot_id : ''}
        data-focus-requirement={focus && 'requirement' in focus ? focus.requirement : ''}
        data-focus-nonce={focus ? String(focus.nonce) : ''}
        data-has-header-target={headerActionsTarget ? 'true' : 'false'}
      />
    );
  },
}));

vi.mock('@renderer/pages/todo', () => ({
  default: ({ initialSelectedId }: { initialSelectedId?: string | null }) => (
    <div data-testid='mock-todo-page' data-selected-todo={initialSelectedId ?? ''} />
  ),
}));

vi.mock('@renderer/pages/team/Workbench/OverviewTab', () => ({
  default: () => <div data-testid='mock-overview-tab' />,
}));

vi.mock('@renderer/pages/team/Workbench/DocsTab', () => ({
  default: () => <div data-testid='mock-docs-tab' />,
}));

vi.mock('@renderer/pages/team/Workbench/NightDuty', () => ({
  default: () => null,
}));

vi.mock('@renderer/pages/team/Workbench/WorkbenchSettingsModal', () => ({
  default: () => null,
}));

const NavHarness: React.FC<{ team: TTeam }> = ({ team }) => {
  const navigate = useNavigate();
  return (
    <>
      <button
        type='button'
        data-testid='go-member-2'
        onClick={() => void navigate('/team/team-1?tab=team&member=slot-2')}
      >
        member 2
      </button>
      <button
        type='button'
        data-testid='go-member-lead'
        onClick={() => void navigate('/team/team-1?tab=team&member=slot-lead')}
      >
        lead
      </button>
      <button type='button' data-testid='go-todo-9' onClick={() => void navigate('/team/team-1?tab=todos&todo=todo-9')}>
        todo 9
      </button>
      <WorkbenchPage team={team} />
    </>
  );
};

describe('WorkbenchPage member link handling', () => {
  beforeEach(() => {
    localStorage.clear();
    fixtures.lastHeaderActionsTarget = undefined;
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('opens the team tab and focuses the requested member on first load', () => {
    localStorage.setItem('workbench.tab.team-1', 'overview');

    render(
      <MemoryRouter initialEntries={['/team/team-1?tab=team&member=slot-2']}>
        <WorkbenchPage team={sampleTeam} />
      </MemoryRouter>
    );

    expect(screen.getByTestId('workbench-tabs')).toHaveAttribute('data-active-tab', 'team');
    expect(screen.getByTestId('mock-team-page')).toHaveAttribute('data-focus-slot', 'slot-2');
    expect(screen.getByTestId('mock-team-page')).toHaveAttribute('data-focus-nonce', '1');
  });

  it('opens the team tab even when ?member= is provided without ?tab=team', () => {
    localStorage.setItem('workbench.tab.team-1', 'docs');

    render(
      <MemoryRouter initialEntries={['/team/team-1?member=slot-lead']}>
        <WorkbenchPage team={sampleTeam} />
      </MemoryRouter>
    );

    expect(screen.getByTestId('workbench-tabs')).toHaveAttribute('data-active-tab', 'team');
    expect(screen.getByTestId('mock-team-page')).toHaveAttribute('data-focus-slot', 'slot-lead');
  });

  it('opens the team tab on the requirement card a todo link names', () => {
    localStorage.setItem('workbench.tab.team-1', 'todos');

    render(
      <MemoryRouter initialEntries={['/team/team-1?tab=team&requirement=R3']}>
        <WorkbenchPage team={sampleTeam} />
      </MemoryRouter>
    );

    expect(screen.getByTestId('workbench-tabs')).toHaveAttribute('data-active-tab', 'team');
    expect(screen.getByTestId('mock-team-page')).toHaveAttribute('data-focus-requirement', 'R3');
    expect(screen.getByTestId('mock-team-page')).toHaveAttribute('data-focus-slot', '');
    expect(screen.getByTestId('mock-team-page')).toHaveAttribute('data-focus-nonce', '1');
  });

  it('focuses new members with increasing nonces on subsequent member links', () => {
    render(
      <MemoryRouter initialEntries={['/team/team-1?tab=overview']}>
        <NavHarness team={sampleTeam} />
      </MemoryRouter>
    );

    expect(screen.queryByTestId('mock-team-page')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('go-member-2'));
    const teamPage = screen.getByTestId('mock-team-page');
    expect(screen.getByTestId('workbench-tabs')).toHaveAttribute('data-active-tab', 'team');
    expect(teamPage).toHaveAttribute('data-focus-slot', 'slot-2');
    const firstNonce = Number(teamPage.getAttribute('data-focus-nonce'));

    fireEvent.click(screen.getByTestId('go-member-lead'));
    expect(teamPage).toHaveAttribute('data-focus-slot', 'slot-lead');
    expect(Number(teamPage.getAttribute('data-focus-nonce'))).toBeGreaterThan(firstNonce);
  });

  it('returns to the team tab and refocuses the same member on a repeated click after switching tabs', () => {
    render(
      <MemoryRouter initialEntries={['/team/team-1?tab=team&member=slot-2']}>
        <NavHarness team={sampleTeam} />
      </MemoryRouter>
    );

    const teamPage = screen.getByTestId('mock-team-page');
    expect(screen.getByTestId('workbench-tabs')).toHaveAttribute('data-active-tab', 'team');
    expect(teamPage).toHaveAttribute('data-focus-slot', 'slot-2');
    const firstNonce = Number(teamPage.getAttribute('data-focus-nonce'));

    fireEvent.click(screen.getByTestId('workbench-tab-todos'));
    expect(screen.getByTestId('workbench-tabs')).toHaveAttribute('data-active-tab', 'todos');

    fireEvent.click(screen.getByTestId('go-member-2'));
    expect(screen.getByTestId('workbench-tabs')).toHaveAttribute('data-active-tab', 'team');
    expect(teamPage).toHaveAttribute('data-focus-slot', 'slot-2');
    expect(Number(teamPage.getAttribute('data-focus-nonce'))).toBeGreaterThan(firstNonce);
  });

  it('leaves member focus empty when no member query param is present and preserves todo links', () => {
    render(
      <MemoryRouter initialEntries={['/team/team-1?tab=team']}>
        <NavHarness team={sampleTeam} />
      </MemoryRouter>
    );

    expect(screen.getByTestId('mock-team-page')).toHaveAttribute('data-focus-slot', '');
    expect(screen.getByTestId('mock-team-page')).toHaveAttribute('data-focus-nonce', '');

    fireEvent.click(screen.getByTestId('go-todo-9'));
    expect(screen.getByTestId('workbench-tabs')).toHaveAttribute('data-active-tab', 'todos');
    expect(screen.getByTestId('mock-todo-page')).toHaveAttribute('data-selected-todo', 'todo-9');
  });

  it('passes the header actions container to TeamPage only while the team tab is active', () => {
    render(
      <MemoryRouter initialEntries={['/team/team-1?tab=team']}>
        <WorkbenchPage team={sampleTeam} />
      </MemoryRouter>
    );

    const actionsContainer = screen.getByTestId('workbench-team-header-actions');
    expect(screen.getByTestId('workbench-team-header-divider')).toBeInTheDocument();
    expect(fixtures.lastHeaderActionsTarget).toBe(actionsContainer);

    fireEvent.click(screen.getByTestId('workbench-tab-todos'));

    expect(screen.queryByTestId('workbench-team-header-actions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workbench-team-header-divider')).not.toBeInTheDocument();
    expect(fixtures.lastHeaderActionsTarget).toBeNull();
  });
});
