import { Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CloseSmall, Drag, Edit, Plus, Shield } from '@renderer/components/icons';
import classNames from 'classnames';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TeammateStatus } from '@/common/types/team/teamTypes';
import { restrictToHorizontalAxis } from '@/renderer/utils/ui/dndModifiers';
import AgentStatusBadge from '../AgentStatusBadge';
import TeamAgentIdentity from '../TeamAgentIdentity';
import { useTeamTabs } from '../../hooks/TeamTabsContext';
import TeamAddMemberPopover from '../memberPicker/TeamAddMemberPopover';
import TeamLeadTransferConfirmation from './TeamLeadTransferConfirmation';

const TAB_OVERFLOW_THRESHOLD = 10;

type TeamTabViewProps = {
  slot_id: string;
  assistant_name: string;
  assistant_backend: string;
  assistant_id?: string;
  icon?: string;
  conversation_id?: string;
  isActive: boolean;
  status: TeammateStatus;
  isLeader: boolean;
  /** Warm-up failed: grayscale avatar with error corner mark. */
  warmupFailed?: boolean;
  /** Member identity color CSS value (applied to the avatar). */
  color: string;
  /** Number of pending permission confirmations for this agent */
  pendingCount?: number;
  /** Active governance / guardrail alert level on this member slot. */
  governanceAlert?: 'warning' | 'tripped';
  /** A drag is in progress somewhere in the bar: freeze hover affordances so pills don't reflow mid-drag. */
  dragActive: boolean;
  onSwitch: (slot_id: string) => void;
  onRename?: (slot_id: string, new_name: string) => void;
  onRemove?: (slot_id: string) => void;
  onMakeLead?: (slot_id: string) => void;
};

const TeamTabView: React.FC<TeamTabViewProps> = ({
  slot_id,
  assistant_name,
  assistant_backend,
  assistant_id,
  icon,
  conversation_id,
  isActive,
  status,
  isLeader,
  warmupFailed = false,
  color,
  pendingCount = 0,
  governanceAlert,
  dragActive,
  onSwitch,
  onRename,
  onRemove,
  onMakeLead,
}) => {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState(assistant_name);
  const [hovered, setHovered] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Leader stays fixed at index 0 and never takes part in sorting.
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: slot_id,
    disabled: isLeader,
  });

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commitRename = useCallback(() => {
    const nextValue = inputRef.current?.value ?? editValue;
    const trimmed = nextValue.trim();
    setEditing(false);
    if (trimmed && trimmed !== assistant_name && onRename) {
      setEditValue(trimmed);
      onRename(slot_id, trimmed);
    } else {
      setEditValue(assistant_name);
    }
  }, [editValue, assistant_name, slot_id, onRename]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        commitRename();
      } else if (e.key === 'Escape') {
        setEditValue(assistant_name);
        setEditing(false);
      }
    },
    [commitRename, assistant_name]
  );

  const startEditing = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setEditValue(assistant_name);
      setEditing(true);
    },
    [assistant_name]
  );

  // Selected chip uses a neutral active fill with no border ring; inactive chips are
  // transparent with a neutral hover fill. Member color stays on the avatar alone.
  // Dragging runs via dnd-kit sortable: hover reveals the handle inline before the avatar
  // and freezes on non-dragged chips while dragActive is true to avoid reflow jitter.
  const showDragHandle = !isLeader && !editing && ((hovered && !dragActive) || isDragging);
  const showHoverActions = !editing && ((hovered && !dragActive) || isDragging);
  const canMakeLead = !isLeader && Boolean(onMakeLead);
  const leadContextMenu = canMakeLead ? (
    <Menu
      onClickMenuItem={(key) => {
        if (String(key) === 'make-lead') onMakeLead?.(slot_id);
      }}
    >
      <Menu.Item key='make-lead'>{t('team.leadTransfer.makeLeadAction', { defaultValue: 'Make team lead' })}</Menu.Item>
    </Menu>
  ) : null;
  const tabContent = (
    <div
      ref={setNodeRef}
      data-testid={`team-tab-${slot_id}`}
      data-team-tab-role={isLeader ? 'leader' : 'teammate'}
      data-active={isActive ? 'true' : 'false'}
      className={classNames(
        'relative flex items-center gap-6px ps-6px pe-10px h-34px max-w-220px cursor-pointer rounded-8px transition-colors duration-150 shrink-0',
        isActive ? 'bg-active' : 'bg-transparent hover:bg-fill-2'
      )}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.72 : undefined,
        zIndex: isDragging ? 1 : undefined,
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => !editing && onSwitch(slot_id)}
      onDoubleClick={onRename ? startEditing : undefined}
    >
      {showDragHandle && (
        <span
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          role='button'
          aria-label={t('team.reorderMember', { defaultValue: 'Drag to reorder member' })}
          data-testid={`team-tab-drag-${slot_id}`}
          className={`shrink-0 flex items-center justify-center w-14px h-20px text-[color:var(--text-tertiary)] hover:text-[color:var(--text-primary)] ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          style={{ touchAction: 'none' }}
          onClick={(e) => e.stopPropagation()}
        >
          <Drag theme='outline' size='13' fill='currentColor' />
        </span>
      )}
      {editing ? (
        <input
          ref={inputRef}
          className='text-15px flex-1 min-w-0 bg-transparent border-none outline-none text-[color:var(--color-text-1)] p-0'
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          onBlur={commitRename}
          onKeyDown={handleKeyDown}
        />
      ) : (
        <div className='min-w-0 flex-1 flex items-center gap-4px'>
          {pendingCount > 0 && (
            <span
              className='shrink-0 text-14px leading-none animate-wiggle'
              title={`${pendingCount} pending permission request(s)`}
            >
              ‼️
            </span>
          )}
          {governanceAlert && (
            <Tooltip
              content={
                governanceAlert === 'tripped'
                  ? t('team.governance.capsuleAlertTripped')
                  : t('team.governance.capsuleAlertWarning')
              }
            >
              <span
                data-testid={`team-tab-governance-${slot_id}`}
                data-level={governanceAlert}
                className={`shrink-0 inline-flex items-center ${
                  governanceAlert === 'tripped' ? 'text-danger-6' : 'text-warning'
                }`}
              >
                <Shield theme='outline' size='12' fill='currentColor' />
              </span>
            </Tooltip>
          )}
          <TeamAgentIdentity
            assistant_name={assistant_name}
            assistant_backend={assistant_backend}
            assistant_id={assistant_id}
            icon={icon}
            conversation_id={conversation_id}
            color={color}
            avatarSize={22}
            avatarGrayscale={warmupFailed}
            isLeader={isLeader}
            className='min-w-0 flex-1 !gap-6px'
            nameClassName='text-13px font-500 text-t-primary whitespace-nowrap overflow-hidden text-ellipsis select-none'
            nameTestId={`team-tab-name-${slot_id}`}
            avatarOverlay={
              warmupFailed ? (
                <span
                  data-testid={`team-tab-failed-${slot_id}`}
                  className='absolute -end-2px -bottom-2px w-12px h-12px rounded-full flex items-center justify-center text-9px font-700 text-white'
                  style={{ background: 'var(--danger)', border: '1.5px solid var(--bg-base)' }}
                >
                  !
                </span>
              ) : (
                <AgentStatusBadge status={status} testId={`team-tab-status-${slot_id}`} />
              )
            }
          />
        </div>
      )}
      {/* hover 时胶囊变宽、露出操作按钮；失焦则收起（胶囊变窄，只剩头像+文字）。拖拽期间冻结，避免布局跳动。 */}
      {showHoverActions && onRename && (
        <span
          data-testid={`team-tab-edit-${slot_id}`}
          className='shrink-0 flex items-center justify-center w-20px h-20px rounded-6px text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-3)] hover:text-[color:var(--text-primary)] transition-colors duration-150'
          onClick={startEditing}
        >
          <Edit theme='outline' size='13' fill='currentColor' />
        </span>
      )}
      {showHoverActions && !isLeader && onRemove && (
        <span
          data-testid={`team-tab-remove-${slot_id}`}
          className='shrink-0 flex items-center justify-center w-20px h-20px rounded-6px text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-3)] hover:text-[color:var(--color-danger-6)] transition-colors duration-150'
          onClick={(e) => {
            e.stopPropagation();
            onRemove(slot_id);
          }}
        >
          <CloseSmall theme='outline' size='14' fill='currentColor' />
        </span>
      )}
    </div>
  );
  if (!canMakeLead) return tabContent;
  return (
    <Dropdown trigger='contextMenu' droplist={leadContextMenu} position='br'>
      {tabContent}
    </Dropdown>
  );
};

type TeamTabsProps = {
  onTabClick?: (slot_id: string) => void;
  /** Pending permission confirmation counts per assistant slot ID */
  pendingCounts?: Map<string, number>;
  /** 团队 warmup 进行中：禁用改成员（添加/移除/重命名）——PRD 第 7 节要求。 */
  warmingUp?: boolean;
  /** warmup 失败的成员 slot：胶囊头像标红提示，引导用户移除/换模型自救。 */
  failedSlotIds?: Set<string>;
  /** Active governance / guardrail alert level per member slot. */
  governanceAlertBySlot?: ReadonlyMap<string, 'warning' | 'tripped'>;
};

/**
 * Whether team member mutations (add, remove, rename) are disabled.
 * Only blocked while the initial team warmup is in progress; once warmup
 * finishes (ready or failed), member operations stay enabled because the
 * backend serializes them and users may need to remove failed members.
 */
export function isTeamMemberOpsDisabled(warmingUp: boolean): boolean {
  return warmingUp;
}

/**
 * Tab bar for team mode showing assistant tabs with status badges.
 * Supports scroll overflow with fade indicators.
 */
const TeamTabs: React.FC<TeamTabsProps> = ({
  onTabClick,
  pendingCounts,
  warmingUp = false,
  failedSlotIds,
  governanceAlertBySlot,
}) => {
  const { t } = useTranslation();
  const {
    assistants,
    activeSlotId,
    statusMap,
    switchTab,
    renameAssistant,
    removeAssistant,
    setLeadAssistant,
    membershipMutationBusy,
    reorderAssistants,
    addAssistant,
    colorOf,
  } = useTeamTabs();
  const memberOpsDisabled = isTeamMemberOpsDisabled(warmingUp);
  const leadTransferDisabled = warmingUp || membershipMutationBusy;
  const tabsContainerRef = useRef<HTMLDivElement>(null);
  const [showLeftFade, setShowLeftFade] = useState(false);
  const [showRightFade, setShowRightFade] = useState(false);
  // 拖拽进行中：冻结所有胶囊的 hover 增宽（改名/移除按钮），否则拖动经过时
  // 目标胶囊变宽→布局跳→hover 丢失→又变窄，形成闪烁循环。
  const [dragActive, setDragActive] = useState(false);
  const [pendingLeadTransfer, setPendingLeadTransfer] = useState<{
    slotId: string;
    currentLeadName: string;
    nextLeadName: string;
  } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  // Only teammates are sortable; the leader pill is rendered outside the sortable id list.
  const sortableIds = useMemo(
    () => assistants.filter((assistant) => assistant.role !== 'leader').map((assistant) => assistant.slot_id),
    [assistants]
  );

  const updateTabOverflow = useCallback(() => {
    const container = tabsContainerRef.current;
    if (!container) return;
    const hasOverflow = container.scrollWidth > container.clientWidth + 1;
    setShowLeftFade(hasOverflow && container.scrollLeft > TAB_OVERFLOW_THRESHOLD);
    setShowRightFade(
      hasOverflow && container.scrollLeft + container.clientWidth < container.scrollWidth - TAB_OVERFLOW_THRESHOLD
    );
  }, []);

  useEffect(() => {
    const container = tabsContainerRef.current;
    if (!container) return;
    container.addEventListener('scroll', updateTabOverflow, { passive: true });
    window.addEventListener('resize', updateTabOverflow);
    const observer = new ResizeObserver(updateTabOverflow);
    observer.observe(container);
    updateTabOverflow();
    return () => {
      container.removeEventListener('scroll', updateTabOverflow);
      window.removeEventListener('resize', updateTabOverflow);
      observer.disconnect();
    };
  }, [updateTabOverflow]);

  const handleDragStart = useCallback(() => setDragActive(true), []);

  const handleDragEnd = useCallback(
    ({ active, over }: DragEndEvent) => {
      setDragActive(false);
      if (!over || active.id === over.id) return;
      reorderAssistants(String(active.id), String(over.id));
    },
    [reorderAssistants]
  );

  const handleDragCancel = useCallback(() => setDragActive(false), []);

  const handleMakeLead = useCallback(
    (slot_id: string) => {
      if (!setLeadAssistant || leadTransferDisabled) return;
      const currentLead = assistants.find((assistant) => assistant.role === 'leader');
      const nextLead = assistants.find((assistant) => assistant.slot_id === slot_id);
      if (!currentLead || !nextLead || nextLead.role === 'leader') return;
      setPendingLeadTransfer({
        slotId: slot_id,
        currentLeadName: currentLead.assistant_name,
        nextLeadName: nextLead.assistant_name,
      });
    },
    [assistants, leadTransferDisabled, setLeadAssistant, t]
  );

  if (assistants.length === 0) return null;

  return (
    <div
      data-testid='team-tab-bar'
      className='relative shrink-0 bg-1 border-t border-x border-b border-solid border-[color:var(--border-base)]'
    >
      <div className='relative flex items-stretch min-h-48px'>
        {/* 可横向滚动的成员胶囊列表 */}
        <div
          ref={tabsContainerRef}
          className='flex items-center gap-6px flex-1 min-w-0 overflow-x-auto overflow-y-hidden py-8px px-12px [scrollbar-width:none]'
        >
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToHorizontalAxis]}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={handleDragCancel}
          >
            <SortableContext items={sortableIds} strategy={horizontalListSortingStrategy}>
              {assistants.map((assistant) => {
                const statusInfo = statusMap.get(assistant.slot_id);
                return (
                  <TeamTabView
                    key={assistant.slot_id}
                    slot_id={assistant.slot_id}
                    assistant_name={assistant.assistant_name}
                    assistant_backend={assistant.assistant_backend}
                    assistant_id={assistant.assistant_id}
                    icon={assistant.icon}
                    conversation_id={assistant.conversation_id}
                    isActive={assistant.slot_id === activeSlotId}
                    status={statusInfo?.status ?? assistant.status}
                    isLeader={assistant.role === 'leader'}
                    warmupFailed={failedSlotIds?.has(assistant.slot_id) ?? false}
                    color={colorOf(assistant.slot_id)}
                    pendingCount={pendingCounts?.get(assistant.slot_id) ?? 0}
                    governanceAlert={governanceAlertBySlot?.get(assistant.slot_id)}
                    dragActive={dragActive}
                    onSwitch={(slot_id) => {
                      switchTab(slot_id);
                      onTabClick?.(slot_id);
                    }}
                    onRename={
                      renameAssistant && !memberOpsDisabled ? (sid, name) => void renameAssistant(sid, name) : undefined
                    }
                    onRemove={removeAssistant && !memberOpsDisabled ? (sid) => void removeAssistant(sid) : undefined}
                    onMakeLead={
                      setLeadAssistant && !leadTransferDisabled && assistant.role !== 'leader'
                        ? handleMakeLead
                        : undefined
                    }
                  />
                );
              })}
            </SortableContext>
          </DndContext>
        </div>
        {/* 两侧渐隐提示「还有更多」，只覆盖滚动区、不盖固定的添加入口 */}
        {showLeftFade && (
          <div
            className='pointer-events-none absolute start-0 top-0 bottom-0 w-28px z-10'
            style={{ background: 'linear-gradient(90deg, var(--color-bg-1), transparent)' }}
          />
        )}
        {showRightFade && (
          <div
            className='pointer-events-none absolute top-0 bottom-0 w-28px z-10'
            style={{
              right: 'var(--team-add-w, 132px)',
              background: 'linear-gradient(270deg, var(--color-bg-1), transparent)',
            }}
          />
        )}
        {/* 固定在最右、不随列表滚动的「添加成员」；左侧一根分隔线与成员列表隔开，按钮本身无边框。 */}
        {addAssistant ? (
          <div className='flex items-center shrink-0 border-s border-solid border-[color:var(--border-base)] px-8px'>
            <TeamAddMemberPopover disabled={memberOpsDisabled}>
              <button
                type='button'
                disabled={memberOpsDisabled}
                data-testid='team-tab-add-member'
                // 禁用态：只把文字调浅，位置/尺寸/背景/边框都不变。
                // 原生 <button>:disabled 会叠加浏览器默认灰底 + 收缩高度，className 的 appearance/bg
                // 在禁用态下可能被 UA 样式盖过；这里用内联 style 强制关掉原生外观并锁定盒模型，保证两态一致。
                style={{
                  appearance: 'none',
                  WebkitAppearance: 'none',
                  background: 'transparent',
                  border: 'none',
                  height: 32,
                  lineHeight: 'normal',
                }}
                className={`flex items-center gap-6px px-10px rounded-8px text-13px font-500 whitespace-nowrap transition-colors duration-150 ${
                  memberOpsDisabled
                    ? 'text-[color:var(--text-disabled)] cursor-not-allowed'
                    : 'text-[color:var(--text-secondary)] hover:text-[color:var(--brand)] hover:bg-[color:var(--bg-2)] cursor-pointer'
                }`}
              >
                <Plus theme='outline' size='15' fill='currentColor' className='leading-none' />
                {t('team.addMember.title', { defaultValue: 'Add member' })}
              </button>
            </TeamAddMemberPopover>
          </div>
        ) : null}
      </div>
      {pendingLeadTransfer && setLeadAssistant && (
        <TeamLeadTransferConfirmation
          visible
          currentLeadName={pendingLeadTransfer.currentLeadName}
          nextLeadName={pendingLeadTransfer.nextLeadName}
          onCancel={() => setPendingLeadTransfer(null)}
          onConfirm={(interruptBusy, busyMembers) =>
            setLeadAssistant(pendingLeadTransfer.slotId, interruptBusy, busyMembers)
          }
        />
      )}
    </div>
  );
};

export default TeamTabs;
