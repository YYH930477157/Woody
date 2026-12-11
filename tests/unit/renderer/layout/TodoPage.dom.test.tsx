import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TodoPage from '@/renderer/pages/todo';
import type { ITodoItem, TodoSkippedEmail } from '@/common/types/todo/todoTypes';
import type { TTeam } from '@/common/types/team/teamTypes';
import { workbenchFor, type WorkbenchTodoKey } from '@/common/types/todo/workbench';
import { toWorkbench, type WorkbenchEntry } from '@/renderer/pages/todo/workbench/useWorkbenches';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  status: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  setDone: vi.fn(),
  skippedEmails: vi.fn(),
  restoreEmail: vi.fn(),
  dismissEmail: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  planeConfig: vi.fn(),
  planeSync: vi.fn(),
  planeStates: vi.fn(),
  planeSetState: vi.fn(),
  planeComment: vi.fn(),
  navigate: vi.fn(),
  workbenches: [] as WorkbenchEntry[],
}));

vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));

vi.mock('@/renderer/pages/todo/workbench/useWorkbenches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/pages/todo/workbench/useWorkbenches')>();
  return {
    ...actual,
    useWorkbenches: () => ({
      workbenches: mocks.workbenches,
      workbenchOf: (todo: WorkbenchTodoKey) => workbenchFor(todo, mocks.workbenches),
      refresh: vi.fn(),
    }),
  };
});

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return {
    ...actual,
    Message: { ...actual.Message, error: mocks.error, success: mocks.success, warning: mocks.warning },
  };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    todo: {
      list: { invoke: mocks.list },
      status: { invoke: mocks.status },
      create: { invoke: mocks.create },
      update: { invoke: mocks.update },
      setDone: { invoke: mocks.setDone },
      skippedEmails: { invoke: mocks.skippedEmails },
      restoreEmail: { invoke: mocks.restoreEmail },
      dismissEmail: { invoke: mocks.dismissEmail },
    },
    plane: {
      config: { invoke: mocks.planeConfig },
      sync: { invoke: mocks.planeSync },
      states: { invoke: mocks.planeStates },
      setState: { invoke: mocks.planeSetState },
      comment: { invoke: mocks.planeComment },
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => ({ isMobile: false }),
}));

beforeEach(() => {
  // jsdom has no matchMedia; Arco's Form grid subscribes to it.
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  vi.clearAllMocks();
  mocks.list.mockResolvedValue([]);
  mocks.status.mockResolvedValue(null);
  mocks.create.mockResolvedValue(undefined);
  mocks.update.mockResolvedValue(undefined);
  mocks.setDone.mockResolvedValue(undefined);
  mocks.skippedEmails.mockResolvedValue([]);
  mocks.restoreEmail.mockResolvedValue(null);
  mocks.dismissEmail.mockResolvedValue(true);
  mocks.planeConfig.mockResolvedValue({ connections: [], encryption_available: true });
  mocks.workbenches = [];
});

async function openEditor() {
  render(<TodoPage />);
  await screen.findByText('todo.empty');
  fireEvent.click(screen.getByRole('button', { name: 'todo.new' }));
  const title = screen.getByPlaceholderText('todo.titlePlaceholder');
  fireEvent.change(title, { target: { value: 'Reply' } });
  return title;
}

describe('Todo editor saving', () => {
  it.each([
    [undefined, undefined],
    ['todo.editor.statusActive', 'pending'],
    ['todo.editor.statusWaiting', 'waiting'],
  ])('only reopens a finished todo when status is explicitly selected: %s', async (label, status) => {
    mocks.list.mockResolvedValue([
      {
        id: 'finished',
        title: 'Finished item',
        status: 'done',
        source: 'manual',
        created_at: 1,
        updated_at: 1,
        completed_at: 2,
      },
    ]);
    render(<TodoPage />);
    fireEvent.click(await screen.findByText('todo.tab.done'));
    await screen.findByText('Finished item');
    fireEvent.click(screen.getByRole('button', { name: 'todo.edit' }));
    fireEvent.change(await screen.findByDisplayValue('Finished item'), { target: { value: 'Edited item' } });
    if (label) fireEvent.click(screen.getByText(label));
    fireEvent.click(screen.getByRole('button', { name: 'todo.save' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'finished', title: 'Edited item', status })
    );
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty('completed_at');
  });

  it('ignores repeated Enter presses while a create request is pending', async () => {
    let finishSave!: () => void;
    mocks.create.mockReturnValue(
      new Promise<void>((resolve) => {
        finishSave = resolve;
      })
    );
    const title = await openEditor();

    fireEvent.keyDown(title, { key: 'Enter', keyCode: 13 });
    fireEvent.keyDown(title, { key: 'Enter', keyCode: 13 });
    fireEvent.click(screen.getByRole('button', { name: 'todo.save' }));

    expect(mocks.create).toHaveBeenCalledTimes(1);
    await act(async () => finishSave());
    await waitFor(() => expect(screen.queryByPlaceholderText('todo.titlePlaceholder')).toBeNull());
  });

  it('allows retry after a failed create request', async () => {
    mocks.create.mockRejectedValueOnce(new Error('backend unavailable')).mockResolvedValueOnce(undefined);
    const title = await openEditor();

    fireEvent.keyDown(title, { key: 'Enter', keyCode: 13 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'todo.save' })).not.toHaveClass('arco-btn-loading'));
    fireEvent.keyDown(title, { key: 'Enter', keyCode: 13 });

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
    expect(mocks.error).toHaveBeenCalledWith('todo.opFailed');
  });
});

describe('Email scan corrections', () => {
  const skipped: TodoSkippedEmail = {
    message_id: 'm1',
    subject: 'Weekly report summary',
    from: 'Wang',
    received_at: 1_700_000_000_000,
    reason: 'not_mine',
    owner: 'Zhang',
    note: 'Wang asked Zhang',
    by: 'scan',
    at: 1,
  };

  it('turns a filtered email into a todo', async () => {
    mocks.skippedEmails.mockResolvedValue([skipped]);
    mocks.restoreEmail.mockResolvedValue({ id: 'todo-1', title: 'Weekly report summary' });
    render(<TodoPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'todo.skipped.title' }));
    expect(await screen.findByText('Weekly report summary')).toBeInTheDocument();
    expect(screen.getByText('todo.skipped.reason.not_mine')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'todo.skipped.restore' }));

    expect(await screen.findByDisplayValue('Weekly report summary')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Wang')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'todo.save' }));

    await waitFor(() =>
      expect(mocks.restoreEmail).toHaveBeenCalledWith(
        expect.objectContaining({ message_id: 'm1', title: 'Weekly report summary', requester: 'Wang' })
      )
    );
    expect(mocks.success).toHaveBeenCalledWith('todo.skipped.restored');
  });

  it('removes an email todo the user marks as not theirs', async () => {
    const item: ITodoItem = {
      id: 'todo-7',
      title: 'Summarize the weekly report',
      status: 'pending',
      source: 'email',
      email_ref: { message_id: 'm7', subject: 'Weekly report', from: 'Wang', received_at: 1_700_000_000_000 },
      created_at: 1,
      updated_at: 1,
    };
    mocks.list.mockResolvedValue([item]);
    render(<TodoPage />);

    fireEvent.click(await screen.findByText('Summarize the weekly report'));
    fireEvent.click(await screen.findByRole('button', { name: 'todo.skipped.notMine' }));

    await waitFor(() => expect(mocks.dismissEmail).toHaveBeenCalledWith({ id: 'todo-7' }));
    expect(mocks.success).toHaveBeenCalledWith('todo.skipped.dismissed');
  });
});

describe('Todo heatmap', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const base = { status: 'pending' as const, source: 'manual' as const, created_at: 1, updated_at: 1 };

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('maps open todos by project and deadline and lists the todos behind a pick', async () => {
    // Wide enough for the sidebar, which holds the heatmap entry.
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1100);
    const now = Date.now();
    mocks.list.mockResolvedValue([
      { ...base, id: 'a', title: 'Reply to Li', project: 'Virgo 06', due_at: now - 3 * DAY },
      { ...base, id: 'b', title: 'Send Li the report', project: 'Virgo 06', due_at: null },
      { ...base, id: 'c', title: 'Review Wang draft', project: 'Aries 2', due_at: now + 2 * DAY },
      { ...base, id: 'd', title: 'Finished for Wang', project: 'Aries 2', status: 'done', completed_at: 2 },
    ] satisfies ITodoItem[]);
    render(<TodoPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'todo.heatmap.title' }));
    const matrix = screen.getByText('todo.heatmap.matrixTitle').closest('section')!;
    // One shaded cell per project and deadline that has open todos; the done one stays out.
    expect(within(matrix).getAllByRole('button', { name: 'todo.heatmap.cellTip' })).toHaveLength(3);
    expect(screen.queryByText('Reply to Li')).toBeNull();
    expect(localStorage.getItem('todo.layout')).toBe('heatmap');

    fireEvent.click(within(matrix).getByRole('button', { name: 'Virgo 06' }));
    expect(await screen.findByText('Reply to Li')).toBeInTheDocument();
    expect(screen.getByText('Send Li the report')).toBeInTheDocument();
    expect(screen.queryByText('Review Wang draft')).toBeNull();

    fireEvent.click(within(matrix).getByRole('button', { name: 'todo.heatmap.bucket.overdue' }));
    expect(screen.getByText('Reply to Li')).toBeInTheDocument();
    expect(screen.queryByText('Send Li the report')).toBeNull();

    // Ticking a todo off in the drill-down list marks it done, and it leaves the heatmap.
    fireEvent.click(within(screen.getByText('Reply to Li').closest('[role="button"]')!).getByRole('checkbox'));
    await waitFor(() => expect(mocks.setDone).toHaveBeenCalledWith({ id: 'a', done: true }));
    await waitFor(() => expect(screen.queryByText('Reply to Li')).toBeNull());
    expect(within(matrix).getAllByRole('button', { name: 'todo.heatmap.cellTip' })).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'todo.tab.all' }));
    expect(await screen.findByText('Review Wang draft')).toBeInTheDocument();
    expect(localStorage.getItem('todo.layout')).toBe('list');
  });

  it('opens on the last layout and switches from the narrow view bar', async () => {
    localStorage.setItem('todo.layout', 'heatmap');
    mocks.list.mockResolvedValue([{ ...base, id: 'a', title: 'Reply to Li', requester: 'Li', due_at: null }]);
    render(<TodoPage />);

    expect(await screen.findByText('todo.heatmap.matrixTitle')).toBeInTheDocument();
    expect(screen.getByText('todo.heatmap.hint')).toBeInTheDocument();

    fireEvent.click(screen.getByText('todo.tab.all'));
    expect(await screen.findByText('Reply to Li')).toBeInTheDocument();
    expect(screen.queryByText('todo.heatmap.matrixTitle')).toBeNull();

    fireEvent.click(screen.getByText('todo.heatmap.title'));
    expect(await screen.findByText('todo.heatmap.matrixTitle')).toBeInTheDocument();
  });

  it('filters todos from the top summary metric chips and toggles off on second click', async () => {
    localStorage.setItem('todo.layout', 'heatmap');
    const now = Date.now();
    mocks.list.mockResolvedValue([
      { ...base, id: 'a', title: 'Overdue task', project: 'Virgo 06', due_at: now - 2 * DAY },
      { ...base, id: 'b', title: 'Later task', project: 'Virgo 06', due_at: now + 10 * DAY },
    ] satisfies ITodoItem[]);
    render(<TodoPage />);

    const overdueChip = await screen.findByTestId('todo-heatmap-metric-overdue');
    fireEvent.click(overdueChip);
    expect(await screen.findByText('Overdue task')).toBeInTheDocument();
    expect(screen.queryByText('Later task')).toBeNull();

    fireEvent.click(overdueChip);
    expect(screen.queryByText('Overdue task')).toBeNull();
  });

  it('updates the hover crosshair readout on cell hover and clears it on mouse leave', async () => {
    localStorage.setItem('todo.layout', 'heatmap');
    const now = Date.now();
    mocks.list.mockResolvedValue([
      { ...base, id: 'a', title: 'Overdue task', project: 'Virgo 06', due_at: now - 2 * DAY },
    ] satisfies ITodoItem[]);
    render(<TodoPage />);

    const matrix = (await screen.findByText('todo.heatmap.matrixTitle')).closest('section')!;
    const cell = within(matrix).getByRole('button', { name: 'todo.heatmap.cellTip' });

    fireEvent.mouseEnter(cell);
    expect(screen.getByTestId('todo-heatmap-hover')).toBeInTheDocument();

    // Moving onto a header clears the stale cell readout.
    fireEvent.mouseEnter(within(matrix).getByRole('button', { name: 'Virgo 06' }));
    expect(screen.queryByTestId('todo-heatmap-hover')).toBeNull();
  });
});

describe('Todo projects', () => {
  const base = { status: 'pending' as const, source: 'manual' as const, created_at: 1, updated_at: 1, due_at: null };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('filters by project from the sidebar and starts new todos in that project', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1100);
    mocks.list.mockResolvedValue([
      { ...base, id: 'a', title: 'Flash the firmware', project: 'Virgo 06' },
      { ...base, id: 'b', title: 'Review the draft', project: 'Aries 2' },
      { ...base, id: 'c', title: 'Tidy the share' },
    ] satisfies ITodoItem[]);
    render(<TodoPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'todo.noProject' }));
    expect(await screen.findByText('Tidy the share')).toBeInTheDocument();
    expect(screen.queryByText('Flash the firmware')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Virgo 06' }));
    expect(await screen.findByText('Flash the firmware')).toBeInTheDocument();
    expect(screen.queryByText('Review the draft')).toBeNull();
    expect(screen.queryByText('Tidy the share')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'todo.new' }));
    expect(await screen.findByDisplayValue('Virgo 06')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('todo.titlePlaceholder'), { target: { value: 'Order samples' } });
    fireEvent.click(screen.getByRole('button', { name: 'todo.save' }));

    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Order samples', project: 'Virgo 06' })
      )
    );
  });
});

describe('Plane todos', () => {
  const now = Date.now();
  const planeTodo: ITodoItem = {
    id: 'plane-1',
    title: '显示屏偶发花屏',
    status: 'pending',
    source: 'plane',
    project: '北辰 A1',
    requester: '项目负责人',
    due_at: null,
    plane_ref: {
      connection_id: 'conn_1',
      issue_id: 'i2',
      project_id: 'p1',
      identifier: 'BC-2',
      url: 'https://plane.intranet.test/meter-team/projects/p1/issues/i2',
      state_id: 's-todo',
      state_name: '待处理',
      state_group: 'unstarted',
      kind: 'defect',
      priority: 'urgent',
    },
    created_at: now,
    updated_at: now,
  };
  const manualTodo: ITodoItem = {
    id: 'manual-1',
    title: '手动待办',
    status: 'pending',
    source: 'manual',
    created_at: now,
    updated_at: now,
  };
  const activeConnection = {
    id: 'conn_1',
    name: '内网 Plane',
    url: 'https://plane.intranet.test/meter-team/',
    base_url: 'https://plane.intranet.test',
    workspace_slug: 'meter-team',
    has_token: true,
    active: true,
    user: null,
    last_sync_at: now,
    last_sync_error: null,
    last_sync_count: 1,
  };

  beforeEach(() => {
    mocks.list.mockResolvedValue([planeTodo, manualTodo]);
    mocks.planeConfig.mockResolvedValue({ connections: [activeConnection], encryption_available: true });
    mocks.planeStates.mockResolvedValue([
      { id: 's-todo', name: '待处理', group: 'unstarted' },
      { id: 's-doing', name: '进行中', group: 'started' },
      { id: 's-done', name: '已完成', group: 'completed' },
    ]);
    mocks.planeSetState.mockResolvedValue({ ...planeTodo });
    mocks.planeComment.mockResolvedValue(true);
    mocks.planeSync.mockResolvedValue({
      results: [{ id: 'conn_1', name: '内网 Plane', ok: true, count: 1, added: 0, removed: 0 }],
    });
  });

  const row = (title: string) => screen.getByText(title).closest('[role="button"]') as HTMLElement;

  it('marks work items with kind and identifier and cannot delete them', async () => {
    render(<TodoPage />);
    await screen.findByText('显示屏偶发花屏');
    expect(within(row('显示屏偶发花屏')).getByText('BC-2')).toBeInTheDocument();
    expect(within(row('显示屏偶发花屏')).getByText('待处理')).toBeInTheDocument();
    expect(within(row('显示屏偶发花屏')).queryByRole('button', { name: 'todo.delete' })).toBeNull();
    expect(within(row('手动待办')).getByRole('button', { name: 'todo.delete' })).toBeInTheDocument();
  });

  it('shows the Plane state, link and comment box in the detail and posts a comment', async () => {
    render(<TodoPage />);
    fireEvent.click(await screen.findByText('显示屏偶发花屏'));
    expect(await screen.findByLabelText('todo.plane.state')).toBeInTheDocument();
    expect(screen.queryByText('todo.drawer.status.waiting')).toBeNull();
    expect(screen.getByText('todo.plane.kind.defect')).toBeInTheDocument();
    expect(screen.getByText('todo.plane.priority.urgent')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'todo.plane.open' })).toBeInTheDocument();

    const box = screen.getByLabelText('todo.plane.comment');
    fireEvent.change(box, { target: { value: '已复现，排查中' } });
    fireEvent.click(screen.getByRole('button', { name: 'todo.plane.comment' }));
    await waitFor(() => expect(mocks.planeComment).toHaveBeenCalledWith({ id: 'plane-1', text: '已复现，排查中' }));
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(''));
    expect(mocks.success).toHaveBeenCalledWith('todo.plane.commentSent');
  });

  it('changes the state in Plane from the detail', async () => {
    render(<TodoPage />);
    fireEvent.click(await screen.findByText('显示屏偶发花屏'));
    const select = await screen.findByLabelText('todo.plane.state');
    fireEvent.click(select.querySelector('.arco-select-view') ?? select);
    fireEvent.click(await screen.findByText('进行中'));
    await waitFor(() => expect(mocks.planeSetState).toHaveBeenCalledWith({ id: 'plane-1', state_id: 's-doing' }));
    expect(mocks.planeStates).toHaveBeenCalledWith({ id: 'plane-1' });
  });

  it('syncs the active connections from the header', async () => {
    render(<TodoPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'todo.plane.sync' }));
    await waitFor(() => expect(mocks.planeSync).toHaveBeenCalledWith({}));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith('todo.plane.synced'));
  });

  it('hides the sync button when no connection is active', async () => {
    mocks.planeConfig.mockResolvedValue({
      connections: [{ ...activeConnection, active: false }],
      encryption_available: true,
    });
    render(<TodoPage />);
    await screen.findByText('显示屏偶发花屏');
    await waitFor(() => expect(mocks.planeConfig).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'todo.plane.sync' })).toBeNull();
  });

  it('edits only the title and deadline of a work item', async () => {
    render(<TodoPage />);
    await screen.findByText('显示屏偶发花屏');
    fireEvent.click(within(row('显示屏偶发花屏')).getByRole('button', { name: 'todo.edit' }));
    expect(await screen.findByText('todo.plane.editorHint')).toBeInTheDocument();
    expect(screen.queryByText('todo.editor.project')).toBeNull();
    expect(screen.queryByText('todo.editor.requester')).toBeNull();
    expect(screen.queryByText('todo.editor.notes')).toBeNull();
  });

  it("reports Plane's reason when ticking fails", async () => {
    mocks.setDone.mockRejectedValue(new Error('PLANE_NETWORK'));
    render(<TodoPage />);
    await screen.findByText('显示屏偶发花屏');
    fireEvent.click(within(row('显示屏偶发花屏')).getByRole('checkbox'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('todo.plane.errors.NETWORK'));
  });
});

describe('Todos of a workbench', () => {
  const base = { status: 'pending' as const, source: 'manual' as const, created_at: 1, updated_at: 1, due_at: null };
  const team = { id: 'team-1', name: '北辰 A1', workspace: 'D:/work', assistants: [] } as unknown as TTeam;
  const bound = { connection_id: 'c1', project_id: 'p-bc', name: '北辰电表', identifier: 'BCDB' };
  const workbench = toWorkbench(team, [
    { team_id: 'team-1', aliases: ['BC-A1'], plane_projects: [bound], requirements_dir: null, updated_at: 1 },
  ]);
  const planeRef = {
    connection_id: 'c1',
    issue_id: 'i1',
    project_id: 'p-bc',
    identifier: 'BCDB-12',
    url: 'https://plane.example/x',
    state_id: 's',
    state_name: 'Todo',
    state_group: 'unstarted' as const,
    kind: 'defect' as const,
    priority: 'none' as const,
  };
  const todos: ITodoItem[] = [
    { ...base, id: 'a', title: '冻结数据偶发丢失', project: 'bc a1' },
    { ...base, id: 'b', title: '补充掉电测试用例', project: '北辰A1' },
    { ...base, id: 'c', title: '天枢接口评审', project: '天枢' },
    { ...base, id: 'd', title: '显示屏偶发花屏', project: '北辰电表', source: 'plane', plane_ref: planeRef },
  ];

  it('names the workbench in the details and opens it on that todo', async () => {
    mocks.list.mockResolvedValue(todos);
    mocks.workbenches = [workbench];
    render(<TodoPage />);

    fireEvent.click(await screen.findByText('冻结数据偶发丢失'));
    const section = await screen.findByTestId('todo-workbench-section');
    expect(section).toHaveTextContent('北辰 A1');
    fireEvent.click(within(section).getByTestId('todo-open-workbench'));
    expect(mocks.navigate).toHaveBeenCalledWith('/team/team-1?tab=todos&todo=a');

    // A todo of no workbench offers to put it on one.
    fireEvent.click(screen.getByText('天枢接口评审'));
    await waitFor(() => expect(screen.queryByTestId('todo-workbench-section')).toBeNull());
    expect(screen.getByTestId('todo-workbench-assign')).toBeInTheDocument();
  });

  it('places a work item of a bound Plane project on the workbench whatever its project is called', async () => {
    mocks.list.mockResolvedValue(todos);
    mocks.workbenches = [workbench];
    render(<TodoPage />);

    fireEvent.click(await screen.findByText('显示屏偶发花屏'));
    expect(await screen.findByTestId('todo-workbench-section')).toHaveTextContent('北辰 A1');
    expect(screen.queryByTestId('todo-workbench-assign')).toBeNull();
  });

  it('inside a workbench lists only its todos and files new ones under its name', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1100);
    mocks.list.mockResolvedValue(todos);
    render(<TodoPage scope={workbench} />);

    expect(await screen.findByText('冻结数据偶发丢失')).toBeInTheDocument();
    expect(screen.getByText('补充掉电测试用例')).toBeInTheDocument();
    expect(screen.getByText('显示屏偶发花屏')).toBeInTheDocument();
    expect(screen.queryByText('天枢接口评审')).toBeNull();

    fireEvent.click(screen.getByText('冻结数据偶发丢失'));
    // Inside the workbench the details have no link back to it.
    expect(await screen.findByTestId('todo-workbench-section')).toBeInTheDocument();
    expect(screen.queryByTestId('todo-open-workbench')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'todo.new' }));
    expect(await screen.findByDisplayValue('北辰 A1')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('todo.titlePlaceholder'), { target: { value: '整理日冻结需求' } });
    fireEvent.click(screen.getByRole('button', { name: 'todo.save' }));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ title: '整理日冻结需求', project: '北辰 A1' })
      )
    );
  });
});
