/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Message, Radio, Spin } from '@arco-design/web-react';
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

export type WoodyCommitBoxProps = {
  scope: GitWorkbenchScope;
  repoPath?: string;
  branch: string | null;
  head: string | null;
  stagedPaths: string[];
  checkedUnstagedPaths?: string[];
  allChangedPaths: string[];
  conversationId?: string | null;
  busy: boolean;
  initialCommitMode?: 'standard' | 'woody';
  commitModeNonce?: number;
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

const FIELD_KEYS = ['reason', 'scope', 'solution', 'impact', 'tests'] as const;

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
 * Embedded dual-mode SourceGit Commit Box:
 * 1. Standard Commit — fast commit message + Amend + Commit / Commit & Push.
 * 2. Woody Checked Commit — embedded 5-field AI draft + clang-tidy / PC-lint / Compile / AI Auto-Repair.
 */
export const WoodyCommitBox: React.FC<WoodyCommitBoxProps> = ({
  scope,
  repoPath,
  branch,
  head,
  stagedPaths,
  checkedUnstagedPaths = [],
  allChangedPaths,
  conversationId,
  busy,
  initialCommitMode,
  commitModeNonce,
  onStandardCommit,
  onWorkflowCommitted,
}) => {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'standard' | 'woody'>(initialCommitMode ?? 'standard');

  useEffect(() => {
    if (initialCommitMode) {
      setMode(initialCommitMode);
    }
  }, [initialCommitMode, commitModeNonce]);

  // Standard mode state
  const [message, setMessage] = useState('');
  const [amend, setAmend] = useState(false);
  const [submittingStandard, setSubmittingStandard] = useState(false);

  // Woody Checked Commit state
  const [fields, setFields] = useState<CommitMessageFields>(EMPTY_FIELDS);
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
    stagedPaths.length > 0 ? stagedPaths : checkedUnstagedPaths.length > 0 ? checkedUnstagedPaths : allChangedPaths;
  const targetScopeLabel =
    stagedPaths.length > 0
      ? t('sourceGit.commitBox.targetStaged', { count: stagedPaths.length })
      : checkedUnstagedPaths.length > 0
        ? t('sourceGit.commitBox.targetChecked', { count: checkedUnstagedPaths.length })
        : t('sourceGit.commitBox.targetAllChanged', { count: allChangedPaths.length });

  // When enabling Amend in standard mode with an empty box, pre-populate HEAD commit message.
  const handleToggleAmend = async (checked: boolean) => {
    setAmend(checked);
    if (checked && !message.trim() && head) {
      try {
        const detail = await gitWorkbench.details.invoke({ scope, hash: head });
        if (detail.body) setMessage(detail.body);
      } catch {
        // Leave input editable even if reading HEAD fails.
      }
    }
  };

  // Load project static-scan config whenever entering Woody mode.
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

  // Resolve the active conversation's name and model so the user knows which model drafts the commit message.
  useEffect(() => {
    if (mode !== 'woody' || !conversationId) {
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
  }, [mode, conversationId]);

  const applySession = (session: GitWorkflowSession) => {
    setWfSessionId(session.id);
    setWfState(session.state);
    if (session.state === 'draft_ready' || session.messageFields) setDraftReady(true);
    setWfDiagnostics(session.diagnostics);
    if (session.messageFields) setFields(session.messageFields);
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
    // Reset session when repository scope changes.
    activeReqRef.current = undefined;
    setWfState('idle');
    setWfSessionId(undefined);
    setWfDiagnostics([]);
    setWfOutput('');
    setWfMessage(undefined);
    setDraftReady(false);
    setAmend(false);
  }, [scopeKey]);

  const handleStandardSubmit = async (pushAfter: boolean) => {
    if (!message.trim()) return;
    setSubmittingStandard(true);
    try {
      await onStandardCommit(message.trim(), amend, pushAfter);
      setMessage('');
      setAmend(false);
      Message.success(t('sourceGit.commitBox.committed'));
    } catch (error) {
      Message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setSubmittingStandard(false);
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
        messageFields: fields,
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
    if (!repoPath || !checks || targetPaths.length === 0) return;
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
      const session = await ipcBridge.sourceControl.workflowPrepare.invoke({
        ...(amend && head ? { mode: { kind: 'amend' as const, expectedHead: head } } : {}),
        repoPath,
        branch: branch ?? '',
        selectedPaths: targetPaths,
        scannerConfigs,
        checks,
        messageFields: fields,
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
    if (!wfSessionId) return;
    setWfState('commit');
    try {
      const session = await ipcBridge.sourceControl.workflowCommit.invoke({
        sessionId: wfSessionId,
        messageFields: fields,
        push,
      });
      applySession(session);
      if (session.state === 'completed') {
        setFields(EMPTY_FIELDS);
        setDraftReady(false);
        await onWorkflowCommitted();
        Message.success(t('sourceGit.commitBox.committed'));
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

  const wfBusy = isWorkflowBusy(wfState);
  const allFieldsFilled = FIELD_KEYS.every((k) => fields[k].trim().length > 0);
  const canStandardCommit =
    Boolean(message.trim()) && (stagedPaths.length > 0 || amend) && !busy && !submittingStandard;

  return (
    <div
      className='shrink-0 flex flex-col gap-8px p-10px border-t border-solid border-[var(--border-base)] bg-2'
      data-testid='sourcegit-commit-box'
    >
      <div className='flex items-center justify-between gap-8px'>
        <Radio.Group type='button' size='mini' value={mode} onChange={(val) => setMode(val as 'standard' | 'woody')}>
          <Radio value='standard'>{t('sourceGit.commitBox.standardMode')}</Radio>
          <Radio value='woody'>
            <span className='inline-flex items-center gap-4px'>
              <ShieldCheck size='12' />
              {t('sourceGit.commitBox.woodyMode')}
            </span>
          </Radio>
        </Radio.Group>

        <Checkbox
          checked={amend}
          disabled={busy || wfBusy || !head}
          onChange={(checked) => void handleToggleAmend(checked)}
        >
          <span className='text-12px'>{t('sourceGit.commitBox.amend')}</span>
        </Checkbox>
      </div>

      {mode === 'standard' ? (
        <>
          <Input.TextArea
            autoSize={{ minRows: 3, maxRows: 6 }}
            value={message}
            disabled={busy || submittingStandard}
            placeholder={
              stagedPaths.length === 0 && !amend
                ? t('sourceGit.commitBox.stageFirstPlaceholder')
                : t('sourceGit.commitBox.messagePlaceholder')
            }
            onChange={setMessage}
            data-testid='sourcegit-commit-message'
          />
          <div className='flex items-center justify-between gap-8px'>
            <span className='text-11px text-t-tertiary truncate'>
              {t('sourceGit.commitBox.stagedCount', { count: stagedPaths.length })}
            </span>
            <div className='flex items-center gap-6px'>
              <Button
                size='mini'
                type='primary'
                loading={submittingStandard}
                disabled={!canStandardCommit}
                data-testid='sourcegit-btn-commit'
                onClick={() => void handleStandardSubmit(false)}
              >
                {amend ? t('sourceGit.commitBox.amendCommit') : t('sourceGit.commitBox.commit')}
              </Button>
              <Button
                size='mini'
                type='outline'
                disabled={!canStandardCommit || !branch}
                data-testid='sourcegit-btn-commit-push'
                onClick={() => void handleStandardSubmit(true)}
              >
                {t('sourceGit.commitBox.commitAndPush')}
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className='flex flex-col gap-6px max-h-380px overflow-y-auto'>
          <div className='flex flex-col gap-2px text-11px text-t-tertiary'>
            <div data-testid='sourcegit-woody-target-scope'>{targetScopeLabel}</div>
            {conversationId ? (
              draftModelLabel ? (
                <div className='truncate' title={draftModelLabel} data-testid='sourcegit-woody-draft-model'>
                  {t('sourceGit.commitBox.draftModel', { target: draftModelLabel })}
                </div>
              ) : null
            ) : (
              <div className='text-warning' data-testid='sourcegit-woody-draft-model-missing'>
                {t('sourceGit.commitBox.draftModelMissing')}
              </div>
            )}
          </div>
          <div className='flex flex-wrap items-center gap-10px'>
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

          <div className='flex flex-col gap-6px'>
            {FIELD_KEYS.map((key) => {
              const isMultiline = key === 'solution' || key === 'tests';
              const label = t(`conversation.explorer.scm.commit.message.${key}`);
              if (isMultiline) {
                return (
                  <div key={key} className='flex flex-col gap-2px'>
                    <span className='text-11px font-500 text-t-secondary'>{label}</span>
                    <Input.TextArea
                      className='text-12px'
                      autoSize={{ minRows: 2, maxRows: 5 }}
                      disabled={wfBusy}
                      value={fields[key]}
                      data-testid={`sourcegit-woody-field-${key}`}
                      onChange={(value) => setFields((prev) => ({ ...prev, [key]: value }))}
                    />
                  </div>
                );
              }
              return (
                <Input
                  key={key}
                  size='mini'
                  disabled={wfBusy}
                  addBefore={label}
                  value={fields[key]}
                  data-testid={`sourcegit-woody-field-${key}`}
                  onChange={(value) => setFields((prev) => ({ ...prev, [key]: value }))}
                />
              );
            })}
          </div>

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

          <div className='flex items-center flex-wrap gap-6px justify-end pt-2px'>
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
            ) : wfState === 'confirmation' ? (
              <>
                <Button
                  size='mini'
                  disabled={!allFieldsFilled || wfBusy}
                  onClick={() => void handleCommitWorkflow(false)}
                >
                  {t('conversation.explorer.scm.commit.commitOnly')}
                </Button>
                <Button
                  size='mini'
                  type='primary'
                  disabled={!allFieldsFilled || wfBusy}
                  onClick={() => void handleCommitWorkflow(true)}
                >
                  {t('conversation.explorer.scm.commit.commitAndPush')}
                </Button>
              </>
            ) : (
              <Button
                size='mini'
                type='primary'
                disabled={wfBusy || !checks || targetPaths.length === 0 || (!draftReady && !allFieldsFilled)}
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
