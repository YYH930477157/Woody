import React, { useEffect, useState } from 'react';
import { Alert, Button, Collapse, Select, Spin, Switch, Tag } from '@arco-design/web-react';
import { FullScreen } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { CodebaseMemoryDiagnosis } from '@/common/types/codebaseMemory/types';
import { getArchitectureHostSnapshot, requestArchitectureNavigation } from '@renderer/pages/architecture';
import { useOptionalPreviewContext } from '@renderer/pages/conversation/Preview/context/PreviewContext';
import ArchitectureFile from './ArchitectureFile';
import ModuleList from './ModuleList';
import SkippedFolders from './SkippedFolders';
import { useCodebaseMemory } from './useCodebaseMemory';
import { useModuleList } from './useModuleList';

/** Localized one-line cause for the report the runtime just wrote. */
const CAUSE_KEYS: Record<CodebaseMemoryDiagnosis, string> = {
  'encrypted-for-app': 'conversation.codebaseMemory.causes.encryptedForApp',
  'encrypted-on-disk': 'conversation.codebaseMemory.causes.encryptedOnDisk',
  'permission-denied': 'conversation.codebaseMemory.causes.permissionDenied',
  'missing-binary': 'conversation.codebaseMemory.causes.missingBinary',
  'launcher-missing': 'conversation.codebaseMemory.causes.launcherMissing',
  timeout: 'conversation.codebaseMemory.causes.timeout',
  'worker-crash': 'conversation.codebaseMemory.causes.workerCrash',
  unknown: 'conversation.codebaseMemory.causes.unknown',
};

export type CodebaseMemoryPanelProps = { repoPaths: Record<string, string>; visible?: boolean; refreshToken?: number };

function FolderMemory({
  repoPath,
  visible,
  refreshToken,
}: {
  repoPath: string;
  visible: boolean;
  refreshToken: number;
}) {
  const { t } = useTranslation();
  const preview = useOptionalPreviewContext();
  const state = useCodebaseMemory(repoPath, visible, refreshToken);
  const { status, draft, dirty, loading, busy, error, readFailed, updateDraft, run } = state;
  const indexed = Boolean(status?.config.enabled && status.phase === 'succeeded');
  // Follows every index and generation: both rewrite the status.
  const moduleList = useModuleList(repoPath, visible && indexed, status?.updatedAt);
  const drift = moduleList.cards?.indexDrift;
  const driftTotal = drift ? drift.added + drift.modified + drift.deleted : 0;

  const openFullWorkbench = () => {
    const host = getArchitectureHostSnapshot();
    if (host.inWorkbench) {
      requestArchitectureNavigation({ repoPath });
      return;
    }
    preview?.openPreview('', 'architecture', {
      title: t('conversation.codebaseMemory.workbench.title'),
      architecture: { repoPath },
    });
  };
  const refused = status?.phase === 'failed' && status.precheckRefused === true;
  const activeError =
    error ||
    (refused
      ? t('conversation.codebaseMemory.precheckRefused')
      : status?.reason === 'unreadable'
        ? t('conversation.codebaseMemory.unreadable')
        : status?.error);
  const running = status?.phase === 'running';
  const locked = loading || Boolean(busy) || readFailed || !status;
  const [copied, setCopied] = useState(false);
  const copyDiagnostics = async () => {
    if (!status) return;
    const text = [status.diagnostics, status.diagnosticsPath ? `report: ${status.diagnosticsPath}` : '']
      .filter(Boolean)
      .join('\n\n');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        // file:// renderers do not always expose the async clipboard API.
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // The report stays selectable in the panel when copying is blocked.
    }
  };
  const phaseKeys = {
    idle: 'conversation.codebaseMemory.phase.idle',
    running: 'conversation.codebaseMemory.phase.running',
    succeeded: 'conversation.codebaseMemory.phase.succeeded',
    failed: 'conversation.codebaseMemory.phase.failed',
    cancelled: 'conversation.codebaseMemory.phase.cancelled',
  } as const;
  return (
    <div className='flex flex-col gap-12px'>
      {/* Top status summary & 1-click entry into the full-width native Architecture Workbench */}
      <div className='flex flex-col gap-8px rounded-8px border border-solid border-[var(--border-base)] bg-2 p-10px'>
        <div className='flex items-center justify-between gap-6px'>
          <span className='text-12px font-600 text-t-primary'>
            {t('conversation.codebaseMemory.workbench.sidebarCardTitle')}
          </span>
          {indexed ? (
            driftTotal > 0 ? (
              <Tag size='small' color='orange' data-testid='codebase-sidebar-drift'>
                {t('conversation.codebaseMemory.workbench.driftBadge', { count: driftTotal })}
              </Tag>
            ) : (
              <Tag size='small' color='green'>
                {t('conversation.codebaseMemory.workbench.syncedBadge')}
              </Tag>
            )
          ) : null}
        </div>
        <Button
          size='small'
          type='primary'
          long
          icon={<FullScreen size='13' />}
          disabled={readFailed || !status}
          data-testid='codebase-open-workbench'
          onClick={openFullWorkbench}
        >
          {t('conversation.codebaseMemory.workbench.openWorkbench')}
        </Button>
      </div>
      <div className='text-12px text-t-secondary break-all'>{repoPath}</div>
      <div className='text-12px text-t-secondary'>.woody/codebase-memory.json</div>
      <div className='flex items-center justify-between gap-8px'>
        <span>{t('conversation.codebaseMemory.enabled')}</span>
        <Switch
          aria-label={t('conversation.codebaseMemory.enabled')}
          checked={draft.enabled}
          disabled={locked || running}
          onChange={(enabled) => updateDraft({ ...draft, enabled })}
        />
      </div>
      {/* A wrapping label element would forward each click to the Select's input and close the popup again. */}
      <div className='flex flex-col gap-6px'>
        <span>{t('conversation.codebaseMemory.mode')}</span>
        <Select
          aria-label={t('conversation.codebaseMemory.mode')}
          value={draft.mode}
          disabled={locked || running}
          onChange={(mode: 'fast' | 'moderate' | 'full') => updateDraft({ ...draft, mode })}
          options={[
            { value: 'fast', label: t('conversation.codebaseMemory.modes.fast') },
            { value: 'moderate', label: t('conversation.codebaseMemory.modes.moderate') },
            { value: 'full', label: t('conversation.codebaseMemory.modes.full') },
          ]}
        />
      </div>
      <div className='flex flex-wrap gap-8px'>
        <Button disabled={locked || running || !dirty} loading={busy === 'save'} onClick={() => void run('save')}>
          {t('common.save')}
        </Button>
        {running ? (
          <Button disabled={Boolean(busy)} loading={busy === 'cancel'} onClick={() => void run('cancel')}>
            {t('common.cancel')}
          </Button>
        ) : (
          <Button
            type='primary'
            disabled={locked || dirty || !status?.config.enabled || !status?.available}
            loading={busy === 'start'}
            onClick={() => void run('start')}
          >
            {t('conversation.codebaseMemory.start')}
          </Button>
        )}
        <Button
          disabled={locked || dirty || !status?.config.enabled || !status?.available || status.phase !== 'succeeded'}
          loading={busy === 'openLens'}
          onClick={() => void run('openLens')}
        >
          {t('conversation.codebaseMemory.openLens')}
        </Button>
      </div>
      <div className='text-12px text-t-secondary'>{t('conversation.codebaseMemory.lensHint')}</div>
      <ArchitectureFile
        architecture={status?.architecture}
        disabled={
          locked || running || dirty || !status?.config.enabled || !status?.available || status.phase !== 'succeeded'
        }
        generating={busy === 'architecture'}
        onGenerate={() => void run('architecture')}
      />
      {indexed && (
        <ModuleList
          modules={moduleList.cards?.modules ?? status?.architecture?.modules ?? []}
          state={moduleList}
          disabled={locked || running || dirty}
        />
      )}
      {dirty && <div className='text-12px text-t-secondary'>{t('conversation.codebaseMemory.unsaved')}</div>}
      <Alert type='info' content={t('conversation.codebaseMemory.newConversationHint')} />
      {loading && <Spin />}
      {status && !status.available && <Alert type='warning' content={t('conversation.codebaseMemory.unavailable')} />}
      {status?.launcher === 'direct' && (
        <Alert type='warning' content={t('conversation.codebaseMemory.noPowerShell')} />
      )}
      {activeError && (
        <Alert
          type='error'
          content={activeError}
          action={
            refused && !error ? (
              <Button
                size='small'
                disabled={locked || dirty || !status?.config.enabled || !status?.available}
                loading={busy === 'startAnyway'}
                onClick={() => void run('startAnyway')}
              >
                {t('conversation.codebaseMemory.indexAnyway')}
              </Button>
            ) : undefined
          }
        />
      )}
      {/* A refusal already names its cause above; the cause line would only repeat it. */}
      {status?.conclusion && !refused && <Alert type='warning' content={t(CAUSE_KEYS[status.conclusion])} />}
      {status?.diagnostics && (
        <Collapse bordered={false} defaultActiveKey={[]}>
          <Collapse.Item name='diagnostics' header={t('conversation.codebaseMemory.diagnostics')}>
            <div className='flex flex-wrap items-center gap-8px mb-8px'>
              <Button size='mini' onClick={() => void copyDiagnostics()}>
                {copied ? t('conversation.codebaseMemory.copied') : t('conversation.codebaseMemory.copyDiagnostics')}
              </Button>
              {status.diagnosticsPath && (
                <span className='text-12px text-t-secondary break-all'>{status.diagnosticsPath}</span>
              )}
            </div>
            <pre className='m-0 p-8px bg-2 text-t-primary text-12px whitespace-pre-wrap break-words max-h-320px overflow-auto'>
              {status.diagnostics}
            </pre>
          </Collapse.Item>
        </Collapse>
      )}
      {readFailed && <Button onClick={() => void state.reload()}>{t('conversation.codebaseMemory.reload')}</Button>}
      {status && !(activeError && status.phase === 'succeeded') && (
        <div role='status'>{t(phaseKeys[status.phase])}</div>
      )}
      {status?.phase === 'succeeded' && status.skippedSources && status.skippedSources.length > 0 && (
        <SkippedFolders
          folders={status.skippedSources}
          disabled={locked || dirty || !status.config.enabled || !status.available}
          including={busy === 'include'}
          onInclude={(folder) => void run('include', folder)}
        />
      )}
      {(status?.log || (!activeError && status?.summary)) && (
        <Collapse bordered={false} defaultActiveKey={[]}>
          <Collapse.Item name='output' header={t('conversation.codebaseMemory.output')}>
            {!activeError && status?.summary && (
              <div className='text-t-secondary whitespace-pre-wrap break-words'>{status.summary}</div>
            )}
            {status?.log && (
              <pre className='m-0 p-8px bg-2 text-t-primary text-12px whitespace-pre-wrap break-words max-h-320px overflow-auto'>
                {status.log}
              </pre>
            )}
          </Collapse.Item>
        </Collapse>
      )}
    </div>
  );
}

/** Folder-scoped architecture setup and manual indexing in the project explorer. */
export default function CodebaseMemoryPanel({ repoPaths, visible = true, refreshToken = 0 }: CodebaseMemoryPanelProps) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState('');
  const [visited, setVisited] = useState<string[]>([]);
  const folders = [...new Set(Object.values(repoPaths).filter(Boolean))];
  const repoPath = folders.includes(selected) ? selected : folders[0];
  const desktop = typeof window !== 'undefined' && Boolean(window.electronAPI);
  useEffect(() => {
    if (repoPath) setVisited((previous) => (previous.includes(repoPath) ? previous : [...previous, repoPath]));
  }, [repoPath]);
  if (!desktop) return <div className='p-16px text-t-secondary'>{t('conversation.codebaseMemory.desktopOnly')}</div>;
  if (!repoPath) return <div className='p-16px text-t-secondary'>{t('conversation.codebaseMemory.noFolder')}</div>;
  return (
    <div className='h-full overflow-auto p-16px flex flex-col gap-12px text-t-primary'>
      {folders.length > 1 && (
        <Select
          aria-label={t('conversation.codebaseMemory.folder')}
          value={repoPath}
          onChange={setSelected}
          options={folders.map((path) => ({ value: path, label: path }))}
        />
      )}
      {folders
        .filter((path) => path === repoPath || visited.includes(path))
        .map((path) => (
          <div key={path} hidden={path !== repoPath}>
            <FolderMemory repoPath={path} visible={visible && path === repoPath} refreshToken={refreshToken} />
          </div>
        ))}
    </div>
  );
}
