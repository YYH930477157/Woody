/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Empty } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useSWRConfig } from 'swr';
import type { ITodoItem, TodoSkippedEmail } from '@/common/types/todo/todoTypes';
import { belongsToWorkbench } from '@/common/types/todo/workbench';
import { useLayoutContext } from '@renderer/hooks/context/LayoutContext';
import SkippedEmails from './components/SkippedEmails';
import TodoDetail, { TodoDetailPlaceholder } from './components/TodoDetail';
import TodoEditor from './components/TodoEditor';
import TodoHeatmap from './components/TodoHeatmap';
import TodoList, { type TodoRowActions } from './components/TodoList';
import TodoSidebar from './components/TodoSidebar';
import { PlaneSection, PlaneStateSelect } from './plane/PlaneDetail';
import PlaneSyncButton from './plane/PlaneSyncButton';
import { usePlane } from './plane/usePlane';
import { dayLoad, type HeatSelection } from './heatmapModel';
import {
  buildSections,
  filterTodos,
  NO_PROJECT_KEY,
  projectCounts,
  projectNames,
  startOfDay,
  subjectAsTitle,
  viewCounts,
  type TodoGroup,
  type TodoView,
} from './todoModel';
import { useTodos, type TodoDraft } from './useTodos';
import { handoffTargetUrl } from './workbench/handoffProgress';
import { useHandOff } from './workbench/useHandOff';
import { HandoffProgressProvider, useHandoffProgress } from './workbench/useHandoffProgress';
import { useWorkbenches, WORKBENCH_SETTINGS_KEY, type WorkbenchEntry } from './workbench/useWorkbenches';
import WorkbenchAssign from './workbench/WorkbenchAssign';
import WorkbenchSection from './workbench/WorkbenchSection';

// Page widths (px) at which the side columns fit beside a readable list.
const SIDEBAR_MIN_WIDTH = 900;
const DETAIL_COLUMN_MIN_WIDTH = 1240;
const EMPTY_TODOS: ITodoItem[] = [];

/** Whether the grouped list or the heatmap fills the middle column; remembered between visits. */
type TodoLayout = 'list' | 'heatmap';
const LAYOUT_STORAGE_KEY = 'todo.layout';

function readLayout(): TodoLayout {
  try {
    return localStorage.getItem(LAYOUT_STORAGE_KEY) === 'heatmap' ? 'heatmap' : 'list';
  } catch {
    return 'list';
  }
}

type TodoPageProps = {
  /** Inside a workbench: only its todos show, and new todos get its project. */
  scope?: WorkbenchEntry;
  /** A todo to open on arrival. */
  initialSelectedId?: string | null;
};

/**
 * Todo workspace: views, heat calendar and projects on the left, the grouped list or the
 * project x deadline heatmap in the middle, details with steps and the source email on the right.
 * Details name the todo's workbench and hand the todo to its code team.
 */
const TodoPage: React.FC<TodoPageProps> = ({ scope, initialSelectedId = null }) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const locale = i18n?.language || 'en-US';
  const isMobile = useLayoutContext()?.isMobile ?? false;
  const isDesktop = typeof window !== 'undefined' && Boolean((window as { electronAPI?: unknown }).electronAPI);
  const data = useTodos(isDesktop);
  const todos = useMemo(
    () => (scope ? data.todos.filter((item) => belongsToWorkbench(item, scope)) : data.todos),
    [data.todos, scope]
  );
  const { mutate } = useSWRConfig();
  // A sync may rename Plane projects, and with them the names on the workbenches bound to them.
  const planeControls = usePlane(isDesktop, async () => {
    await data.refresh();
    await mutate(WORKBENCH_SETTINGS_KEY);
  });
  const { workbenches, workbenchOf, refresh: refreshWorkbenches } = useWorkbenches(isDesktop && !scope);
  const { handOff, pendingId } = useHandOff(() => void data.refresh());
  const handoffProgress = useHandoffProgress(isDesktop ? todos : EMPTY_TODOS);
  const openHandoff = useCallback(
    (item: ITodoItem) => {
      if (!item.handoff) return;
      void navigate(handoffTargetUrl(item.handoff.team_id, handoffProgress.get(item.id)));
    },
    [handoffProgress, navigate]
  );
  const handoffContext = useMemo(
    () => ({ progress: handoffProgress, onOpen: openHandoff }),
    [handoffProgress, openHandoff]
  );

  const [view, setView] = useState<TodoView>('all');
  const [layout, setLayoutState] = useState<TodoLayout>(readLayout);
  const [heatSelection, setHeatSelection] = useState<HeatSelection | null>(null);
  const [day, setDay] = useState<number | null>(null);
  // A project key (see projectKey); null shows every project.
  const [project, setProject] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  // `restore`: the editor turns a skipped email into a todo.
  const [editor, setEditor] = useState<{ open: boolean; item: ITodoItem | null; restore?: TodoSkippedEmail }>({
    open: false,
    item: null,
  });
  const [skippedOpen, setSkippedOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth));

  useEffect(() => {
    const element = rootRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    setWidth(element.offsetWidth);
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    observer.observe(element);
    return () => observer.disconnect();
  }, [isDesktop]);
  const compact = isMobile || width < SIDEBAR_MIN_WIDTH;
  const detailColumn = !isMobile && width >= DETAIL_COLUMN_MIN_WIDTH;

  const now = Date.now();
  const counts = useMemo(() => viewCounts(todos), [todos]);
  const load = useMemo(() => dayLoad(todos), [todos]);
  const projects = useMemo(() => projectCounts(todos), [todos]);
  const knownProjects = useMemo(() => projectNames(todos), [todos]);
  const heatmap = layout === 'heatmap';
  // The heatmap covers every open todo; the project and search filters still narrow it.
  const openItems = useMemo(
    () => (heatmap ? filterTodos(todos, { view: 'all', day: null, project, query }) : []),
    [heatmap, todos, project, query]
  );
  const sections = useMemo(
    () => buildSections(filterTodos(todos, { view, day, project, query })),
    [todos, view, day, project, query]
  );
  const selected = todos.find((item) => item.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId && !todos.some((item) => item.id === selectedId) && !data.loading) setSelectedId(null);
  }, [todos, selectedId, data.loading]);

  const formatDay = (value: number) =>
    new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(value));

  const groupTitle = (group: TodoGroup) =>
    group === 'today' ? t('todo.group.todayFull', { date: formatDay(now) }) : t(`todo.group.${group}`);

  // New todos follow what is on screen: the picked project and day, or the waiting / focus view.
  const createDefaults = useMemo<Partial<TodoDraft>>(
    () => ({
      due_at: day ?? (view === 'focus' ? startOfDay(Date.now()) : null),
      status: view === 'waiting' ? 'waiting' : 'pending',
      project: project && project !== NO_PROJECT_KEY ? project : (scope?.team.name ?? ''),
    }),
    [day, view, project, scope?.team.name]
  );

  const restoreDefaults = useMemo<Partial<TodoDraft> | undefined>(
    () =>
      editor.restore && {
        title: subjectAsTitle(editor.restore.subject),
        requester: editor.restore.from,
        due_at: null,
        status: 'pending',
      },
    [editor.restore]
  );

  const saveDraft = useCallback(
    async (draft: TodoDraft, existing: ITodoItem | null) => {
      const result = await data.save(draft, existing);
      if (result.ok && result.item) setSelectedId(result.item.id);
      return result.ok;
    },
    [data]
  );

  if (!isDesktop) {
    return (
      <div className='w-full h-full flex-center'>
        <Empty description={t('todo.desktopOnly')} />
      </div>
    );
  }

  const openCreate = () => setEditor({ open: true, item: null });
  const viewTitle = heatmap ? t('todo.heatmap.title') : day !== null ? formatDay(day) : t(`todo.tab.${view}`);

  const setLayout = (next: TodoLayout) => {
    setLayoutState(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      // Storage unavailable: the choice lasts for this visit only.
    }
  };
  const openView = (next: TodoView) => {
    setDay(null);
    setView(next);
    setLayout('list');
  };
  const openHeatmap = () => {
    setDay(null);
    setLayout('heatmap');
  };
  // A picked day is a list of that day's todos.
  const selectDay = (next: number | null) => {
    setDay(next);
    if (next !== null) setLayout('list');
  };
  const rowActions: TodoRowActions = {
    onSelect: (item: ITodoItem) => setSelectedId(item.id),
    onToggle: (item: ITodoItem, done: boolean) => void data.setDone(item, done),
    onUnblock: (item: ITodoItem) => void data.unblock(item),
    onEdit: (item: ITodoItem) => setEditor({ open: true, item }),
    onRemove: (item: ITodoItem) => void data.remove(item),
  };

  const selectedWorkbench = selected ? (scope ?? workbenchOf(selected)) : null;
  const detail = selected && (
    <TodoDetail
      item={selected}
      onClose={detailColumn ? undefined : () => setSelectedId(null)}
      onStatusChange={(status) => void data.setStatus(selected, status)}
      onUnblock={() => void data.unblock(selected)}
      onSubtasksChange={(subtasks) => void data.setSubtasks(selected, subtasks)}
      onEdit={() => setEditor({ open: true, item: selected })}
      onRemove={() => void data.remove(selected)}
      onNotMine={() => void data.dismiss(selected)}
      workbenchSection={
        selectedWorkbench ? (
          <WorkbenchSection
            item={selected}
            workbench={selectedWorkbench}
            pending={pendingId === selected.id}
            progress={handoffProgress.get(selected.id)}
            onHandOff={() => void handOff(selected, selectedWorkbench)}
            onOpenProgress={() => openHandoff(selected)}
            onOpen={
              scope
                ? undefined
                : () =>
                    void navigate(
                      `/team/${selectedWorkbench.team.id}?tab=todos&todo=${encodeURIComponent(selected.id)}`
                    )
            }
          />
        ) : scope ? null : (
          <WorkbenchAssign
            item={selected}
            workbenches={workbenches}
            onAssigned={() => {
              void refreshWorkbenches();
              void data.refresh();
            }}
          />
        )
      }
      planeState={
        selected.plane_ref ? (
          <PlaneStateSelect
            item={{ ...selected, plane_ref: selected.plane_ref }}
            loadStates={planeControls.states}
            onChange={(stateId) => planeControls.setState(selected, stateId)}
          />
        ) : undefined
      }
      planeSection={
        selected.plane_ref ? (
          <PlaneSection
            item={{ ...selected, plane_ref: selected.plane_ref }}
            connectionName={planeControls.connectionOf(selected)?.name ?? null}
            onComment={(text) => planeControls.comment(selected, text)}
          />
        ) : undefined
      }
    />
  );

  return (
    <HandoffProgressProvider value={handoffContext}>
      <div
        ref={rootRef}
        className='relative w-full h-full min-h-0 box-border flex overflow-hidden bg-base text-t-primary'
      >
        {!compact && (
          <TodoSidebar
            view={view}
            counts={counts}
            onViewChange={openView}
            heatmapActive={heatmap}
            onOpenHeatmap={openHeatmap}
            load={load}
            selectedDay={day}
            onSelectDay={selectDay}
            projects={projects}
            selectedProject={project}
            onSelectProject={setProject}
            onCreate={openCreate}
          />
        )}
        <TodoList
          title={viewTitle}
          view={view}
          onViewChange={openView}
          heatmap={heatmap}
          onOpenHeatmap={openHeatmap}
          compact={compact}
          query={query}
          onQueryChange={setQuery}
          dayLabel={day !== null ? formatDay(day) : null}
          onClearDay={() => setDay(null)}
          projectLabel={project === null ? null : project === NO_PROJECT_KEY ? t('todo.noProject') : project}
          onClearProject={() => setProject(null)}
          scanInfo={data.scanInfo}
          scanning={data.scanning}
          onScan={() => void data.scan()}
          syncAction={
            <PlaneSyncButton
              connections={planeControls.active}
              syncing={planeControls.syncing}
              compact={compact}
              onSync={() => void planeControls.sync()}
            />
          }
          skippedCount={scope ? 0 : data.skipped.length}
          onOpenSkipped={() => setSkippedOpen(true)}
          onCreate={openCreate}
          onQuickAdd={
            heatmap || (view === 'done' && day === null)
              ? null
              : (title) =>
                  saveDraft(
                    {
                      title,
                      notes: '',
                      requester: '',
                      project: createDefaults.project ?? '',
                      due_at: createDefaults.due_at ?? null,
                      status: createDefaults.status,
                    },
                    null
                  )
          }
          loading={data.loading}
          hasTodos={todos.length > 0}
          sections={sections}
          groupTitle={groupTitle}
          selectedId={selectedId}
          actions={rowActions}
          count={heatmap ? openItems.length : undefined}
          content={
            heatmap ? (
              <TodoHeatmap
                items={openItems}
                selection={heatSelection}
                onSelect={setHeatSelection}
                selectedId={selectedId}
                actions={rowActions}
                compact={compact}
              />
            ) : undefined
          }
        />
        {detailColumn ? (
          <aside
            className={
              selected
                ? 'w-380px shrink-0 min-h-0 border-l border-[var(--border-base)]'
                : 'w-320px shrink-0 min-h-0 border-l border-[var(--border-base)]'
            }
          >
            {detail || <TodoDetailPlaceholder />}
          </aside>
        ) : (
          detail && (
            <div
              className={
                isMobile
                  ? 'absolute inset-0 z-20'
                  : 'absolute right-0 top-0 bottom-0 z-20 w-380px max-w-full border-l border-[var(--border-base)] shadow-lg'
              }
            >
              {detail}
            </div>
          )
        )}
        <SkippedEmails
          open={skippedOpen}
          emails={data.skipped}
          onClose={() => setSkippedOpen(false)}
          onRestore={(email) => {
            setSkippedOpen(false);
            setEditor({ open: true, item: null, restore: email });
          }}
        />
        <TodoEditor
          open={editor.open}
          item={editor.item}
          defaults={restoreDefaults ?? createDefaults}
          heading={editor.restore ? t('todo.skipped.restore') : undefined}
          projects={knownProjects}
          onCancel={() => {
            // Back to the list the email came from.
            if (editor.restore) setSkippedOpen(true);
            setEditor({ open: false, item: null });
          }}
          onSave={async (draft) => {
            if (editor.restore) {
              const result = await data.restore(editor.restore, draft);
              if (result.ok) {
                if (result.item) setSelectedId(result.item.id);
                setEditor({ open: false, item: null });
              }
              return result.ok;
            }
            const ok = await saveDraft(draft, editor.item);
            if (ok) setEditor({ open: false, item: null });
            return ok;
          }}
        />
      </div>
    </HandoffProgressProvider>
  );
};

export default TodoPage;
