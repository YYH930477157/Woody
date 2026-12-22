/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Message, Radio, Spin, Tooltip } from '@arco-design/web-react';
import { Magic, ShieldCheck } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { TChatConversation } from '@/common/config/storage';
import type {
  CommitMessageFields,
  GitWorkflowSession,
  GitWorkflowState,
} from '@/common/types/sourceControl/gitWorkflowTypes';
import {
  defaultCommitChecks,
  type CommitCheckOptions,
  type StaticScanConfig,
  type StaticScanDiagnostic,
} from '@/common/types/sourceControl/staticScanTypes';
import type { GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { GitPartialFile } from '@/common/types/sourceControl/workingTreeTypes';
import { useReviewSession } from '../store/useReviewSession';
import type { CommitTakeStrategy } from '../components/ChangesTree';

export type WoodyCommitBoxProps = {
  scope: GitWorkbenchScope;
  repoPath?: string;
  branch: string | null;
  head: string | null;
  commitStrategy: CommitTakeStrategy;
  directSelectedPaths: string[];
  partialFiles?: GitPartialFile[];
  operationBlocked?: boolean;
  stagedPaths: string[];
  checkedUnstagedPaths?: string[];
  allChangedPaths: string[];
  conversationId?: string | null;
  busy: boolean;
  canPush?: boolean;
  onPreview?: () => Promise<void>;
  initialCommitMode?: 'standard' | 'woody';
  commitModeNonce?: number;
  focusMessageNonce?: number;
  onDirectCommit: (message: string, amend: boolean, pushAfter: boolean) => Promise<void>;
  onStandardCommit: (message: string, amend: boolean, pushAfter: boolean) => Promise<void>;
  onWorkflowCommitted: () => Promise<void>;
};

const EMPTY_FIELDS: CommitMessageFields = {
  reason: '',
  scope: '',
  solution: '',
  impact: '',
  tests: '',
};

const WOODY_BLANK_TEMPLATE = [
  '【修改原因】: ',
  '【修改范围】: ',
  '【修改方案】: ',
  '【影响评估】: 【无影响】',
  '【测试步骤】: ',
].join('\n');

const SECTION_LABEL_TO_KEY: Record<string, keyof CommitMessageFields> = {
  修改原因: 'reason',
  修改范围: 'scope',
  修改方案: 'solution',
  影响评估: 'impact',
  测试步骤: 'tests',
  强制推送: 'largeChangeNote',
};

/** Format structured Woody 5-field commit metadata into a single unified multi-line message. */
export function formatWoodyMessageText(fields: CommitMessageFields): string {
  const formatSection = (label: string, value: string): string => {
    const trimmed = value.trim();
    if (!trimmed) return `【${label}】: `;
    return trimmed.includes('\n') ? `【${label}】:\n${trimmed}` : `【${label}】: ${trimmed}`;
  };
  const lines = [
    formatSection('修改原因', fields.reason),
    formatSection('修改范围', fields.scope),
    formatSection('修改方案', fields.solution),
    formatSection('影响评估', fields.impact),
    formatSection('测试步骤', fields.tests),
  ];
  if (fields.largeChangeNote?.trim()) {
    lines.push(formatSection('强制推送', fields.largeChangeNote));
  }
  return lines.join('\n');
}

/** Extract explicitly tagged `【...】:` sections from the unified commit message textarea. */
export function extractExplicitWoodyFields(raw: string): CommitMessageFields {
  const result: CommitMessageFields = { ...EMPTY_FIELDS };
  const matches = [...raw.matchAll(/【(修改原因|修改范围|修改方案|影响评估|测试步骤|强制推送)】\s*[:：]\s*/g)];
  for (let i = 0; i < matches.length; i++) {
    const current = matches[i];
    const key = SECTION_LABEL_TO_KEY[current[1]];
    if (!key || current.index === undefined) continue;
    const start = current.index + current[0].length;
    const end = i + 1 < matches.length && matches[i + 1].index !== undefined ? matches[i + 1].index! : raw.length;
    const value = raw.slice(start, end).trim();
    if (key === 'largeChangeNote') {
      if (value) result.largeChangeNote = value;
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Resolve unified commit textarea text into `CommitMessageFields` for the Woody checked workflow,
 * supporting both structured `【修改原因】:` templates and plain freeform commit messages.
 */
export function resolveWoodyFieldsFromText(raw: string, targetPaths: readonly string[]): CommitMessageFields {
  const trimmed = raw.trim();
  if (!trimmed) return { ...EMPTY_FIELDS };
  const explicit = extractExplicitWoodyFields(trimmed);
  const hasAnyTag = Boolean(
    explicit.reason || explicit.scope || explicit.solution || explicit.impact || explicit.tests
  );
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const firstLine = lines[0] ?? trimmed;
  const bodyLines = lines.length > 1 ? lines.slice(1).join('\n') : firstLine;
  const defaultScope = targetPaths[0] ?? '自定义模块';

  if (!hasAnyTag) {
    return {
      reason: firstLine,
      scope: defaultScope,
      solution: bodyLines,
      impact: '无影响',
      tests: '自测通过',
    };
  }

  return {
    reason: explicit.reason || firstLine,
    scope: explicit.scope || defaultScope,
    solution: explicit.solution || explicit.reason || firstLine,
    impact: explicit.impact || '无影响',
    tests: explicit.tests || '自测通过',
    ...(explicit.largeChangeNote ? { largeChangeNote: explicit.largeChangeNote } : {}),
  };
}

const describeDraftConversation = (conv: TChatConversation): string => {
  const modelName =
    'model' in conv && conv.model?.use_model
      ? conv.model.use_model
      : conv.type === 'acp' || conv.type === 'antigravity'
        ? conv.extra.current_model_id || conv.extra.backend
        : conv.type === 'codex'
          ? conv.extra.codexModel || 'codex'
          : conv.type;
  return [conv.name?.trim(), modelName?.trim()].filter(Boolean).join(' · ');
};

const isWorkflowBusy = (state: GitWorkflowState): boolean =>
  state !== 'idle' &&
  state !== 'draft_ready' &&
  state !== 'confirmation' &&
  state !== 'blocked' &&
  state !== 'failed' &&
  state !== 'completed';

/**
 * DiffCode-style unified single-box Commit Panel:
 * Uses one clean commit message `TextArea` across both Quick Commit (private `GIT_INDEX_FILE`)
 * and Woody Checked Commit (`clang-tidy` / `PC-lint` / Compile / AI Auto-Repair).
 */
export const WoodyCommitBox: React.FC<WoodyCommitBoxProps> = ({
  scope,
  repoPath,
  branch,
  head,
  commitStrategy,
  directSelectedPaths,
  partialFiles = [],
  operationBlocked = false,
  stagedPaths,
  checkedUnstagedPaths = [],
  allChangedPaths,
  conversationId,
  busy,
  canPush = true,
  onPreview,
  initialCommitMode,
  commitModeNonce,
  focusMessageNonce,
  onDirectCommit,
  onStandardCommit,
  onWorkflowCommitted,
}) => {
  const { t } = useTranslation();
  const {
    session: reviewSession,
    review: { message, mode },
  } = useReviewSession(scope);
  const setMessage = reviewSession.setMessage;
  const textAreaRef = useRef<React.ComponentRef<typeof Input.TextArea> | null>(null);

  useEffect(() => {
    if (initialCommitMode) {
      reviewSession.update({ mode: initialCommitMode });
    }
  }, [initialCommitMode, commitModeNonce, reviewSession]);

  useEffect(() => {
    if (focusMessageNonce) {
      textAreaRef.current?.focus?.();
    }
  }, [focusMessageNonce]);

  const [amend, setAmend] = useState(false);
  const [submittingStandard, setSubmittingStandard] = useState(false);
  const [draftingQuick, setDraftingQuick] = useState(false);

  // Woody Checked Commit state
  const [checks, setChecks] = useState<CommitCheckOptions>();
  const [checkConfigError, setCheckConfigError] = useState<string>();
  const [wfState, setWfState] = useState<GitWorkflowState>('idle');
  const [wfMessage, setWfMessage] = useState<string>();
  const [wfSessionId, setWfSessionId] = useState<string>();
  const [wfDiagnostics, setWfDiagnostics] = useState<StaticScanDiagnostic[]>([]);
  const [wfOutput, setWfOutput] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [draftModelLabel, setDraftModelLabel] = useState<string>('');
  const activeReqRef = useRef<string | undefined>(undefined);

  const scopeKey = `${scope.projectId}:${scope.peId}:${scope.relativePath}`;
  const targetPaths =
    commitStrategy === 'direct'
      ? directSelectedPaths
      : stagedPaths.length > 0
        ? stagedPaths
        : checkedUnstagedPaths.length > 0
          ? checkedUnstagedPaths
          : allChangedPaths;

  const targetScopeLabel =
    commitStrategy === 'direct'
      ? t('gitDiff.commitBox.targetChecked', { count: directSelectedPaths.length })
      : stagedPaths.length > 0
        ? t('gitDiff.commitBox.targetStaged', { count: stagedPaths.length })
        : checkedUnstagedPaths.length > 0
          ? t('gitDiff.commitBox.targetChecked', { count: checkedUnstagedPaths.length })
          : t('gitDiff.commitBox.targetAllChanged', { count: allChangedPaths.length });

  const handleToggleAmend = async (checked: boolean) => {
    setAmend(checked);
    if (checked && !message.trim() && head) {
      try {
        const detail = await gitWorkbench.details.invoke({ scope, hash: head });
        if (detail.body) setMessage(detail.body);
      } catch {
        // Keep input editable even if reading HEAD fails.
      }
    }
  };

  useEffect(() => {
    if (mode !== 'woody' || !repoPath) return;
    let cancelled = false;
    setCheckConfigError(undefined);
    void ipcBridge.staticScan.getProjectConfig
      .invoke({ repoPath })
      .then((cfg) => {
        if (!cancelled) setChecks(cfg.commitChecks ?? defaultCommitChecks(cfg));
      })
      .catch((error: unknown) => {
        if (!cancelled) setCheckConfigError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [mode, repoPath]);

  useEffect(() => {
    if (!conversationId) {
      setDraftModelLabel('');
      return;
    }
    const getConv = ipcBridge.conversation?.get?.invoke;
    if (!getConv) return;
    let cancelled = false;
    void getConv({ id: conversationId })
      .then((conv) => {
        if (!cancelled && conv) setDraftModelLabel(describeDraftConversation(conv));
      })
      .catch(() => {
        if (!cancelled) setDraftModelLabel('');
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId]);

  const applySession = (session: GitWorkflowSession) => {
    setWfSessionId(session.id);
    setWfState(session.state);
    if (session.state === 'draft_ready' || session.messageFields) setDraftReady(true);
    setWfDiagnostics(session.diagnostics);
    if (session.messageFields) {
      setMessage(formatWoodyMessageText(session.messageFields));
    }
    setWfMessage(session.reasonCode ? t(`conversation.explorer.scm.commit.${session.reasonCode}`) : session.reason);
    setWfOutput(
      [
        ...(session.scanResults ?? []).map((r) => [r.tool, r.stdout, r.stderr].filter(Boolean).join('\n')),
        ...(session.compileResult?.commands ?? []),
        session.compileResult?.stdout,
        session.compileResult?.stderr,
        session.reason,
      ]
        .filter(Boolean)
        .join('\n')
    );
  };

  useEffect(() => {
    return ipcBridge.sourceControl?.workflowProgress?.on((event) => {
      if (event.requestId === activeReqRef.current) applySession(event.session);
    });
  }, [t]);

  useEffect(() => {
    activeReqRef.current = undefined;
    setWfState('idle');
    setWfSessionId(undefined);
    setWfDiagnostics([]);
    setWfOutput('');
    setWfMessage(undefined);
    setDraftReady(false);
    setAmend(false);
  }, [scopeKey]);

  const wfBusy = isWorkflowBusy(wfState);
  const partial = commitStrategy === 'direct' && partialFiles.length > 0;
  const needsWholeFiles = partial && Boolean(checks?.scanners.length || checks?.compile);
  const workflowBlocked = busy || operationBlocked || needsWholeFiles || !targetPaths.length;
  const selectionKey = JSON.stringify([commitStrategy, targetPaths, amend, head, branch, checks]);
  const [prepared, setPrepared] = useState<{ key: string; files: GitPartialFile[] }>();
  const sameSelection =
    prepared?.key === selectionKey &&
    (!partial
      ? !prepared.files.length
      : partialFiles.length === prepared.files.length && partialFiles.every((file, i) => prepared.files[i] === file));
  const canConfirm = wfState === 'confirmation' && sameSelection;
  const hasMessageText = Boolean(message.trim());
  const activeCommitFileCount = commitStrategy === 'direct' ? directSelectedPaths.length : stagedPaths.length;
  const canStandardCommit =
    hasMessageText &&
    (activeCommitFileCount > 0 || (amend && !!head)) &&
    !(commitStrategy === 'direct' && operationBlocked) &&
    !busy &&
    !submittingStandard;

  const handleStandardSubmit = async (pushAfter: boolean) => {
    if (!message.trim()) return;
    setSubmittingStandard(true);
    try {
      if (!(await reviewSession.flush())) return;
      if (commitStrategy === 'direct') {
        await onDirectCommit(message.trim(), amend, pushAfter);
      } else {
        await onStandardCommit(message.trim(), amend, pushAfter);
      }
      setMessage('');
      setAmend(false);
      if (!pushAfter) Message.success(t('gitDiff.commitBox.committed'));
    } catch (error) {
      Message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmittingStandard(false);
    }
  };

  const handleQuickAiDraft = async () => {
    if (!repoPath || !conversationId || targetPaths.length === 0) {
      Message.warning(t('gitDiff.commitBox.draftModelMissing'));
      return;
    }
    setDraftingQuick(true);
    try {
      const session = await ipcBridge.sourceControl.workflowDraft.invoke({
        repoPath,
        branch: branch ?? '',
        selectedPaths: targetPaths,
        messageFields: EMPTY_FIELDS,
        conversationId,
        requestId: crypto.randomUUID(),
      });
      if (session.messageFields) {
        const summary = [session.messageFields.reason.trim(), session.messageFields.solution.trim()]
          .filter(Boolean)
          .join('\n\n');
        if (summary) setMessage(summary);
      } else if (session.reason) {
        Message.warning(session.reason);
      }
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDraftingQuick(false);
    }
  };

  const handleGenerateDraft = async () => {
    if (!repoPath || targetPaths.length === 0) {
      setWfState('blocked');
      setWfMessage(t('conversation.explorer.scm.commit.repoPathUnavailable'));
      return;
    }
    const requestId = crypto.randomUUID();
    activeReqRef.current = requestId;
    setWfState('message_draft');
    setWfMessage(t('conversation.explorer.scm.commit.generating'));
    setWfDiagnostics([]);
    setWfOutput('');
    try {
      const session = await ipcBridge.sourceControl.workflowDraft.invoke({
        repoPath,
        branch: branch ?? '',
        selectedPaths: targetPaths,
        messageFields: extractExplicitWoodyFields(message),
        conversationId: conversationId ?? undefined,
        requestId,
      });
      if (activeReqRef.current === requestId) applySession(session);
    } catch {
      if (activeReqRef.current === requestId) {
        setWfState('failed');
        setWfMessage(t('conversation.explorer.scm.commit.draftFailed'));
      }
    }
  };

  const handlePrepareWorkflow = async () => {
    if (!repoPath || !checks || workflowBlocked) return;
    if (!(await reviewSession.flush())) return;
    setPrepared({ key: selectionKey, files: partial ? partialFiles : [] });
    const requestId = crypto.randomUUID();
    activeReqRef.current = requestId;
    setWfState('collecting');
    setWfMessage(t('conversation.explorer.scm.commit.readingGit'));
    setWfDiagnostics([]);
    setWfOutput('');
    try {
      const [projectConfig, machineConfig] = await Promise.all([
        ipcBridge.staticScan.saveCommitChecks.invoke({ repoPath, checks }),
        ipcBridge.staticScan.getMachineConfig.invoke(),
      ]);
      if (activeReqRef.current !== requestId) return;
      if (!projectConfig || !machineConfig) throw new Error('Static scan configuration is unavailable');
      const scannerConfigs: StaticScanConfig[] = [];
      for (const tool of checks.scanners) {
        const config = tool === 'clang-tidy' ? projectConfig.clangTidy : projectConfig.pcLint;
        const executablePath = config?.executablePath ?? machineConfig.tools[tool];
        if (!config || !executablePath?.trim()) {
          throw new Error(`${tool}: ${t('conversation.explorer.scm.commit.scanConfigRequired')}`);
        }
        scannerConfigs.push({ ...config, tool, executablePath });
      }
      const resolvedFields = resolveWoodyFieldsFromText(message, targetPaths);
      const session = await ipcBridge.sourceControl.workflowPrepare.invoke({
        ...(partial ? { partialFiles } : {}),
        ...(amend && head ? { mode: { kind: 'amend' as const, expectedHead: head } } : {}),
        repoPath,
        branch: branch ?? '',
        selectedPaths: targetPaths,
        scannerConfigs,
        checks,
        messageFields: resolvedFields,
        conversationId: conversationId ?? undefined,
        requestId,
      });
      if (activeReqRef.current === requestId && session) applySession(session);
    } catch (error) {
      if (activeReqRef.current === requestId) {
        setWfState('failed');
        setWfMessage(t('conversation.explorer.scm.commit.checksFailed'));
        setWfOutput(error instanceof Error ? error.message : String(error));
      }
    }
  };

  const handleCommitWorkflow = async (push: boolean) => {
    if (!wfSessionId || !canConfirm || workflowBlocked) return;
    if (!(await reviewSession.flush())) return;
    setWfState('commit');
    try {
      const resolvedFields = resolveWoodyFieldsFromText(message, targetPaths);
      const session = await ipcBridge.sourceControl.workflowCommit.invoke({
        sessionId: wfSessionId,
        messageFields: resolvedFields,
        push,
      });
      applySession(session);
      if (session.state === 'completed') {
        setMessage('');
        setDraftReady(false);
        setAmend(false);
        await onWorkflowCommitted();
        Message.success(t('gitDiff.commitBox.committed'));
      }
    } catch {
      setWfState('failed');
      setWfMessage(t('conversation.explorer.scm.commit.commitFailed'));
    }
  };

  const handleRetryPush = async () => {
    if (!wfSessionId) return;
    setWfState('push');
    try {
      const session = await ipcBridge.sourceControl.workflowRetryPush.invoke({ sessionId: wfSessionId });
      applySession(session);
      if (session.state === 'completed') {
        await onWorkflowCommitted();
      }
    } catch {
      setWfState('push');
      setWfMessage(t('conversation.explorer.scm.commit.pushFailed'));
    }
  };

  const placeholderText =
    activeCommitFileCount === 0 && !amend && mode === 'standard'
      ? t(
          commitStrategy === 'direct'
            ? 'gitDiff.commitBox.tickFirstPlaceholder'
            : 'gitDiff.commitBox.stageFirstPlaceholder'
        )
      : mode === 'woody'
        ? t('gitDiff.commitBox.woodyMessagePlaceholder')
        : t('gitDiff.commitBox.messagePlaceholder');

  return (
    <div
      className='shrink-0 max-h-55% overflow-y-auto flex flex-col gap-8px p-10px border-t border-solid border-[var(--border-base)] bg-2'
      data-testid='gitdiff-commit-box'
    >
      <div className='flex items-center justify-between gap-6px flex-wrap'>
        <Radio.Group
          type='button'
          size='mini'
          value={mode}
          onChange={(val) => reviewSession.update({ mode: val as 'standard' | 'woody' })}
        >
          <Radio value='standard'>{t('gitDiff.commitBox.standardMode')}</Radio>
          <Radio value='woody'>
            <span className='inline-flex items-center gap-3px'>
              <ShieldCheck size='12' />
              {t('gitDiff.commitBox.woodyMode')}
            </span>
          </Radio>
        </Radio.Group>

        <div className='flex items-center gap-6px shrink-0'>
          {onPreview && (mode === 'standard' || commitStrategy === 'direct' || stagedPaths.length > 0) && (
            <Button
              size='mini'
              type='text'
              disabled={busy || activeCommitFileCount === 0}
              data-testid='gitdiff-preview-commit'
              onClick={() => void onPreview()}
            >
              {t('gitDiff.commitBox.preview')}
            </Button>
          )}
          {mode === 'standard' && conversationId && repoPath && (
            <Tooltip content={t('gitDiff.commitBox.aiDraft')} mini>
              <Button
                size='mini'
                type='text'
                loading={draftingQuick}
                disabled={busy || targetPaths.length === 0}
                icon={<Magic size='12' />}
                aria-label={t('gitDiff.commitBox.aiDraft')}
                data-testid='gitdiff-quick-ai-draft'
                onClick={() => void handleQuickAiDraft()}
              />
            </Tooltip>
          )}
          {mode === 'woody' && (
            <Button
              size='mini'
              type='text'
              disabled={wfBusy}
              data-testid='gitdiff-woody-insert-template'
              onClick={() => setMessage((prev) => (prev.trim() ? prev : WOODY_BLANK_TEMPLATE))}
            >
              {t('gitDiff.commitBox.insertTemplate')}
            </Button>
          )}
          <Checkbox
            checked={amend}
            disabled={busy || wfBusy || !head}
            onChange={(checked) => void handleToggleAmend(checked)}
          >
            <span className='text-12px whitespace-nowrap'>{t('gitDiff.commitBox.amend')}</span>
          </Checkbox>
        </div>
      </div>

      {mode === 'woody' && (
        <div className='flex flex-col gap-6px'>
          <div className='flex flex-col gap-2px text-11px text-t-tertiary'>
            <div className='truncate' data-testid='gitdiff-woody-target-scope'>
              {targetScopeLabel}
            </div>
            {conversationId ? (
              draftModelLabel ? (
                <div className='truncate' title={draftModelLabel} data-testid='gitdiff-woody-draft-model'>
                  {t('gitDiff.commitBox.draftModel', { target: draftModelLabel })}
                </div>
              ) : null
            ) : (
              <div className='text-warning' data-testid='gitdiff-woody-draft-model-missing'>
                {t('gitDiff.commitBox.draftModelMissing')}
              </div>
            )}
          </div>

          <div className='flex flex-wrap items-center gap-x-10px gap-y-4px'>
            {(['clang-tidy', 'pc-lint'] as const).map((tool) => (
              <Checkbox
                key={tool}
                disabled={wfBusy || !checks}
                checked={checks?.scanners.includes(tool) ?? false}
                onChange={(checked) =>
                  checks &&
                  setChecks({
                    ...checks,
                    scanners: checked
                      ? [...checks.scanners, tool]
                      : checks.scanners.filter((selected) => selected !== tool),
                  })
                }
              >
                <span className='text-11px'>
                  {t(
                    tool === 'pc-lint'
                      ? 'conversation.explorer.scm.commit.checks.pcLint'
                      : 'conversation.explorer.scm.commit.checks.clangTidy'
                  )}
                </span>
              </Checkbox>
            ))}
            <Checkbox
              disabled={wfBusy || !checks}
              checked={checks?.compile ?? false}
              onChange={(compile) => checks && setChecks({ ...checks, compile })}
            >
              <span className='text-11px'>{t('conversation.explorer.scm.commit.checks.compile')}</span>
            </Checkbox>
            <Checkbox
              disabled={wfBusy || !checks?.scanners.length}
              checked={checks?.autoRepair ?? false}
              onChange={(autoRepair) => checks && setChecks({ ...checks, autoRepair })}
            >
              <span className='text-11px'>{t('conversation.explorer.scm.commit.checks.autoRepair')}</span>
            </Checkbox>
          </div>

          {checkConfigError && <Alert type='error' content={checkConfigError} className='text-11px' />}
        </div>
      )}

      {operationBlocked && (commitStrategy === 'direct' || mode === 'woody') && (
        <Alert type='warning' content={t('gitDiff.commitBox.operationInProgress')} />
      )}
      {mode === 'woody' && needsWholeFiles && <Alert type='warning' content={t('gitDiff.commitBox.partialChecks')} />}
      <Input.TextArea
        ref={textAreaRef}
        rows={mode === 'woody' ? 5 : 4}
        className='text-12px'
        value={message}
        disabled={busy || submittingStandard || wfBusy}
        placeholder={placeholderText}
        onChange={setMessage}
        onKeyDown={(e) => {
          if (mode === 'standard') {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canStandardCommit) {
              e.preventDefault();
              void handleStandardSubmit(false);
            } else if (
              (e.ctrlKey || e.metaKey) &&
              e.altKey &&
              e.key.toLowerCase() === 'k' &&
              canStandardCommit &&
              canPush &&
              branch
            ) {
              e.preventDefault();
              void handleStandardSubmit(true);
            }
          } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !wfBusy && !workflowBlocked) {
            e.preventDefault();
            if (canConfirm && hasMessageText) {
              void handleCommitWorkflow(false);
            } else if (checks && (draftReady || hasMessageText)) {
              void handlePrepareWorkflow();
            }
          }
        }}
        data-testid='gitdiff-commit-message'
      />

      {mode === 'standard' ? (
        <div className='flex items-center justify-between gap-8px'>
          <span className='text-11px text-t-tertiary truncate'>
            {commitStrategy === 'direct'
              ? t('gitDiff.commitBox.selectedCount', { count: directSelectedPaths.length })
              : t('gitDiff.commitBox.stagedCount', { count: stagedPaths.length })}
          </span>
          <div className='flex items-center gap-6px'>
            <Button
              size='mini'
              type='primary'
              loading={submittingStandard}
              disabled={!canStandardCommit}
              data-testid='gitdiff-btn-commit'
              onClick={() => void handleStandardSubmit(false)}
            >
              {amend ? t('gitDiff.commitBox.amendCommit') : t('gitDiff.commitBox.commit')}
            </Button>
            <Button
              size='mini'
              type='outline'
              disabled={!canStandardCommit || !branch || !canPush}
              title={!canPush ? t('gitDiff.commitBox.noPushTarget') : undefined}
              data-testid='gitdiff-btn-commit-push'
              onClick={() => void handleStandardSubmit(true)}
            >
              {t('gitDiff.commitBox.commitAndPush')}
            </Button>
          </div>
        </div>
      ) : (
        <div className='flex flex-col gap-6px'>
          {(wfBusy || wfMessage) && (
            <div className='flex items-center gap-6px text-11px text-t-secondary'>
              {wfBusy && <Spin size={12} />}
              <span>{wfMessage ?? t(`conversation.explorer.scm.commit.states.${wfState}`)}</span>
            </div>
          )}

          {wfDiagnostics.length > 0 && (
            <div className='flex flex-col gap-2px p-6px rd-4px bg-1 border border-solid border-[var(--border-base)] max-h-96px overflow-y-auto'>
              {wfDiagnostics.map((d, i) => (
                <div key={`${d.file}:${d.line}:${i}`} className='text-11px text-danger'>
                  {d.file}:{d.line} · {d.message}
                </div>
              ))}
            </div>
          )}

          {wfOutput && (
            <pre className='m-0 p-6px rd-4px bg-1 text-11px text-t-secondary max-h-80px overflow-auto whitespace-pre-wrap break-all'>
              {wfOutput}
            </pre>
          )}

          <div className='flex items-center flex-wrap gap-6px justify-end'>
            <Button
              size='mini'
              type='secondary'
              disabled={wfBusy || targetPaths.length === 0 || !repoPath}
              icon={<Magic size='12' />}
              onClick={() => void handleGenerateDraft()}
            >
              {t('conversation.explorer.scm.commit.generate')}
            </Button>
            {wfState === 'push' ? (
              <Button size='mini' type='primary' onClick={() => void handleRetryPush()}>
                {t('conversation.explorer.scm.commit.retryPush')}
              </Button>
            ) : canConfirm ? (
              <>
                <Button
                  size='mini'
                  disabled={!hasMessageText || wfBusy || workflowBlocked}
                  onClick={() => void handleCommitWorkflow(false)}
                >
                  {t('conversation.explorer.scm.commit.commitOnly')}
                </Button>
                <Button
                  size='mini'
                  type='primary'
                  disabled={!hasMessageText || wfBusy || workflowBlocked || !canPush}
                  title={!canPush ? t('gitDiff.commitBox.noPushTarget') : undefined}
                  onClick={() => void handleCommitWorkflow(true)}
                >
                  {t('conversation.explorer.scm.commit.commitAndPush')}
                </Button>
              </>
            ) : (
              <Button
                size='mini'
                type='primary'
                disabled={wfBusy || !checks || workflowBlocked || (!draftReady && !hasMessageText)}
                onClick={() => void handlePrepareWorkflow()}
              >
                {t(
                  checks?.scanners.length || checks?.compile
                    ? 'conversation.explorer.scm.commit.runChecks'
                    : 'conversation.explorer.scm.commit.continueCommit'
                )}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
