/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Collapse, Input, Spin } from '@arco-design/web-react';
import { Delete, Edit, Plus } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { GitCommitDiff, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import { isElectronDesktop } from '@renderer/utils/platform';
import { openScmProject, useScm } from '@renderer/pages/conversation/SourceControl/scmStore';
import { initScmRuntime } from '@renderer/pages/conversation/SourceControl/scmTransport';
import { useScmUi } from '@renderer/pages/conversation/SourceControl/scmUiStore';
import {
  parseUnifiedDiff,
  type DiffNote,
  type DiffNoteSide,
  type NewDiffNoteInput,
  type ParsedDiffLine,
} from './diffNotes';
import styles from './TeamOverview.module.css';

/** Callbacks and state enabling inline diff line notes while a requirement awaits acceptance. */
export type FileDiffNotesProps = {
  notes: ReadonlyArray<DiffNote>;
  canAnnotate: boolean;
  onAddNote: (input: NewDiffNoteInput) => void;
  onUpdateNote: (id: string, text: string) => void;
  onDeleteNote: (id: string) => void;
};

const SIDE_LABEL_KEY: Record<DiffNoteSide, string> = {
  added: 'team.overview.diffNotes.side.added',
  removed: 'team.overview.diffNotes.side.removed',
  context: 'team.overview.diffNotes.side.context',
};

function lineStyleClass(kind: ParsedDiffLine['kind']): string {
  switch (kind) {
    case 'added':
      return 'text-success-7 bg-success-light-1';
    case 'removed':
      return 'text-danger-7 bg-danger-light-1';
    case 'hunk':
      return 'text-t-secondary';
    case 'meta':
      return 'text-t-tertiary';
    default:
      return 'text-t-primary';
  }
}

/** The Git scope of the team's project, when it is a desktop project inside a Git repository. */
export function useProjectGitScope(projectId?: string | null): GitWorkbenchScope | undefined {
  const enabled = isElectronDesktop() && Boolean(projectId);
  const view = useScm();
  const ui = useScmUi();

  useEffect(() => {
    if (!enabled || !projectId) return;
    initScmRuntime();
    void openScmProject(projectId);
  }, [enabled, projectId]);

  const repositories = enabled && view.projectId === projectId ? view.repositories : [];
  const selectedRepoId = view.selectedRepoId ?? (ui.projectId === projectId ? ui.selectedRepoId : null);
  const repository = repositories.find((repo) => repo.repo_id === selectedRepoId) ?? repositories[0];
  const peId = repository?.root.pe_id;
  const relativePath = repository?.root.relative_path;
  const isGit = repository?.provider_id === 'git';
  return useMemo(
    () =>
      enabled && isGit && projectId && peId !== undefined && relativePath !== undefined
        ? { projectId, peId, relativePath }
        : undefined,
    [enabled, isGit, peId, projectId, relativePath]
  );
}

type NoteEditorProps = {
  initialValue?: string;
  onSave: (text: string) => void;
  onCancel: () => void;
};

const NoteEditor: React.FC<NoteEditorProps> = ({ initialValue = '', onSave, onCancel }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(initialValue);

  const save = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSave(trimmed);
  };

  return (
    <div className={styles.diffNoteSlot} data-testid='diff-note-editor'>
      <div className={classNames(styles.diffNoteEditor, 'flex flex-col gap-6px')}>
        <Input.TextArea
          autoFocus
          autoSize={{ minRows: 2, maxRows: 5 }}
          value={draft}
          onChange={setDraft}
          placeholder={t('team.overview.diffNotes.placeholder')}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              save();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }
          }}
        />
        <div className='flex items-center justify-end gap-6px'>
          <Button size='mini' onClick={onCancel}>
            {t('team.overview.diffNotes.cancel')}
          </Button>
          <Button type='primary' size='mini' disabled={!draft.trim()} onClick={save}>
            {t('team.overview.diffNotes.save')}
          </Button>
        </div>
      </div>
    </div>
  );
};

type NoteCardProps = {
  note: DiffNote;
  canAnnotate: boolean;
  editing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: (text: string) => void;
  onDelete: () => void;
};

const NoteCard: React.FC<NoteCardProps> = ({
  note,
  canAnnotate,
  editing,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
}) => {
  const { t } = useTranslation();
  if (editing && canAnnotate) {
    return <NoteEditor initialValue={note.text} onSave={onSaveEdit} onCancel={onCancelEdit} />;
  }
  return (
    <div className={styles.diffNoteSlot} data-testid='diff-note-card' data-note-id={note.id}>
      <div className={classNames(styles.diffNoteCard, 'flex flex-col gap-4px')}>
        <div className='flex items-center gap-6px min-w-0'>
          <span className='font-mono text-11px text-t-secondary truncate' title={`${note.file}:${note.line}`}>
            {`${note.file}:${note.line}`}
          </span>
          <span className='text-11px text-t-tertiary shrink-0'>{t(SIDE_LABEL_KEY[note.side])}</span>
          {canAnnotate && (
            <div className='ms-auto flex items-center gap-2px shrink-0'>
              <Button
                size='mini'
                type='text'
                aria-label={t('team.overview.diffNotes.edit')}
                data-testid='diff-note-edit'
                icon={<Edit theme='outline' size='12' fill='currentColor' />}
                onClick={onStartEdit}
              />
              <Button
                size='mini'
                type='text'
                status='danger'
                aria-label={t('team.overview.diffNotes.delete')}
                data-testid='diff-note-delete'
                icon={<Delete theme='outline' size='12' fill='currentColor' />}
                onClick={onDelete}
              />
            </div>
          )}
        </div>
        <div className='text-12px text-t-primary whitespace-pre-wrap break-words'>{note.text}</div>
      </div>
    </div>
  );
};

type DiffState = { loading: boolean; diff?: GitCommitDiff; failed?: boolean };

/** The file's uncommitted change against the last commit, with line numbers and optional inline notes. */
const FileDiff: React.FC<{ scope: GitWorkbenchScope; file: string; diffNotes?: FileDiffNotesProps }> = ({
  scope,
  file,
  diffNotes,
}) => {
  const { t } = useTranslation();
  const [state, setState] = useState<DiffState>({ loading: true });
  const [addingLineIndex, setAddingLineIndex] = useState<number | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const canAnnotate = Boolean(diffNotes?.canAnnotate);

  useEffect(() => {
    let cancelled = false;
    setState({ loading: true });
    gitWorkbench.compare
      .invoke({ scope, request: { file, from: { kind: 'head' }, to: { kind: 'worktree' } } })
      .then((diff) => {
        if (!cancelled) setState({ loading: false, diff });
      })
      .catch(() => {
        if (!cancelled) setState({ loading: false, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [scope, file]);

  useEffect(() => {
    setAddingLineIndex(null);
    setEditingNoteId(null);
  }, [file, canAnnotate]);

  const parsedLines = useMemo(() => parseUnifiedDiff(state.diff?.patch ?? ''), [state.diff?.patch]);
  const fileNotes = useMemo(
    () => (diffNotes?.notes ?? []).filter((entry) => entry.file === file),
    [diffNotes?.notes, file]
  );

  const { notesByAnchor, unmatchedNotes } = useMemo(() => {
    const byAnchor = new Map<string, DiffNote[]>();
    for (const note of fileNotes) {
      const anchor = `${note.side}:${note.line}`;
      const bucket = byAnchor.get(anchor);
      if (bucket) bucket.push(note);
      else byAnchor.set(anchor, [note]);
    }
    const matched = new Set<string>();
    for (const line of parsedLines) {
      if (line.lineNumber === null) continue;
      if (line.kind !== 'added' && line.kind !== 'removed' && line.kind !== 'context') continue;
      const bucket = byAnchor.get(`${line.kind}:${line.lineNumber}`);
      if (!bucket) continue;
      for (const note of bucket) matched.add(note.id);
    }
    return {
      notesByAnchor: byAnchor,
      unmatchedNotes: fileNotes.filter((note) => !matched.has(note.id)),
    };
  }, [fileNotes, parsedLines]);

  if (state.loading) return <Spin size={16} />;
  if (state.failed) return <div className='text-12px text-danger'>{t('team.overview.detail.diffFailed')}</div>;
  if (state.diff?.binary) return <div className='text-12px text-t-secondary'>{t('team.overview.detail.binary')}</div>;
  if (parsedLines.length === 0) {
    return <div className='text-12px text-t-secondary'>{t('team.overview.detail.noDiff')}</div>;
  }

  return (
    <div className={styles.diffBlock} data-testid='overview-file-diff' data-file={file}>
      {parsedLines.map((line) => {
        const annotatableSide: DiffNoteSide | null =
          line.lineNumber !== null && (line.kind === 'added' || line.kind === 'removed' || line.kind === 'context')
            ? line.kind
            : null;
        const targetLine = line.lineNumber;
        const lineNotes =
          annotatableSide !== null && targetLine !== null
            ? (notesByAnchor.get(`${annotatableSide}:${targetLine}`) ?? [])
            : [];

        return (
          <React.Fragment key={line.index}>
            <div
              className={classNames(styles.diffLine, lineStyleClass(line.kind))}
              data-testid='diff-line'
              data-kind={line.kind}
              data-line={targetLine ?? undefined}
            >
              <span
                className={classNames(
                  styles.diffGutter,
                  !canAnnotate && styles.diffGutterReadonly,
                  'font-mono text-t-tertiary'
                )}
                data-testid='diff-line-gutter'
              >
                {canAnnotate && annotatableSide !== null && targetLine !== null && (
                  <Button
                    type='primary'
                    size='mini'
                    className={styles.diffAddButton}
                    aria-label={t('team.overview.diffNotes.addLine', { line: targetLine })}
                    data-testid='diff-line-add-note'
                    icon={<Plus theme='outline' size='11' fill='currentColor' />}
                    onClick={() => {
                      setEditingNoteId(null);
                      setAddingLineIndex(line.index);
                    }}
                  />
                )}
                <span>{targetLine ?? ''}</span>
              </span>
              <span className={classNames(styles.diffCode, 'font-mono')}>{line.raw || ' '}</span>
            </div>
            {lineNotes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                canAnnotate={canAnnotate}
                editing={editingNoteId === note.id}
                onStartEdit={() => {
                  setAddingLineIndex(null);
                  setEditingNoteId(note.id);
                }}
                onCancelEdit={() => setEditingNoteId(null)}
                onSaveEdit={(text) => {
                  diffNotes?.onUpdateNote(note.id, text);
                  setEditingNoteId(null);
                }}
                onDelete={() => {
                  diffNotes?.onDeleteNote(note.id);
                  if (editingNoteId === note.id) setEditingNoteId(null);
                }}
              />
            ))}
            {canAnnotate && annotatableSide !== null && targetLine !== null && addingLineIndex === line.index && (
              <NoteEditor
                key={`add-${line.index}`}
                onSave={(text) => {
                  diffNotes?.onAddNote({
                    file,
                    side: annotatableSide,
                    line: targetLine,
                    code: line.content,
                    text,
                  });
                  setAddingLineIndex(null);
                }}
                onCancel={() => setAddingLineIndex(null)}
              />
            )}
          </React.Fragment>
        );
      })}
      {unmatchedNotes.map((note) => (
        <NoteCard
          key={note.id}
          note={note}
          canAnnotate={canAnnotate}
          editing={editingNoteId === note.id}
          onStartEdit={() => {
            setAddingLineIndex(null);
            setEditingNoteId(note.id);
          }}
          onCancelEdit={() => setEditingNoteId(null)}
          onSaveEdit={(text) => {
            diffNotes?.onUpdateNote(note.id, text);
            setEditingNoteId(null);
          }}
          onDelete={() => {
            diffNotes?.onDeleteNote(note.id);
            if (editingNoteId === note.id) setEditingNoteId(null);
          }}
        />
      ))}
    </div>
  );
};

type Props = {
  files: ReadonlyArray<string>;
  scope?: GitWorkbenchScope;
  diffNotes?: FileDiffNotesProps;
};

/** The files a requirement changed; each opens to its diff when the project is a Git repository. */
const FileDiffList: React.FC<Props> = ({ files, scope, diffNotes }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string[]>([]);
  const noteCountByFile = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of diffNotes?.notes ?? []) {
      counts.set(note.file, (counts.get(note.file) ?? 0) + 1);
    }
    return counts;
  }, [diffNotes?.notes]);

  if (files.length === 0) {
    return <div className='text-12px text-t-secondary'>{t('team.overview.detail.noFiles')}</div>;
  }
  if (!scope) {
    return (
      <div className='flex flex-col gap-4px'>
        {files.map((file) => (
          <div key={file} className='text-12px font-mono text-t-primary break-all'>
            {file}
          </div>
        ))}
        <div className='text-12px text-t-secondary'>{t('team.overview.detail.noRepo')}</div>
      </div>
    );
  }
  return (
    <Collapse
      bordered={false}
      activeKey={open}
      onChange={(_key, keys) => setOpen(keys)}
      data-testid='overview-file-diffs'
    >
      {files.map((file) => {
        const count = noteCountByFile.get(file) ?? 0;
        return (
          <Collapse.Item
            key={file}
            name={file}
            header={
              <span className='flex items-center justify-between gap-6px min-w-0'>
                <span className='text-12px font-mono break-all'>{file}</span>
                {count > 0 && (
                  <span
                    className='shrink-0 text-11px font-500 text-warning tabular-nums'
                    data-testid='diff-file-note-count'
                  >
                    {count}
                  </span>
                )}
              </span>
            }
          >
            {open.includes(file) ? <FileDiff scope={scope} file={file} diffNotes={diffNotes} /> : null}
          </Collapse.Item>
        );
      })}
    </Collapse>
  );
};

export default FileDiffList;
