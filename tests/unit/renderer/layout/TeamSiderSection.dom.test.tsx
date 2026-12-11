import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ITeamSlotWork, TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import zhCNTeam from '@/renderer/services/i18n/locales/zh-CN/team.json';
import TeamSiderSection from '@/renderer/components/layout/Sider/TeamSiderSection';
import { TEAM_EXPANDED_STORAGE_KEY } from '@/renderer/components/layout/Sider/TeamTree';
import type { TeamQuestionSummary } from '@/renderer/components/layout/Sider/TeamTree';

const fixtures = vi.hoisted(() => ({
  teams: [] as TTeam[],
  runningTeamIds: new Set<string>(),
  teamBadgeCounts: new Map<string, number>(),
  questionsByTeam: new Map<string, TeamQuestionSummary>(),
  slotWorkByTeam: new Map<string, Map<string, ITeamSlotWork>>(),
  refreshTeams: vi.fn(),
  removeTeam: vi.fn(),
  navigate: vi.fn(),
  globalMutate: vi.fn(),
  archiveTeam: vi.fn(),
}));

const makeAssistant = (
  overrides: Partial<TeamAssistant> & { slot_id: string; assistant_name: string }
): TeamAssistant => ({
  conversation_id: `conv-${overrides.slot_id}`,
  role: 'teammate',
  assistant_backend: 'claude',
  status: 'idle',
  context_reset: { supported: true, availability: 'ready' },
  ...overrides,
});

const makeSlotWork = (overrides: Partial<ITeamSlotWork> & { slot_id: string }): ITeamSlotWork => ({
  role: 'teammate',
  state: 'idle',
  queued_foreground_count: 0,
  queued_background_count: 0,
  active_turn_id: null,
  active_turn_started_at_ms: null,
  active_turn_elapsed_ms: null,
  active_turn_slow: null,
  active_turn_slow_threshold_ms: null,
  blocked_reason: null,
  team_run_id: 'run-1',
  ...overrides,
});

const makeTeam = (id: string, name: string, assistants: TeamAssistant[] = []): TTeam => ({
  id,
  user_id: 'user-1',
  name,
  workspace: `/tmp/${id}`,
  workspace_mode: 'shared',
  leader_assistant_id: assistants.find((item) => item.role === 'leader')?.slot_id ?? `${id}-lead`,
  assistants,
  created_at: 1,
  updated_at: 1,
});

const resolveZhTeamKey = (key: string, params?: Record<string, unknown>): string => {
  if (!key.startsWith('team.')) return key;
  const segments = key.slice('team.'.length).split('.');
  let current: unknown = zhCNTeam;
  for (const segment of segments) {
    if (typeof current !== 'object' || current === null || !(segment in current)) {
      return key;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  if (typeof current !== 'string') return key;
  if (!params) return current;
  return current.replace(/\{\{(\w+)\}\}/g, (_, token: string) => String(params[token] ?? ''));
};

vi.mock('@renderer/pages/team/hooks/useTeamList', () => ({
  useTeamList: () => ({
    teams: fixtures.teams,
    mutate: fixtures.refreshTeams,
    removeTeam: fixtures.removeTeam,
  }),
}));

vi.mock('@renderer/pages/team/hooks/useSiderTeamBadges', () => ({
  useSiderTeamBadges: () => fixtures.teamBadgeCounts,
}));

vi.mock('@renderer/components/layout/Sider/TeamTree/useSiderTeamQuestions', () => ({
  useSiderTeamQuestions: () => ({
    byTeam: fixtures.questionsByTeam,
    getTeamQuestions: (team_id: string) =>
      fixtures.questionsByTeam.get(team_id) ?? { slotIds: new Set<string>(), count: 0 },
  }),
}));

vi.mock('@renderer/components/layout/Sider/useSiderTeamRunning', () => ({
  useSiderTeamRunning: () => (team_id: string) => fixtures.runningTeamIds.has(team_id),
  useSiderTeamRunState: () => ({
    isTeamRunning: (team_id: string) => fixtures.runningTeamIds.has(team_id),
    getTeamSlotWork: (team_id: string) => fixtures.slotWorkByTeam.get(team_id) ?? new Map<string, ITeamSlotWork>(),
    getSlotWork: (team_id: string, slot_id: string) => fixtures.slotWorkByTeam.get(team_id)?.get(slot_id),
  }),
}));

vi.mock('@renderer/pages/team/components/TeamCreateModal', () => ({ default: () => null }));
vi.mock('@renderer/utils/ui/siderTooltip', () => ({ cleanupSiderTooltips: vi.fn() }));
vi.mock('@renderer/utils/ui/focus', () => ({ blurActiveElement: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: resolveZhTeamKey }),
}));
vi.mock('react-router-dom', () => ({ useNavigate: () => fixtures.navigate }));
vi.mock('swr', () => ({ useSWRConfig: () => ({ mutate: fixtures.globalMutate }) }));
vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      renameTeam: { invoke: vi.fn() },
    },
    sidebar: {
      archive: { invoke: fixtures.archiveTeam },
    },
  },
}));

vi.mock('@arco-design/web-react', async () => {
  const ReactModule = await vi.importActual<typeof import('react')>('react');
  const MenuClickContext = ReactModule.createContext<((key: string) => void) | undefined>(undefined);

  const Button = ({
    icon,
    children,
    onClick,
    className,
    'data-testid': testId,
    'aria-label': ariaLabel,
    'aria-expanded': ariaExpanded,
  }: {
    icon?: React.ReactNode;
    children?: React.ReactNode;
    onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
    className?: string;
    'data-testid'?: string;
    'aria-label'?: string;
    'aria-expanded'?: boolean;
  }) =>
    ReactModule.createElement(
      'button',
      {
        type: 'button',
        className,
        'data-testid': testId,
        'aria-label': ariaLabel,
        'aria-expanded': ariaExpanded,
        onClick,
      },
      icon,
      children
    );

  const Menu = ({
    children,
    onClickMenuItem,
  }: {
    children?: React.ReactNode;
    onClickMenuItem?: (key: string) => void;
  }) => ReactModule.createElement(MenuClickContext.Provider, { value: onClickMenuItem }, children);

  Menu.Item = ({ children, itemKey }: { children?: React.ReactNode; itemKey?: string }) => {
    const onClickMenuItem = ReactModule.useContext(MenuClickContext);
    return ReactModule.createElement(
      'div',
      { role: 'menuitem', onClick: () => onClickMenuItem?.(itemKey ?? '') },
      children
    );
  };

  const Dropdown = ({
    children,
    droplist,
    popupVisible,
  }: {
    children?: React.ReactNode;
    droplist?: React.ReactNode;
    popupVisible?: boolean;
  }) =>
    ReactModule.createElement(
      ReactModule.Fragment,
      null,
      children,
      popupVisible &&
        ReactModule.isValidElement<{ children?: React.ReactNode; onClickMenuItem?: (key: string) => void }>(droplist)
        ? ReactModule.cloneElement(
            droplist,
            undefined,
            ReactModule.Children.map(droplist.props.children, (child) => {
              if (!ReactModule.isValidElement(child)) return child;
              const rawKey = String(child.key ?? '').replace(/^\.\$/, '');
              return ReactModule.cloneElement(child as React.ReactElement<{ itemKey?: string }>, { itemKey: rawKey });
            })
          )
        : null
    );

  const Modal = ({ children, visible }: { children?: React.ReactNode; visible?: boolean }) =>
    visible ? ReactModule.createElement('div', { 'data-testid': 'mock-modal' }, children) : null;
  Modal.confirm = vi.fn();

  return {
    Button,
    Dropdown,
    Input: () => null,
    Menu,
    Message: { success: vi.fn(), error: vi.fn() },
    Modal,
    Spin: ({ size }: { size?: number }) =>
      ReactModule.createElement('span', { 'data-testid': 'spin', 'data-size': String(size) }),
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
    AllApplication: icon('AllApplication'),
    Caution: icon('Caution'),
    ChartSpline: icon('ChartSpline'),
    Computer: icon('Computer'),
    DocSearch: icon('DocSearch'),
    EditOne: icon('EditOne'),
    FolderClose: icon('FolderClose'),
    LinkCloud: icon('LinkCloud'),
    MoreOne: icon('MoreOne'),
    Peoples: icon('Peoples'),
    Plus: icon('Plus'),
    Pushpin: icon('Pushpin'),
    Right: icon('Right'),
    ShieldCheck: icon('ShieldCheck'),
    SlidersVertical: icon('SlidersVertical'),
    Speed: icon('Speed'),
    Time: icon('Time'),
  };
});

const renderSection = ({
  collapsed = false,
  pathname = '/guid',
  search = '',
  onSessionClick,
}: {
  collapsed?: boolean;
  pathname?: string;
  search?: string;
  onSessionClick?: () => void;
} = {}) =>
  render(
    <TeamSiderSection
      collapsed={collapsed}
      pathname={pathname}
      search={search}
      siderTooltipProps={{}}
      onSessionClick={onSessionClick}
    />
  );

describe('TeamSiderSection', () => {
  beforeEach(() => {
    localStorage.clear();
    fixtures.runningTeamIds.clear();
    fixtures.teamBadgeCounts.clear();
    fixtures.questionsByTeam.clear();
    fixtures.slotWorkByTeam.clear();
    fixtures.teams = [
      makeTeam('running-team', 'Running team', [
        makeAssistant({ slot_id: 'member-2', assistant_name: 'Beta', role: 'teammate' }),
        makeAssistant({ slot_id: 'lead-1', assistant_name: '总管', role: 'leader' }),
      ]),
      makeTeam('idle-team', 'Idle team', [
        makeAssistant({ slot_id: 'idle-lead', assistant_name: 'Alice', role: 'leader' }),
      ]),
    ];
    fixtures.runningTeamIds.add('running-team');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  describe('running status and needs-you pill priority', () => {
    it('shows a small spinner for a running team with nothing waiting on the user', () => {
      renderSection();

      const spinnerSlot = screen.getByTestId('team-spinner-running-team');
      expect(within(spinnerSlot).getByTestId('spin')).toHaveAttribute('data-size', '12');
      expect(screen.queryByTestId('team-needs-you-running-team')).not.toBeInTheDocument();
    });

    it('shows the needs-you pill instead of the spinner when confirmations or questions are open', () => {
      fixtures.teamBadgeCounts.set('running-team', 2);
      fixtures.questionsByTeam.set('running-team', { slotIds: new Set(['lead-1']), count: 1 });
      renderSection();

      const pill = screen.getByTestId('team-needs-you-running-team');
      expect(pill).toHaveTextContent('等你 3');
      expect(pill.className).toContain('text-warning');
      expect(pill.className).not.toContain('danger');
      expect(screen.queryByTestId('team-spinner-running-team')).not.toBeInTheDocument();
    });

    it('shows a warning-colored needs-you pill when a non-running team has open questions', () => {
      fixtures.questionsByTeam.set('idle-team', { slotIds: new Set(['idle-lead']), count: 1 });
      renderSection();

      const pill = screen.getByTestId('team-needs-you-idle-team');
      expect(pill).toHaveTextContent('等你 1');
      expect(pill.className).toContain('text-warning');
      expect(pill.className).not.toContain('danger');
      expect(screen.queryByTestId('team-spinner-idle-team')).not.toBeInTheDocument();
    });

    it('shows neither spinner nor needs-you pill when a team is idle with zero pending confirmations', () => {
      renderSection();

      expect(screen.queryByTestId('team-spinner-idle-team')).not.toBeInTheDocument();
      expect(screen.queryByTestId('team-needs-you-idle-team')).not.toBeInTheDocument();
    });

    it('keeps collapsed mode behavior with a warning-colored count badge combining confirmations and questions', () => {
      fixtures.teamBadgeCounts.set('running-team', 2);
      fixtures.questionsByTeam.set('running-team', { slotIds: new Set(['lead-1']), count: 1 });
      renderSection({ collapsed: true });

      const spinnerSlot = screen.getByTestId('collapsed-team-spinner-running-team');
      expect(within(spinnerSlot).getByTestId('spin')).toHaveAttribute('data-size', '16');
      expect(screen.queryByTestId('collapsed-team-icon-running-team')).not.toBeInTheDocument();

      const badge = screen.getByTestId('collapsed-team-badge-running-team');
      expect(badge).toHaveTextContent('3');
      expect(badge.className).toContain('bg-warning');
      expect(badge.className).not.toContain('bg-danger-6');
      expect(screen.getByTestId('collapsed-team-icon-idle-team')).toHaveAttribute('data-mock-icon', 'Peoples');
    });

    it('orders pinned teams first and preserves pin toggle action', () => {
      localStorage.setItem('team-pinned-ids', JSON.stringify(['idle-team']));
      renderSection();

      const cards = screen.getAllByTestId(/^team-card-/);
      expect(cards[0]).toHaveAttribute('data-testid', 'team-card-idle-team');
      expect(cards[0]).toHaveAttribute('data-pinned', 'true');
      expect(cards[1]).toHaveAttribute('data-testid', 'team-card-running-team');

      fireEvent.click(screen.getByTestId('team-menu-trigger-idle-team'));
      fireEvent.click(screen.getByText('取消置顶'));
      expect(JSON.parse(localStorage.getItem('team-pinned-ids') ?? '[]')).toEqual([]);
    });
  });

  describe('active-team card', () => {
    it('wraps the active route team row and its expanded member rows in a bordered bg-1 card with no shadow', () => {
      renderSection({ pathname: '/team/running-team' });

      const activeCard = screen.getByTestId('team-card-running-team');
      expect(activeCard).toHaveAttribute('data-active', 'true');
      expect(activeCard.className).toContain('bg-1');
      expect(activeCard.className).toContain('border-[var(--border-base)]');
      expect(activeCard.className).toContain('rd-8px');
      expect(within(activeCard).getByTestId('team-row-running-team')).toBeInTheDocument();
      expect(within(activeCard).getByTestId('team-members-running-team')).toBeInTheDocument();

      const inactiveCard = screen.getByTestId('team-card-idle-team');
      expect(inactiveCard).toHaveAttribute('data-active', 'false');
      expect(inactiveCard.className).not.toContain('bg-1');
    });

    it('does not falsely match a team ID prefix against another team route', () => {
      fixtures.teams = [makeTeam('team-1', 'Team 1'), makeTeam('team-10', 'Team 10')];
      renderSection({ pathname: '/team/team-10' });

      expect(screen.getByTestId('team-card-team-1')).toHaveAttribute('data-active', 'false');
      expect(screen.getByTestId('team-card-team-10')).toHaveAttribute('data-active', 'true');
    });
  });

  describe('expansion persistence', () => {
    it('expands only the current route team by default when nothing is stored', () => {
      renderSection({ pathname: '/team/running-team' });

      expect(screen.getByTestId('team-members-running-team')).toBeInTheDocument();
      expect(screen.queryByTestId('team-members-idle-team')).not.toBeInTheDocument();
    });

    it('keeps all teams collapsed by default on non-team routes when nothing is stored', () => {
      renderSection({ pathname: '/guid' });

      expect(screen.queryByTestId('team-members-running-team')).not.toBeInTheDocument();
      expect(screen.queryByTestId('team-members-idle-team')).not.toBeInTheDocument();
    });

    it('toggles expansion via the chevron without navigating and persists under sider-team-expanded-ids', () => {
      renderSection({ pathname: '/team/running-team' });

      fireEvent.click(screen.getByTestId('team-expand-toggle-idle-team'));

      expect(screen.getByTestId('team-members-idle-team')).toBeInTheDocument();
      expect(fixtures.navigate).not.toHaveBeenCalled();
      expect(JSON.parse(localStorage.getItem(TEAM_EXPANDED_STORAGE_KEY) ?? '[]')).toEqual([
        'running-team',
        'idle-team',
      ]);
    });

    it('restores explicit persisted expansion state including an empty list', () => {
      localStorage.setItem(TEAM_EXPANDED_STORAGE_KEY, JSON.stringify([]));
      renderSection({ pathname: '/team/running-team' });

      expect(screen.queryByTestId('team-members-running-team')).not.toBeInTheDocument();
    });

    it('falls back to expanding the active route team when stored expansion JSON is corrupted', () => {
      localStorage.setItem(TEAM_EXPANDED_STORAGE_KEY, '{invalid-json');
      renderSection({ pathname: '/team/idle-team' });

      expect(screen.getByTestId('team-members-idle-team')).toBeInTheDocument();
      expect(screen.queryByTestId('team-members-running-team')).not.toBeInTheDocument();
    });
  });

  describe('member rows, states, elapsed text, and navigation', () => {
    it('orders leader first and displays all member states with elapsed minutes and semantic colors', () => {
      vi.useFakeTimers();
      const now = 1_700_000_000_000;
      vi.setSystemTime(now);

      fixtures.teams = [
        makeTeam('team-live', 'Live team', [
          makeAssistant({ slot_id: 'slot-waiting', assistant_name: 'Waiter', pending_confirmations: 1 }),
          makeAssistant({ slot_id: 'slot-working', assistant_name: 'Worker' }),
          makeAssistant({ slot_id: 'slot-queued', assistant_name: 'Queued' }),
          makeAssistant({ slot_id: 'slot-paused', assistant_name: 'Pauser' }),
          makeAssistant({ slot_id: 'slot-blocked', assistant_name: 'Blocker' }),
          makeAssistant({ slot_id: 'slot-idle', assistant_name: 'Idler' }),
          makeAssistant({ slot_id: 'slot-lead', assistant_name: '总管', role: 'leader' }),
        ]),
      ];

      fixtures.slotWorkByTeam.set(
        'team-live',
        new Map<string, ITeamSlotWork>([
          [
            'slot-lead',
            makeSlotWork({ slot_id: 'slot-lead', state: 'starting', active_turn_started_at_ms: now - 20_000 }),
          ],
          [
            'slot-waiting',
            makeSlotWork({ slot_id: 'slot-waiting', state: 'running', active_turn_started_at_ms: now - 300_000 }),
          ],
          [
            'slot-working',
            makeSlotWork({ slot_id: 'slot-working', state: 'running', active_turn_started_at_ms: now - 3 * 60_000 }),
          ],
          ['slot-queued', makeSlotWork({ slot_id: 'slot-queued', state: 'queued', active_turn_started_at_ms: null })],
          ['slot-paused', makeSlotWork({ slot_id: 'slot-paused', state: 'paused' })],
          [
            'slot-blocked',
            makeSlotWork({ slot_id: 'slot-blocked', state: 'blocked', blocked_reason: 'runtime_failed' }),
          ],
        ])
      );

      renderSection({ pathname: '/team/team-live' });

      const rows = within(screen.getByTestId('team-members-team-live')).getAllByTestId(/^team-member-row-team-live-/);
      expect(rows[0]).toHaveAttribute('data-slot-id', 'slot-lead');
      const leadInitial = screen.getByTestId('team-member-initial-team-live-slot-lead');
      expect(leadInitial).toHaveTextContent('总');
      expect(leadInitial).toHaveAttribute('data-avatar-kind', 'letter');
      expect(leadInitial.style.borderRadius).toBe('4px');
      expect(leadInitial.style.getPropertyValue('--member-avatar-color')).toBe('var(--brand)');

      const leadState = screen.getByTestId('team-member-state-team-live-slot-lead');
      expect(leadState).toHaveTextContent('工作中');
      expect(leadState.className).toContain('text-primary');

      const workingState = screen.getByTestId('team-member-state-team-live-slot-working');
      expect(workingState).toHaveTextContent('工作中 3 分钟');
      expect(workingState.className).toContain('text-primary');

      const queuedState = screen.getByTestId('team-member-state-team-live-slot-queued');
      expect(queuedState).toHaveTextContent('工作中');
      expect(queuedState.className).toContain('text-primary');

      const waitingState = screen.getByTestId('team-member-state-team-live-slot-waiting');
      expect(waitingState).toHaveTextContent('等你');
      expect(waitingState.className).toContain('text-warning');

      const pausedState = screen.getByTestId('team-member-state-team-live-slot-paused');
      expect(pausedState).toHaveTextContent('暂停');
      expect(pausedState.className).toContain('text-t-tertiary');

      const blockedState = screen.getByTestId('team-member-state-team-live-slot-blocked');
      expect(blockedState).toHaveTextContent('受阻');
      expect(blockedState.className).toContain('text-danger');

      expect(screen.queryByTestId('team-member-state-team-live-slot-idle')).not.toBeInTheDocument();
    });

    it('renders built-in expert line icons in sidebar member avatars', () => {
      fixtures.teams = [
        makeTeam('team-experts', 'Meter team', [
          makeAssistant({
            slot_id: 'slot-lead',
            assistant_id: 'woody-meter-lead',
            assistant_name: '电表总管',
            role: 'leader',
          }),
          makeAssistant({
            slot_id: 'slot-alarm',
            assistant_id: 'builtin-woody-alarm-expert',
            assistant_name: '告警专家',
            role: 'teammate',
          }),
        ]),
      ];

      renderSection({ pathname: '/team/team-experts' });

      const leadAvatar = screen.getByTestId('team-member-initial-team-experts-slot-lead');
      expect(leadAvatar).toHaveAttribute('data-avatar-kind', 'expert');
      expect(leadAvatar.style.borderRadius).toBe('4px');
      expect(leadAvatar.querySelector('[data-mock-icon="Speed"]')).not.toBeNull();

      const alarmAvatar = screen.getByTestId('team-member-initial-team-experts-slot-alarm');
      expect(alarmAvatar).toHaveAttribute('data-avatar-kind', 'expert');
      expect(alarmAvatar.querySelector('[data-mock-icon="Caution"]')).not.toBeNull();
    });

    it('shows 等你 above 工作中 when a running member has an open question', () => {
      const now = 1_700_000_000_000;
      fixtures.questionsByTeam.set('running-team', { slotIds: new Set(['lead-1']), count: 1 });
      fixtures.slotWorkByTeam.set(
        'running-team',
        new Map<string, ITeamSlotWork>([
          ['lead-1', makeSlotWork({ slot_id: 'lead-1', state: 'running', active_turn_started_at_ms: now - 120_000 })],
        ])
      );

      renderSection({ pathname: '/team/running-team' });

      const leadState = screen.getByTestId('team-member-state-running-team-lead-1');
      expect(leadState).toHaveTextContent('等你');
      expect(leadState.className).toContain('text-warning');
    });

    it('updates elapsed working minutes as time advances without polling', () => {
      vi.useFakeTimers();
      const now = 1_700_000_000_000;
      vi.setSystemTime(now);

      fixtures.teams = [
        makeTeam('team-timer', 'Timer team', [
          makeAssistant({ slot_id: 'slot-1', assistant_name: 'Worker', role: 'leader' }),
        ]),
      ];
      fixtures.slotWorkByTeam.set(
        'team-timer',
        new Map<string, ITeamSlotWork>([
          [
            'slot-1',
            makeSlotWork({ slot_id: 'slot-1', state: 'running', active_turn_started_at_ms: now - 3 * 60_000 }),
          ],
        ])
      );

      renderSection({ pathname: '/team/team-timer' });
      expect(screen.getByTestId('team-member-state-team-timer-slot-1')).toHaveTextContent('工作中 3 分钟');

      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.getByTestId('team-member-state-team-timer-slot-1')).toHaveTextContent('工作中 4 分钟');
    });

    it('navigates to /team/<team_id>?tab=team&member=<slot_id> when a member row is clicked', () => {
      const onSessionClick = vi.fn();
      renderSection({ pathname: '/team/running-team', onSessionClick });

      fireEvent.click(screen.getByTestId('team-member-row-running-team-member-2'));

      expect(fixtures.navigate).toHaveBeenCalledWith('/team/running-team?tab=team&member=member-2');
      expect(onSessionClick).toHaveBeenCalledTimes(1);
    });
  });

  describe('section collapse persistence', () => {
    it('shows teams by default in a new profile and preserves the team-create-btn selector', () => {
      renderSection();

      expect(screen.getByTestId('team-card-running-team')).toBeInTheDocument();
      expect(screen.getByTestId('team-card-idle-team')).toBeInTheDocument();
      expect(screen.getByTestId('team-create-btn')).toBeInTheDocument();
      expect(localStorage.getItem('team-section-expanded')).toBe('true');
    });

    it('keeps an explicit section collapse', () => {
      localStorage.setItem('team-section-expanded', 'false');
      renderSection();

      expect(screen.queryByTestId('team-card-running-team')).not.toBeInTheDocument();
      expect(localStorage.getItem('team-section-expanded')).toBe('false');
    });

    it('collapses the section on header click and persists it', () => {
      renderSection();
      fireEvent.click(screen.getByTestId('team-section-toggle'));

      expect(screen.queryByTestId('team-card-running-team')).not.toBeInTheDocument();
      expect(localStorage.getItem('team-section-expanded')).toBe('false');
    });
  });
});
