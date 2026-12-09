/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * 待办事项数据契约。
 *
 * 同一份 todo.json 由两个写入方共享:Electron 主进程(todoStore,UI 操作)
 * 和 todo MCP 子进程(agent 调用)。双方各自实现了相同的「mkdir 锁 + 临时文件
 * rename」原子写协议,字段契约以本文件为准;MCP 侧是零依赖 JS,按同样结构
 * 手写镜像。
 *
 * The todo.json file has two writers: the Electron main process (UI actions)
 * and the todo MCP child process (agent calls). Both implement the same
 * mkdir-lock + tmp-rename atomic write protocol. This file is the contract;
 * the dependency-free MCP script mirrors it by hand.
 */

import type { TodoPlaneRef } from './planeTypes';
import type { TodoHandoff } from './workbench';

export type TodoStatus = 'pending' | 'waiting' | 'done';
/** 'plane': synced from a Plane work item assigned to the user; Plane is the source of truth. */
export type TodoSource = 'manual' | 'email' | 'agent' | 'plane';

/** 执行步骤拆解:卡片显示进度,详情抽屉里可直接勾选。 */
export interface ITodoSubtask {
  id: string;
  text: string;
  done: boolean;
}

/** 邮件来源引用:由邮件扫描创建的待办携带,用于溯源与按 Message-ID 去重。 */
export interface TodoEmailRef {
  message_id: string;
  subject: string;
  from: string;
  received_at: number;
  /** Mail thread (Outlook ConversationID): later mail in the thread is checked against this todo. */
  thread_id?: string;
}

/** Why the email scan left an email out of the todo list. */
export type EmailSkipReason = 'not_mine' | 'fyi' | 'automated' | 'tracked' | 'other';

/** An email the scan, or the user, decided is not one of the user's todos; kept so it can be reviewed and restored. */
export interface TodoSkippedEmail {
  message_id: string;
  subject: string;
  from: string;
  received_at: number;
  thread_id?: string;
  reason: EmailSkipReason;
  /** Who the ask is actually for, when reason is not_mine. */
  owner?: string;
  /** One-line explanation from the scan. */
  note?: string;
  /** 'user' when the user removed an email todo as not theirs. */
  by: 'scan' | 'user';
  at: number;
}

/** A user correction of a scan decision; the most recent ones are shown to later scans. */
export interface TodoScanFeedback {
  verdict: 'mine' | 'not_mine';
  subject: string;
  from: string;
  owner?: string;
  at: number;
}

export interface ITodoItem {
  id: string;
  title: string;
  notes?: string;
  /** 截止/完成节点,epoch 毫秒;无日期为 null。 */
  due_at?: number | null;
  status: TodoStatus;
  /** status=waiting 时的阻塞原因(待客户/上下游回复等),详情抽屉展示。 */
  blocked_reason?: string;
  /** 要求人/发起人显示名;邮件待办缺省取 email_ref.from。 */
  requester?: string;
  /** Project the task belongs to (product, model or project code); the heatmap and the filter group by it. */
  project?: string;
  /** 执行步骤拆解。 */
  subtasks?: ITodoSubtask[];
  completed_at?: number | null;
  source: TodoSource;
  email_ref?: TodoEmailRef | null;
  /** Set on todos synced from Plane. */
  plane_ref?: TodoPlaneRef | null;
  /** Set when the user handed the todo to a workbench's code team; kept locally, never sent to Plane. */
  handoff?: TodoHandoff | null;
  created_at: number;
  updated_at: number;
}

export interface TodoStoreData {
  version: 1;
  todos: ITodoItem[];
  /** 已被邮件扫描消化过的 Message-ID,防重复建待办。 */
  processed_message_ids: string[];
  last_scan_at?: number | null;
  last_scan_status?: string | null;
  /** Emails reviewed without creating a todo, oldest first (capped). */
  skipped_emails?: TodoSkippedEmail[];
  /** User corrections of scan decisions, oldest first (capped). */
  scan_feedback?: TodoScanFeedback[];
}

export interface EmailAddress {
  name: string;
  address: string;
}

/** 邮件快照单条(由邮件源适配器产出,MCP 的 email_snapshot_read 读取)。 */
export interface EmailSnapshotItem {
  message_id: string;
  subject: string;
  from_name?: string;
  from_address?: string;
  received_at: number;
  folder?: string;
  body_preview: string;
  unread?: boolean;
  to?: EmailAddress[];
  cc?: EmailAddress[];
  thread_id?: string;
  importance?: 'high' | 'low';
  /** Flagged for follow-up by the user in the mail client. */
  flagged?: boolean;
  /** List-*, Auto-Submitted and Precedence header lines, which mark bulk or machine-sent mail. */
  list_headers?: string[];
}

/** The mailbox owner: the user the scan creates todos for. */
export interface EmailMailbox {
  names: string[];
  addresses: string[];
}

export interface EmailSnapshot {
  fetched_at: number;
  source: string;
  error?: string;
  mailbox?: EmailMailbox;
  emails: EmailSnapshotItem[];
}

export type TodoScanResult = {
  ok: boolean;
  message: string;
  emails_fetched?: number;
  conversation_id?: string;
  job_id?: string;
};

/** A persisted conversation created by an email scan run. */
export interface TodoScanSession {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
  status?: string;
}

export type TodoStatusInfo = {
  last_scan_at: number | null;
  last_scan_status: string | null;
  source_ready: boolean;
  source_message: string;
};
