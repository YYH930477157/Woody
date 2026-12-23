/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Empty, Message, Spin, Tag, Tooltip } from '@arco-design/web-react';
import { FolderOpen, Refresh } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useSWRConfig } from 'swr';
import { ipcBridge } from '@/common';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { WorkbenchDocument, WorkbenchDocumentList } from '@/common/types/todo/workbench';
import { getConversationCreateErrorMessage } from '@renderer/pages/conversation/utils/conversationCreateError';
import { WORKBENCH_SETTINGS_KEY, type WorkbenchEntry } from '@renderer/pages/todo/workbench/useWorkbenches';
import { addDocExpert, docTaskFileName, docTaskMessage, findDocExpert, type DocTaskKind } from '../docTasks';
import { useWorkbenchDocuments } from '../useWorkbenchData';
import LibraryPanel from './LibraryPanel';
import ManualRun from './ManualRun';
import StartModal from './ManualRun/StartModal';
import UpdateModal from './ManualRun/UpdateModal';
import { useManualRun } from './ManualRun/useManualRun';

const EXT_COLOR: Record<string, string> = {
  docx: 'arcoblue',
  doc: 'arcoblue',
  xlsx: 'green',
  xls: 'green',
  xlsm: 'green',
  csv: 'green',
  pdf: 'red',
  pptx: 'orange',
  ppt: 'orange',
};

/** Ask for a folder and save it as the workbench's requirement folder; false when nothing changed. */
export function useChooseRequirementsFolder(team: TTeam) {
  const { t } = useTranslation();
  const { mutate } = useSWRConfig();
  return async (): Promise<boolean> => {
    const picked = await ipcBridge.dialog.showOpen.invoke({ properties: ['openDirectory'] });
    const dir = picked?.[0];
    if (!dir) return false;
    try {
      await ipcBridge.workbench.save.invoke({ team_id: team.id, requirements_dir: dir, name: team.name });
      await Promise.all([mutate(WORKBENCH_SETTINGS_KEY), mutate(`workbench/documents/${team.id}/requirements`)]);
      Message.success(t('team.workbench.docs.folderSaved'));
      return true;
    } catch (error) {
      console.error('[Workbench] saving the requirement folder failed:', error);
      Message.error(t('team.workbench.saveFailed'));
      return false;
    }
  };
}

/** The button of each of the expert's jobs. */
const TASK_LABELS: Record<DocTaskKind, string> = {
  manual: 'team.workbench.docs.writeManual',
  spec: 'team.workbench.docs.writeSpec',
  check: 'team.workbench.docs.checkRequirements',
};

const formatModified = (at: number, locale: string): string =>
  new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(
    new Date(at)
  );

/** A folder's documents, newest first; a click opens the file in its program. */
export function DocumentList({
  list,
  loading,
  limit,
  empty,
  testId,
}: {
  list: WorkbenchDocumentList | undefined;
  loading: boolean;
  limit?: number;
  empty: string;
  testId: string;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language || 'en-US';
  if (loading && !list) return <Spin className='block mx-auto my-16px' size={18} />;
  const problem = list?.problem;
  if (problem === 'missing' || problem === 'unreadable') {
    return (
      <div className='px-8px py-10px text-12px text-danger' data-testid={`${testId}-problem`}>
        {t(`team.workbench.docs.problem.${problem}`, { dir: list?.dir ?? '' })}
      </div>
    );
  }
  const files = limit ? (list?.files ?? []).slice(0, limit) : (list?.files ?? []);
  if (files.length === 0) {
    return <div className='px-8px py-10px text-12px text-t-tertiary'>{empty}</div>;
  }
  const open = (file: WorkbenchDocument) => {
    ipcBridge.shell.openFile.invoke(file.path).catch((error: unknown) => {
      console.error('[Workbench] opening a document failed:', error);
      Message.error(t('team.workbench.docs.openFailed'));
    });
  };
  return (
    <div className='flex flex-col' data-testid={testId}>
      {files.map((file) => (
        <div
          key={file.path}
          role='button'
          tabIndex={0}
          className='group flex items-center gap-8px px-8px py-6px rd-6px cursor-pointer hover:bg-fill-2'
          data-testid={`${testId}-item`}
          title={file.path}
          onClick={() => open(file)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') open(file);
          }}
        >
          <Tag size='small' color={EXT_COLOR[file.ext] ?? 'gray'} className='!w-46px shrink-0 text-center !px-0'>
            {file.ext.toUpperCase()}
          </Tag>
          <span className='flex-1 min-w-0 truncate text-13px text-t-primary'>{file.relative}</span>
          <span className='shrink-0 text-12px text-t-tertiary'>{formatModified(file.modified_at, locale)}</span>
        </div>
      ))}
      {(list?.truncated || (limit !== undefined && (list?.files.length ?? 0) > limit)) && (
        <div className='px-8px pt-4px text-12px text-t-tertiary'>
          {t('team.workbench.docs.more', { count: (list?.files.length ?? 0) - files.length })}
        </div>
      )}
    </div>
  );
}

/** The requirement folder line: where it is, and the buttons to choose or open it. */
export function RequirementsFolder({ workbench, compact }: { workbench: WorkbenchEntry; compact?: boolean }) {
  const { t } = useTranslation();
  const choose = useChooseRequirementsFolder(workbench.team);
  const dir = workbench.settings.requirements_dir;
  return (
    <div className='flex items-center gap-8px px-10px py-8px rd-8px bg-fill-1 text-12px min-w-0'>
      <span className='shrink-0 text-t-tertiary'>{t('team.workbench.docs.folder')}</span>
      {dir ? (
        <span className='flex-1 min-w-0 truncate font-mono text-t-primary' title={dir} data-testid='workbench-req-dir'>
          {dir}
        </span>
      ) : (
        <span className='flex-1 min-w-0 text-t-tertiary'>{t('team.workbench.docs.folderUnset')}</span>
      )}
      {dir && !compact && (
        <Tooltip content={t('team.workbench.docs.openFolder')} mini>
          <Button
            size='mini'
            type='text'
            icon={<FolderOpen theme='outline' size='14' fill='currentColor' />}
            aria-label={t('team.workbench.docs.openFolder')}
            onClick={() => void ipcBridge.shell.openFile.invoke(dir).catch((): undefined => undefined)}
          />
        </Tooltip>
      )}
      <Button
        size='mini'
        type={dir ? 'secondary' : 'primary'}
        data-testid='workbench-choose-req-dir'
        onClick={() => void choose()}
      >
        {dir ? t('team.workbench.docs.changeFolder') : t('team.workbench.docs.chooseFolder')}
      </Button>
    </div>
  );
}

/**
 * The documentation expert's jobs, and the files the team produced. Each job is a message to the
 * expert with the folders and the file to write; the expert's chat opens afterwards. The expert
 * follows the document standards set in Settings, which the link opens.
 */
export function DocExpertPanel({
  workbench,
  outputs,
  outputsLoading,
  outputLimit,
  onOpenMember,
}: {
  workbench: WorkbenchEntry;
  outputs: WorkbenchDocumentList | undefined;
  outputsLoading: boolean;
  outputLimit?: number;
  onOpenMember: (slot_id: string) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mutate } = useSWRConfig();
  const { team, settings } = workbench;
  const expert = findDocExpert(team);
  const [busy, setBusy] = useState<DocTaskKind | 'add' | null>(null);
  const requirementsDir = settings.requirements_dir;
  const manual = useManualRun(team.id);
  const [starting, setStarting] = useState(false);
  const [updating, setUpdating] = useState(false);

  /** Where the manual goes unless the user says otherwise. */
  const manualOutput = () => {
    const separator = team.workspace.includes('\\') ? '\\' : '/';
    // Never the requirement folder: it only holds what the team was given.
    const dir = outputs?.dir ?? [team.workspace.replace(/[\\/]+$/, ''), '.woody', 'manual'].join(separator);
    return `${dir.replace(/[\\/]+$/, '')}${separator}${docTaskFileName(t, 'manual', team.name)}`;
  };

  const add = async () => {
    setBusy('add');
    try {
      await addDocExpert(team, t('team.workbench.docs.expertName'));
      await mutate(`team/${team.id}`);
      Message.success(t('team.workbench.docs.expertAdded'));
    } catch (error) {
      Message.error(getConversationCreateErrorMessage(error, t));
    } finally {
      setBusy(null);
    }
  };

  const run = async (kind: DocTaskKind) => {
    if (!expert || !requirementsDir) return;
    setBusy(kind);
    try {
      const input = docTaskMessage(t, kind, {
        workbenchName: team.name,
        codeFolder: team.workspace,
        requirementsDir,
        outputDir: outputs?.dir ?? null,
        fileName: docTaskFileName(t, kind, team.name),
      });
      await ipcBridge.team.sendMessageToAgent.invoke({ team_id: team.id, slot_id: expert.slot_id, input });
      Message.success(t('team.workbench.docs.sent', { name: expert.assistant_name }));
      onOpenMember(expert.slot_id);
    } catch (error) {
      console.error('[Workbench] sending the document task failed:', error);
      Message.error(t('team.workbench.docs.sendFailed'));
    } finally {
      setBusy(null);
    }
  };

  // A manual in work has its own card, with what can be done about it.
  const inWork = Boolean(manual.state?.run || manual.state?.drive);
  const jobs: DocTaskKind[] = inWork ? ['spec', 'check'] : ['manual', 'spec', 'check'];
  const disabledReason = !requirementsDir ? t('team.workbench.docs.needFolder') : null;
  const action = (kind: DocTaskKind) => {
    const button = (
      <Button
        size='small'
        type={kind === 'manual' ? 'primary' : 'secondary'}
        loading={busy === kind}
        disabled={Boolean(disabledReason) || (busy !== null && busy !== kind)}
        data-testid={`workbench-doc-${kind}`}
        onClick={() => (kind === 'manual' && manual.state ? setStarting(true) : void run(kind))}
      >
        {t(TASK_LABELS[kind])}
      </Button>
    );
    return disabledReason ? (
      <Tooltip key={kind} content={disabledReason}>
        <span>{button}</span>
      </Tooltip>
    ) : (
      <React.Fragment key={kind}>{button}</React.Fragment>
    );
  };

  return (
    <div
      className='flex flex-col gap-10px p-12px rd-10px border border-solid border-[var(--border-base)]'
      data-testid='workbench-doc-expert'
    >
      <div className='flex items-center gap-8px min-w-0'>
        <span className='shrink-0 text-14px font-600 text-t-primary'>{t('team.workbench.docs.expertName')}</span>
        <span className='min-w-0 truncate text-12px text-t-tertiary'>{t('team.workbench.docs.expertSkills')}</span>
        <Tooltip content={t('team.workbench.docs.standardsHint')} mini>
          <Button
            size='mini'
            type='text'
            className='!ms-auto'
            data-testid='workbench-doc-standards'
            onClick={() => void navigate('/settings/doc-standards')}
          >
            {t('team.workbench.docs.standards')}
          </Button>
        </Tooltip>
        {expert && (
          <Button size='mini' type='text' onClick={() => onOpenMember(expert.slot_id)}>
            {t('team.workbench.docs.openExpert')}
          </Button>
        )}
      </div>
      {expert ? (
        <div className='flex flex-wrap gap-8px'>{jobs.map(action)}</div>
      ) : (
        <div className='flex items-center gap-10px flex-wrap'>
          <span className='text-12px text-t-secondary'>{t('team.workbench.docs.noExpert')}</span>
          <Button
            size='small'
            type='primary'
            loading={busy === 'add'}
            data-testid='workbench-add-doc-expert'
            onClick={() => void add()}
          >
            {t('team.workbench.docs.addExpert')}
          </Button>
        </div>
      )}
      {expert && manual.state && (
        <ManualRun
          team_id={team.id}
          state={manual.state}
          onChanged={() => void manual.refresh()}
          onRestart={() => setStarting(true)}
          onUpdate={() => setUpdating(true)}
        />
      )}
      {updating && manual.state?.run && (
        <UpdateModal
          team_id={team.id}
          run={manual.state.run}
          output={manualOutput()}
          onClose={() => setUpdating(false)}
          onStarted={() => {
            setUpdating(false);
            void manual.refresh();
          }}
        />
      )}
      {starting && manual.state && requirementsDir && (
        <StartModal
          team_id={team.id}
          state={manual.state}
          output={manualOutput()}
          onClose={() => setStarting(false)}
          onStarted={() => {
            setStarting(false);
            void manual.refresh();
          }}
          onWithout={() => {
            setStarting(false);
            void run('manual');
          }}
        />
      )}
      <div className='flex flex-col gap-4px'>
        <div className='text-12px font-500 text-t-tertiary'>{t('team.workbench.docs.outputs')}</div>
        <DocumentList
          list={outputs}
          loading={outputsLoading}
          limit={outputLimit}
          empty={
            outputs?.problem === 'unset' ? t('team.workbench.docs.noOutputFolder') : t('team.workbench.docs.noOutputs')
          }
          testId='workbench-outputs'
        />
      </div>
    </div>
  );
}

/**
 * The 需求文档 tab: the requirement folder and its documents beside the documentation expert, and
 * below them the project's document library.
 */
export default function DocsTab({
  workbench,
  onOpenMember,
}: {
  workbench: WorkbenchEntry;
  onOpenMember: (slot_id: string) => void;
}) {
  const { t } = useTranslation();
  const requirements = useWorkbenchDocuments(workbench.team.id, 'requirements', true);
  const outputs = useWorkbenchDocuments(workbench.team.id, 'output', true);
  const count = requirements.list?.files.length ?? 0;
  return (
    <div className='h-full min-h-0 overflow-y-auto box-border p-16px grid content-start gap-16px grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] max-[960px]:grid-cols-1'>
      <section className='flex flex-col gap-10px min-w-0'>
        <div className='flex items-center gap-8px'>
          <span className='text-15px font-600 text-t-primary'>{t('team.workbench.tabs.docs')}</span>
          <span className='text-12px text-t-tertiary'>{t('team.workbench.docs.count', { count })}</span>
          <Button
            size='mini'
            type='text'
            className='!ms-auto'
            icon={<Refresh theme='outline' size='13' fill='currentColor' />}
            aria-label={t('team.workbench.refresh')}
            onClick={() => {
              void requirements.refresh();
              void outputs.refresh();
            }}
          />
        </div>
        <RequirementsFolder workbench={workbench} />
        {workbench.settings.requirements_dir ? (
          <DocumentList
            list={requirements.list}
            loading={requirements.loading}
            empty={t('team.workbench.docs.empty')}
            testId='workbench-req-docs'
          />
        ) : (
          <Empty description={t('team.workbench.docs.folderHint')} />
        )}
      </section>
      <section className='min-w-0'>
        <DocExpertPanel
          workbench={workbench}
          outputs={outputs.list}
          outputsLoading={outputs.loading}
          onOpenMember={onOpenMember}
        />
      </section>
      <section className='col-span-full min-w-0'>
        <LibraryPanel workbench={workbench} />
      </section>
    </div>
  );
}
