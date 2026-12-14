/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Message, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import type { ITeamSlotWork, ITeamUserQuestion, TTeam } from '@/common/types/team/teamTypes';
import { useTeamTabs } from '../../../hooks/TeamTabsContext';
import { useTeamQuestionContext } from '../../../questions/TeamQuestionContext';
import { useTeamActivityFeed } from '../../useTeamActivityFeed';
import { isVerifierAssistant } from '../deliveryGrouping';
import { useDeliveryBoard } from '../useDeliveryBoard';
import { useProjectGitScope } from './FileDiffList';
import { OverviewColumns, OverviewInbox } from './OverviewBoard';
import OverviewMembers from './OverviewMembers';
import RequirementDetail from './RequirementDetail';
import { buildInbox, buildOverviewCards } from './overviewModel';
import { useTurnHistory } from './useTurnHistory';

const NOW_TICK_MS = 30_000;
const NO_MEMBERS: string[] = [];

type Props = {
  team: TTeam;
  projectId?: string | null;
  slotWorkBySlot: Readonly<Record<string, ITeamSlotWork>>;
  reworkLimit?: number | null;
  focusRequirement?: { key: string; nonce: number } | null;
  onOpenMember: (slotId: string) => void;
};

/** "Give the team a requirement": flat docked bar to the lead, who confirms understanding first. */
const RequestComposer: React.FC<{ teamId: string }> = ({ teamId }) => {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const send = async () => {
    const input = text.trim();
    if (!input) return;
    setSending(true);
    try {
      await ipcBridge.team.sendMessage.invoke({ team_id: teamId, input });
      setText('');
      Message.success(t('team.overview.composer.sent'));
    } catch {
      Message.error(t('team.overview.composer.failed'));
    } finally {
      setSending(false);
    }
  };
  return (
    <div className='flex items-end gap-8px' data-testid='overview-composer'>
      <Input.TextArea
        className='flex-1'
        autoSize={{ minRows: 1, maxRows: 5 }}
        value={text}
        onChange={setText}
        placeholder={t('team.overview.composer.placeholder')}
        onPressEnter={(event) => {
          if (!event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <Button type='primary' size='small' loading={sending} disabled={!text.trim()} onClick={() => void send()}>
        {t('team.overview.composer.send')}
      </Button>
    </div>
  );
};

/**
 * The team overview: flat split-view with waiting actions, grouped requirement pipeline,
 * member 30-minute timelines, and a collapsible sticky-chrome requirement inspector.
 */
const TeamOverview: React.FC<Props> = ({
  team,
  projectId,
  slotWorkBySlot,
  reworkLimit,
  focusRequirement,
  onOpenMember,
}) => {
  const { assistants, colorOf } = useTeamTabs();
  const isMobile = useLayoutContext()?.isMobile ?? false;
  const questionContext = useTeamQuestionContext();
  const questions = useMemo(() => questionContext?.questions ?? [], [questionContext?.questions]);
  const taskFeed = useTeamActivityFeed(team.id, true, 'desc', 'task');
  const messageFeed = useTeamActivityFeed(team.id, true, 'desc', 'message');
  const tasks = taskFeed.tasks;
  const messages = messageFeed.messages;

  const { items } = useDeliveryBoard({
    teamId: team.id,
    workspace: team.workspace,
    tasks,
    messages,
    questions,
    assistants,
    colorOf,
    selectedMembers: NO_MEMBERS,
    sortDirection: 'desc',
  });
  const leadBusy = useMemo(
    () =>
      assistants
        .filter((assistant) => assistant.role === 'leader')
        .some((assistant) => {
          // A paused or blocked lead plans nothing, so its requirements do show as unplanned.
          const state = slotWorkBySlot[assistant.slot_id]?.state;
          return state === 'running' || state === 'starting' || state === 'queued';
        }),
    [assistants, slotWorkBySlot]
  );
  const cards = useMemo(() => buildOverviewCards(items, leadBusy), [items, leadBusy]);
  const inbox = useMemo(() => buildInbox(cards, questions), [cards, questions]);

  const [selectedKey, setSelectedKey] = useState<string | undefined>(
    () => focusRequirement?.key.trim().toUpperCase() || undefined
  );
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const prevTeamId = useRef(team.id);
  useEffect(() => {
    if (prevTeamId.current === team.id) return;
    prevTeamId.current = team.id;
    setSelectedKey(undefined);
  }, [team.id]);
  const handledFocusNonce = useRef<number | null>(focusRequirement ? focusRequirement.nonce : null);
  useEffect(() => {
    if (!focusRequirement || handledFocusNonce.current === focusRequirement.nonce) return;
    handledFocusNonce.current = focusRequirement.nonce;
    const key = focusRequirement.key.trim().toUpperCase();
    if (!key) return;
    setSelectedKey(key);
    setInspectorOpen(true);
  }, [focusRequirement]);
  const selected =
    cards.find((card) => card.item.key === selectedKey) ?? cards.find((card) => card.waiting) ?? cards[0];

  const selectRequirement = useCallback((key: string) => {
    setSelectedKey(key);
    setInspectorOpen(true);
  }, []);
  const openQuestion = useCallback(
    (question: ITeamUserQuestion) => {
      questionContext?.reopen(question);
      onOpenMember(question.slot_id);
    },
    [onOpenMember, questionContext]
  );

  // Every render reads the clock, so anything that just arrived is inside the window; the timer
  // re-renders a quiet overview so the activity bars keep moving.
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((tick) => tick + 1), NOW_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const now = Date.now();
  const turnsBySlot = useTurnHistory(team.id, slotWorkBySlot);

  const nameBySlot = useMemo(
    () => new Map(assistants.map((assistant) => [assistant.slot_id, assistant.assistant_name] as const)),
    [assistants]
  );
  const nameOf = useCallback((slotId: string) => nameBySlot.get(slotId) ?? slotId, [nameBySlot]);
  const verifierSlots = useMemo(
    () => new Set(assistants.filter(isVerifierAssistant).map((assistant) => assistant.slot_id)),
    [assistants]
  );
  const isVerifier = useCallback((slotId: string) => verifierSlots.has(slotId), [verifierSlots]);
  const titleOf = useCallback((key: string) => cards.find((card) => card.item.key === key)?.item.title, [cards]);
  const gitScope = useProjectGitScope(projectId);
  const loading = (taskFeed.isLoading || messageFeed.isLoading) && items.length === 0;

  return (
    <div
      className={isMobile ? 'flex h-full min-w-0 flex-col overflow-auto bg-base' : 'flex h-full min-w-0 bg-base'}
      data-testid='team-overview'
    >
      <div className={isMobile ? 'flex min-w-0 flex-col' : 'flex min-w-0 flex-1 flex-col'}>
        <div className='flex min-h-0 flex-1 flex-col gap-16px overflow-auto p-16px'>
          <OverviewInbox
            entries={inbox}
            titleOf={titleOf}
            nameOf={nameOf}
            onSelect={selectRequirement}
            onOpenQuestion={openQuestion}
          />
          {loading ? (
            <div className='flex justify-center py-24px'>
              <Spin />
            </div>
          ) : (
            <OverviewColumns
              key={team.id}
              cards={cards}
              assistants={assistants}
              selectedKey={selected?.item.key}
              reworkLimit={reworkLimit}
              nameOf={nameOf}
              colorOf={colorOf}
              onSelect={selectRequirement}
              inspectorOpen={!isMobile && inspectorOpen}
              onToggleInspector={isMobile ? undefined : () => setInspectorOpen((open) => !open)}
            />
          )}
          <OverviewMembers
            assistants={assistants}
            colorOf={colorOf}
            isVerifier={isVerifier}
            slotWorkBySlot={slotWorkBySlot}
            tasks={tasks}
            questions={questions}
            turnsBySlot={turnsBySlot}
            now={now}
            onOpenMember={onOpenMember}
          />
        </div>
        <div className='shrink-0 border-t border-solid border-[var(--border-base)] bg-1 px-16px py-10px'>
          <RequestComposer key={team.id} teamId={team.id} />
        </div>
      </div>
      {(isMobile || inspectorOpen) && (
        <aside
          className={
            isMobile
              ? 'shrink-0 border-t border-solid border-[var(--border-base)] bg-1'
              : 'w-368px shrink-0 min-h-0 overflow-hidden border-l border-solid border-[var(--border-base)] bg-1'
          }
        >
          <RequirementDetail
            teamId={team.id}
            card={selected}
            nameOf={nameOf}
            isVerifier={isVerifier}
            hasVerifier={verifierSlots.size > 0}
            gitScope={gitScope}
            onOpenMember={onOpenMember}
            onOpenQuestion={openQuestion}
            onClose={isMobile ? undefined : () => setInspectorOpen(false)}
          />
        </aside>
      )}
    </div>
  );
};

export default TeamOverview;
