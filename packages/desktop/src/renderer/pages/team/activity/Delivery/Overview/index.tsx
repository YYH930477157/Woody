/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Input, Message, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { useLayoutContext } from '@/renderer/hooks/context/LayoutContext';
import type { ITeamSlotWork, TTeam } from '@/common/types/team/teamTypes';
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
  onOpenMember: (slotId: string) => void;
};

/** "Give the team a requirement": a message to the lead, who confirms its understanding first. */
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
        autoSize={{ minRows: 2, maxRows: 6 }}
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
      <Button type='primary' loading={sending} disabled={!text.trim()} onClick={() => void send()}>
        {t('team.overview.composer.send')}
      </Button>
    </div>
  );
};

/**
 * The team overview: what waits for the user, the requirements by stage from confirmation to
 * acceptance, what each member does, and one requirement in detail.
 */
const TeamOverview: React.FC<Props> = ({ team, projectId, slotWorkBySlot, reworkLimit, onOpenMember }) => {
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

  const [selectedKey, setSelectedKey] = useState<string>();
  const selected =
    cards.find((card) => card.item.key === selectedKey) ?? cards.find((card) => card.waiting) ?? cards[0];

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
      className={isMobile ? 'flex h-full min-w-0 flex-col overflow-auto' : 'flex h-full min-w-0'}
      data-testid='team-overview'
    >
      <div className={isMobile ? 'flex min-w-0 flex-col' : 'flex min-w-0 flex-1 flex-col'}>
        <div className='flex min-h-0 flex-1 flex-col gap-16px overflow-auto p-16px'>
          <OverviewInbox
            entries={inbox}
            titleOf={titleOf}
            nameOf={nameOf}
            onSelect={setSelectedKey}
            onOpenQuestion={questionContext?.reopen}
          />
          {loading ? (
            <div className='flex justify-center py-24px'>
              <Spin />
            </div>
          ) : (
            <OverviewColumns
              cards={cards}
              selectedKey={selected?.item.key}
              reworkLimit={reworkLimit}
              nameOf={nameOf}
              onSelect={setSelectedKey}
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
        <div className='shrink-0 b-t-1 b-t-solid b-t-b-base p-12px'>
          <RequestComposer teamId={team.id} />
        </div>
      </div>
      <aside
        className={
          isMobile ? 'shrink-0 b-t-1 b-t-solid b-t-b-base' : 'w-380px shrink-0 overflow-auto b-l-1 b-l-solid b-l-b-base'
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
          onOpenQuestion={questionContext?.reopen}
        />
      </aside>
    </div>
  );
};

export default TeamOverview;
