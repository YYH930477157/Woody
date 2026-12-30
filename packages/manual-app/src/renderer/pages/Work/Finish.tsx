/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Input, Message, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualDecision, ManualQuestions, ManualState, ManualView } from '@/common/types/todo/manualRun';
import { MANUAL_K } from '@renderer/pages/team/Workbench/DocsTab/ManualRun/useManualRun';
import type { Project } from '../../../shared/types';
import { chapterName, questionText } from '../../../shared/words';
import Book from '../../components/book/Book';
import { appError } from '../../hooks/appError';
import styles from './Finish.module.css';

const K = 'manualApp.finish';

/** Questions of the checklists the code does not answer. */
const openQuestions = ({ differences }: ManualQuestions) => differences.filter(({ ref }) => ref.startsWith('Q'));
/** All decisions there are, as saving replaces them. */
const decisionsOf = ({ differences, chapters }: ManualQuestions) => ({
  decisions: Object.fromEntries(
    differences.flatMap(({ ref, decision }): [string, ManualDecision][] => (decision ? [[ref, decision]] : []))
  ),
  chapters: Object.fromEntries(
    chapters.flatMap(({ id, choice }): [string, 'keep' | 'delete'][] => (choice ? [[id, choice]] : []))
  ),
});

type Act = (action: () => Promise<void>) => Promise<void>;

/** What the code does not tell and the user may know. Nothing is asked for: the manual is done without it. */
function Unanswered({ id, stamp, act, busy }: { id: string; stamp: string; act: Act; busy: boolean }) {
  const { t } = useTranslation();
  const { data } = useSWR(`manual-app/questions/${id}/${stamp}`, () =>
    ipcBridge.manualRun.questions.invoke({ team_id: id })
  );
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const questions = data ? openQuestions(data) : [];
  if (!data || questions.length === 0) return null;
  const given = Object.entries(answers).filter(([, value]) => value.trim());
  const open = questions.filter(({ decision }) => decision?.choice !== 'value').length;
  const send = () =>
    act(async () => {
      const { decisions, chapters } = decisionsOf(data);
      for (const [ref, value] of given) decisions[ref] = { choice: 'value', value: value.trim() };
      await ipcBridge.manualRun.decide.invoke({ team_id: id, decisions, chapters });
      setAnswers({});
    });
  return (
    <section className={styles.part} data-testid='finish-questions'>
      <h2>{open > 0 ? t(`${K}.open`, { count: open }) : t(`${K}.openNone`)}</h2>
      <p>{t(`${K}.openHint`)}</p>
      {questions.map(({ ref, title, module, note, decision }) => (
        <div key={ref} className={styles.fill}>
          <label htmlFor={`open-${ref}`}>
            {questionText(title)}
            <small>{chapterName(module)}</small>
          </label>
          {note && <p>{note}</p>}
          <Input
            id={`open-${ref}`}
            value={answers[ref] ?? (decision?.choice === 'value' ? decision.value : '')}
            placeholder={t(`${K}.openPlaceholder`)}
            data-testid={`open-${ref}`}
            onChange={(value) => setAnswers((before) => ({ ...before, [ref]: value }))}
          />
        </div>
      ))}
      {given.length > 0 && (
        <div className={styles.send}>
          <Button type='primary' loading={busy} data-testid='finish-answer' onClick={() => void send()}>
            {t(`${K}.answer`, { count: given.length })}
          </Button>
        </div>
      )}
    </section>
  );
}

function Change({ id, run, act, busy }: { id: string; run: ManualView; act: Act; busy: boolean }) {
  const { t } = useTranslation();
  const [chapter, setChapter] = useState(run.chapters[0]?.id);
  const [wish, setWish] = useState('');
  if (!chapter) return null;
  return (
    <section className={styles.part} data-testid='finish-change'>
      <h2>{t(`${K}.change`)}</h2>
      <p>{t(`${K}.changeHint`)}</p>
      <div className={styles.change}>
        <Select
          value={chapter}
          aria-label={t(`${K}.chapter`)}
          options={run.chapters.map(({ id: value, title }) => ({ value, label: chapterName(title) }))}
          onChange={setChapter}
        />
        <Input
          value={wish}
          aria-label={t(`${K}.change`)}
          placeholder={t(`${K}.changePlaceholder`)}
          data-testid='finish-wish'
          onChange={setWish}
        />
        <Button
          loading={busy}
          disabled={!wish.trim()}
          data-testid='finish-revise'
          onClick={() =>
            void act(async () => {
              await ipcBridge.manualRun.revise.invoke({ team_id: id, wishes: { [chapter]: wish.trim() } });
              setWish('');
            })
          }
        >
          {t(`${K}.rewrite`)}
        </Button>
      </div>
    </section>
  );
}

export type FinishProps = {
  project: Project;
  state: ManualState & { run: ManualView };
  stamp: string;
  spent_ms: number;
  /** The Word file is being made. */
  isBuilding: boolean;
  /** The manual was there before the page was opened: no need to bind the book again. */
  isStill: boolean;
  onStarted: () => void;
  onUpdate: (whole: boolean) => void;
  onLook: (at: 'differences' | 'chapters') => void;
  onRestart: () => void;
};

/** The finished manual: to open it, to fill in what the code does not tell, and to have a chapter changed. */
export default function Finish({
  project,
  state: { run },
  stamp,
  spent_ms,
  isBuilding,
  isStill,
  onStarted,
  onUpdate,
  onLook,
  onRestart,
}: FinishProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const { built } = run;
  const act: Act = async (action) => {
    setBusy(true);
    try {
      await action();
      onStarted();
    } catch (error) {
      console.error('[ManualApp] the manual could not be changed:', error);
      Message.error(appError(t, error));
    } finally {
      setBusy(false);
    }
  };
  const open = (action: Promise<void>): void => {
    action.catch((error: unknown) => {
      console.error('[ManualApp] opening failed:', error);
      Message.error(t('manualApp.errors.open'));
    });
  };
  const chapters = run.chapters.length;
  const minutes = Math.max(1, Math.round(spent_ms / 60_000));
  return (
    <div className={styles.finish} data-testid={isBuilding ? 'building' : 'finish'}>
      <div className={styles.book}>
        <Book
          name={project.name}
          chapters={chapters || run.written.total}
          date={dayjs().format('YYYY-MM-DD')}
          isStill={isStill}
        />
      </div>
      {isBuilding || !built ? (
        <div className={styles.after}>
          <h1>{t(`${K}.building`)}</h1>
          <p>{t(`${K}.buildingHint`)}</p>
        </div>
      ) : (
        <div className={`${styles.after} ${isStill ? '' : styles.later}`}>
          <h1>{t(`${K}.${built.draft ? 'draft' : 'title'}`)}</h1>
          <p>
            {spent_ms > 0
              ? t(`${K}.summary`, { count: chapters, minutes })
              : t(`${K}.summaryShort`, { count: chapters })}
          </p>
          <div className={styles.acts}>
            <Button
              type='primary'
              size='large'
              data-testid='finish-open'
              onClick={() => open(ipcBridge.shell.openFile.invoke(built.file))}
            >
              {t(`${K}.word`)}
            </Button>
            <Button size='large' onClick={() => open(ipcBridge.shell.showItemInFolder.invoke(built.file))}>
              {t(`${K}.folder`)}
            </Button>
          </div>
          <p className={styles.file} data-testid='finish-file'>
            {built.file}
          </p>
          {(['problems', 'notes'] as const).map(
            (part) =>
              built[part].length > 0 && (
                <section key={part} className={`${styles.part} ${part === 'problems' ? styles.wrong : ''}`}>
                  <h2>{t(`${MANUAL_K}.${part}Title`)}</h2>
                  <ul data-testid={`finish-${part}`}>
                    {built[part].map((entry) => (
                      <li key={entry}>{entry}</li>
                    ))}
                  </ul>
                </section>
              )
          )}
          {run.list && run.differences > 0 && (
            <section className={styles.part} data-testid='finish-differences'>
              <h2>{t(`${K}.differs`, { count: run.differences })}</h2>
              <p>{t(`${K}.differsHint`)}</p>
              <div className={styles.send}>
                <Button onClick={() => onLook('differences')}>{t(`${K}.look`)}</Button>
              </div>
            </section>
          )}
          <Unanswered id={project.id} stamp={stamp} act={act} busy={busy} />
          <Change id={project.id} run={run} act={act} busy={busy} />
          <div className={styles.more}>
            <Button type='text' data-testid='finish-update' onClick={() => onUpdate(false)}>
              {t(`${K}.update`)}
            </Button>
            {run.only.length > 0 && (
              <Button type='text' data-testid='finish-whole' onClick={() => onUpdate(true)}>
                {t(`${K}.whole`)}
              </Button>
            )}
            <Button type='text' data-testid='finish-layout' onClick={() => onLook('chapters')}>
              {t(`${MANUAL_K}.reviewDecisions`)}
            </Button>
            <Button type='text' onClick={() => open(ipcBridge.shell.openFile.invoke(built.trace))}>
              {t(`${K}.trace`)}
            </Button>
            <Button type='text' data-testid='finish-restart' onClick={onRestart}>
              {t(`${MANUAL_K}.startNew`)}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
