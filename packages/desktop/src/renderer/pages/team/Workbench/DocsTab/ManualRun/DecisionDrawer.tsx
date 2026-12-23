/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Input,
  Message,
  Radio,
  Select,
  Spin,
  Tabs,
  Tag,
  Tooltip,
} from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualChapter, ManualChoice, ManualDecision, ManualDifference } from '@/common/types/todo/manualRun';
import { manualError, MANUAL_K } from './useManualRun';

const RUN_K = 'team.workbench.docs.manualRun';

function DifferenceCard({
  difference,
  decision,
  marksNew,
  onChange,
}: {
  /** Tells what an update brought from what was there before. */
  marksNew: boolean;
  difference: ManualDifference;
  decision: ManualDecision | undefined;
  onChange: (next: ManualDecision) => void;
}) {
  const { t } = useTranslation();
  const [evidence, setEvidence] = useState(false);
  const { ref, module, title, requirement, code, note, kind } = difference;
  const written = decision && decision.choice !== 'value' ? difference.writes[decision.choice] : undefined;
  const side = (label: string, text: string) => (
    <div className='flex-1 min-w-0 rd-6px bg-fill-1 px-8px py-6px'>
      <div className='text-12px text-t-tertiary'>{label}</div>
      <div className='text-13px leading-20px text-t-primary whitespace-pre-wrap break-words'>{text || '—'}</div>
    </div>
  );
  return (
    <div
      className='flex flex-col gap-8px p-12px rd-8px border border-solid border-[var(--border-base)]'
      data-testid={`manual-difference-${ref}`}
    >
      <div className='flex items-center gap-8px min-w-0'>
        <Tag size='small' color={difference.suggested ? 'gray' : 'orange'}>
          {t(`${RUN_K}.kind.${kind}`)}
        </Tag>
        {marksNew && difference.isNew && (
          <Tag size='small' color='arcoblue'>
            {t(`${MANUAL_K}.decisions.isNew`)}
          </Tag>
        )}
        <span className='min-w-0 truncate text-13px font-500 text-t-primary'>{title}</span>
        <span className='ms-auto shrink-0 text-12px text-t-tertiary'>{module}</span>
      </div>
      <div className='text-12px leading-18px text-t-secondary'>{t(`${RUN_K}.kindHint.${kind}`)}</div>
      <div className='flex gap-8px max-[720px]:flex-col'>
        {side(t(`${MANUAL_K}.decisions.requirement`), requirement)}
        {side(t(`${MANUAL_K}.decisions.actual`), code)}
      </div>
      {note && (
        <div className='text-12px leading-18px text-t-secondary whitespace-pre-wrap break-words'>
          {t(`${MANUAL_K}.decisions.note`, { note })}
        </div>
      )}
      <div className='text-12px font-500 text-t-primary'>{t(`${MANUAL_K}.decisions.question`)}</div>
      <div className='flex items-center gap-8px flex-wrap'>
        <Radio.Group
          size='small'
          value={decision?.choice}
          onChange={(choice: ManualChoice) => onChange({ choice, value: decision?.value ?? '' })}
        >
          {difference.choices.map((choice) => (
            <Radio key={choice} value={choice} data-testid={`manual-choice-${ref}-${choice}`}>
              {t(`${RUN_K}.choice.${choice}`)}
            </Radio>
          ))}
        </Radio.Group>
        {difference.evidence && (
          <Button size='mini' type='text' className='!ms-auto' onClick={() => setEvidence(!evidence)}>
            {t(`${MANUAL_K}.decisions.evidence`)}
          </Button>
        )}
      </div>
      {written !== undefined && (
        <div
          className='px-8px py-6px rd-6px bg-primary-1 text-12px leading-18px text-t-primary whitespace-pre-wrap break-words'
          data-testid={`manual-writes-${ref}`}
        >
          {written ? t(`${MANUAL_K}.decisions.writes`, { text: written }) : t(`${MANUAL_K}.decisions.writesNothing`)}
        </div>
      )}
      {decision?.choice === 'value' && (
        <Input.TextArea
          value={decision.value}
          autoSize={{ minRows: 1, maxRows: 6 }}
          placeholder={t(`${MANUAL_K}.decisions.valuePlaceholder`)}
          data-testid={`manual-value-${ref}`}
          onChange={(value) => onChange({ choice: 'value', value })}
        />
      )}
      {evidence && (
        <pre className='m-0 px-8px py-6px rd-6px bg-fill-1 font-mono text-12px leading-18px text-t-secondary whitespace-pre-wrap break-all'>
          {`${t(`${MANUAL_K}.decisions.ref`, { ref })}\n${difference.evidence}`}
        </pre>
      )}
    </div>
  );
}

function ChapterList({
  chapters,
  choices,
  onChange,
}: {
  chapters: ManualChapter[];
  choices: Record<string, 'keep' | 'delete'>;
  onChange: (id: string, choice: 'keep' | 'delete' | null) => void;
}) {
  const { t } = useTranslation();
  const gone = removedWith(chapters, choices);
  const source = ({ module, source: from }: ManualChapter) =>
    module
      ? t(`${RUN_K}.chapter.generated`, { module })
      : t(`${RUN_K}.chapter.${from === 'by_hand' ? 'by_hand' : 'fixed'}`);
  return (
    <div className='flex flex-col gap-6px'>
      <div className='text-12px text-t-tertiary'>{t(`${MANUAL_K}.decisions.chaptersHint`)}</div>
      {chapters.map((chapter) => (
        <div key={chapter.id} className='flex items-center gap-8px min-w-0 text-13px'>
          <span className={`flex-1 min-w-0 truncate text-t-primary ${chapter.level > 1 ? 'ps-20px' : ''}`}>
            {chapter.label}
          </span>
          <Select
            size='small'
            className='!w-190px shrink-0'
            disabled={gone.has(chapter.id)}
            value={gone.has(chapter.id) ? 'delete' : (choices[chapter.id] ?? 'source')}
            aria-label={chapter.label}
            data-testid={`manual-chapter-${chapter.id}`}
            options={[
              { value: 'source', label: source(chapter) },
              ...(chapter.module ? [{ value: 'keep', label: t(`${RUN_K}.chapter.keep`) }] : []),
              { value: 'delete', label: t(`${RUN_K}.chapter.delete`) },
            ]}
            onChange={(choice: 'source' | 'keep' | 'delete') =>
              onChange(chapter.id, choice === 'source' ? null : choice)
            }
          />
        </div>
      ))}
    </div>
  );
}

/** Chapters that go because one around them is removed; the list is in the order of the template. */
function removedWith(chapters: ManualChapter[], choices: Record<string, 'keep' | 'delete'>): Set<string> {
  const gone = new Set<string>();
  let level = Infinity;
  for (const chapter of chapters) {
    if (chapter.level > level) gone.add(chapter.id);
    else level = choices[chapter.id] === 'delete' ? chapter.level : Infinity;
  }
  return gone;
}

/** The user's one stop: what to write where list and code differ, and which chapters to leave out. */
export default function DecisionDrawer({
  team_id,
  workbook,
  updating = false,
  onClose,
  onDecided,
}: {
  team_id: string;
  /** The same questions as an Excel file. */
  workbook: string | null;
  /** The manual is being updated: most was decided before. */
  updating?: boolean;
  onClose: () => void;
  onDecided: () => void;
}) {
  const { t } = useTranslation();
  const { data, error } = useSWR(
    `manual-run/questions/${team_id}`,
    () => ipcBridge.manualRun.questions.invoke({ team_id }),
    // What the user chose must not be replaced while the drawer is open.
    { revalidateOnFocus: false, revalidateOnReconnect: false, revalidateIfStale: true, dedupingInterval: 0 }
  );
  const [made, setMade] = useState<Record<string, ManualDecision>>({});
  const [chapters, setChapters] = useState<Record<string, 'keep' | 'delete' | null>>({});
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [busy, setBusy] = useState(false);

  const differences = useMemo(() => data?.differences ?? [], [data]);
  const decisionOf = (difference: ManualDifference): ManualDecision | undefined =>
    made[difference.ref] ??
    difference.decision ??
    (difference.suggested ? { choice: difference.suggested, value: '' } : undefined);
  const chapterChoices = Object.fromEntries(
    (data?.chapters ?? []).flatMap(({ id, choice }): [string, 'keep' | 'delete'][] => {
      const chosen = id in chapters ? chapters[id] : choice;
      return chosen ? [[id, chosen]] : [];
    })
  );
  const gone = removedWith(data?.chapters ?? [], chapterChoices);
  // What differs in a chapter that is not written has nothing to decide.
  const unwritten = new Set(
    (data?.chapters ?? []).filter(({ id }) => gone.has(id) || chapterChoices[id]).map(({ module }) => module)
  );
  const open = differences.filter((difference) => !unwritten.has(difference.module) && !decisionOf(difference));
  const openWithCode = open.filter((difference) => difference.choices.includes('code'));
  const { emptied = [] } = data ?? {};
  // After an update only what is new, or was never decided, needs a look.
  const waiting = differences.filter((difference) =>
    updating ? difference.isNew || (!difference.suggested && !difference.decision) : !difference.suggested
  );
  const shown = onlyOpen ? waiting : differences;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      Message.success(t(`${MANUAL_K}.decisions.saved`));
      onDecided();
    } catch (failure) {
      console.error('[Workbench] saving the decisions failed:', failure);
      Message.error({ content: manualError(t, failure), duration: 8000 });
    } finally {
      setBusy(false);
    }
  };
  const submit = () => {
    // What was only suggested stays a suggestion, as an untouched row of the workbook does.
    const decisions = Object.fromEntries(
      differences.flatMap(({ ref, decision }): [string, ManualDecision][] => {
        const chosen = made[ref] ?? decision;
        return chosen ? [[ref, chosen]] : [];
      })
    );
    if (Object.values(decisions).some(({ choice, value }) => choice === 'value' && !value.trim())) {
      Message.warning(t(`${MANUAL_K}.decisions.valueMissing`));
      return;
    }
    void run(() => ipcBridge.manualRun.decide.invoke({ team_id, decisions, chapters: chapterChoices }));
  };
  const importWorkbook = async () => {
    const picked = await ipcBridge.dialog.showOpen.invoke({
      properties: ['openFile'],
      ...(workbook ? { defaultPath: workbook } : {}),
      filters: [{ name: 'Excel', extensions: ['xlsx', 'xlsm'] }],
    });
    const file = picked?.[0];
    if (file) await run(() => ipcBridge.manualRun.importDecisions.invoke({ team_id, file }));
  };

  return (
    <Drawer
      visible
      width='min(860px, 92vw)'
      title={t(`${MANUAL_K}.decisions.title`)}
      onCancel={onClose}
      footer={
        <div className='flex items-center gap-8px'>
          {workbook && (
            <Button
              size='small'
              onClick={() => void ipcBridge.shell.openFile.invoke(workbook).catch((): undefined => undefined)}
            >
              {t(`${MANUAL_K}.decisions.openWorkbook`)}
            </Button>
          )}
          <Button size='small' disabled={busy} data-testid='manual-import' onClick={() => void importWorkbook()}>
            {t(`${MANUAL_K}.decisions.importWorkbook`)}
          </Button>
          <span className='ms-auto text-12px text-t-tertiary' data-testid='manual-open-count'>
            {open.length > 0 && t(`${MANUAL_K}.decisions.left`, { count: open.length })}
          </span>
          {open.length > 0 && (
            <Tooltip content={t(`${MANUAL_K}.decisions.submitDraftHint`)} mini>
              <Button size='small' disabled={busy} data-testid='manual-draft' onClick={submit}>
                {t(`${MANUAL_K}.decisions.submitDraft`)}
              </Button>
            </Tooltip>
          )}
          <Button
            type='primary'
            size='small'
            loading={busy}
            disabled={!data || open.length > 0}
            data-testid='manual-decide'
            onClick={submit}
          >
            {t(`${MANUAL_K}.decisions.submit`)}
          </Button>
        </div>
      }
    >
      {error ? (
        <div className='text-13px text-danger'>{manualError(t, error)}</div>
      ) : !data ? (
        <Spin className='block mx-auto my-24px' size={20} />
      ) : (
        <Tabs defaultActiveTab='differences'>
          <Tabs.TabPane key='differences' title={t(`${MANUAL_K}.decisions.differences`)}>
            <div className='flex flex-col gap-10px'>
              <div className='text-12px leading-18px text-t-secondary'>{t(`${MANUAL_K}.decisions.hint`)}</div>
              <div className='flex items-center gap-8px'>
                <Radio.Group type='button' size='small' value={onlyOpen} onChange={setOnlyOpen}>
                  <Radio value={true}>
                    {t(`${MANUAL_K}.decisions.${updating ? 'openUpdate' : 'open'}`, { count: waiting.length })}
                  </Radio>
                  <Radio value={false}>{t(`${MANUAL_K}.decisions.all`, { count: differences.length })}</Radio>
                </Radio.Group>
                {openWithCode.length > 0 && (
                  <Button
                    size='small'
                    className='!ms-auto'
                    data-testid='manual-rest-as-code'
                    onClick={() =>
                      setMade((before) => ({
                        ...before,
                        ...Object.fromEntries(
                          openWithCode.map(({ ref }): [string, ManualDecision] => [ref, { choice: 'code', value: '' }])
                        ),
                      }))
                    }
                  >
                    {t(`${MANUAL_K}.decisions.restAsCode`)}
                  </Button>
                )}
              </div>
              {emptied.length > 0 && (
                <Alert
                  type='warning'
                  content={t(`${MANUAL_K}.decisions.emptied`, { list: emptied.join(', ') })}
                  data-testid='manual-emptied'
                />
              )}
              {shown.length === 0 && <Empty description={t(`${MANUAL_K}.decisions.empty`)} />}
              {shown.map((difference) => (
                <DifferenceCard
                  key={difference.ref}
                  difference={difference}
                  decision={decisionOf(difference)}
                  marksNew={updating}
                  onChange={(next) => setMade((before) => ({ ...before, [difference.ref]: next }))}
                />
              ))}
            </div>
          </Tabs.TabPane>
          <Tabs.TabPane key='chapters' title={t(`${MANUAL_K}.decisions.chapters`)}>
            <ChapterList
              chapters={data.chapters}
              choices={chapterChoices}
              onChange={(id, choice) => setChapters((before) => ({ ...before, [id]: choice }))}
            />
          </Tabs.TabPane>
        </Tabs>
      )}
    </Drawer>
  );
}
