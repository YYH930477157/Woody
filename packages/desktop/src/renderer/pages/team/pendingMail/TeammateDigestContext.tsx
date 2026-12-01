/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useMemo } from 'react';
import type { IMessageText, TMessage } from '@/common/chat/chatLib';

type TeammateDigestValue = {
  /** Fold teammate messages into one line per run (the lead's chat). */
  collapse: boolean;
  /** Switch the team page to the activity board. */
  openBoard?: () => void;
};

const TeammateDigestContext = createContext<TeammateDigestValue>({ collapse: false });

/**
 * Nested providers merge: the team page supplies `openBoard`, the lead's chat
 * turns `collapse` on.
 */
export const TeammateDigestProvider: React.FC<Partial<TeammateDigestValue> & { children: React.ReactNode }> = ({
  collapse,
  openBoard,
  children,
}) => {
  const parent = useContext(TeammateDigestContext);
  const value = useMemo(
    () => ({ collapse: collapse ?? parent.collapse, openBoard: openBoard ?? parent.openBoard }),
    [collapse, openBoard, parent.collapse, parent.openBoard]
  );
  return <TeammateDigestContext.Provider value={value}>{children}</TeammateDigestContext.Provider>;
};

export const useTeammateDigest = (): TeammateDigestValue => useContext(TeammateDigestContext);

/** A message another member sent (team system notices stay visible). */
export const isTeammateBubble = (message: TMessage): message is IMessageText =>
  message.type === 'text' &&
  message.position === 'left' &&
  message.content.teammateMessage === true &&
  message.content.senderName !== 'team_system';

/**
 * Folds each run of consecutive teammate messages into its first message,
 * marked with the run's senders and size. Other messages pass through.
 */
export const foldTeammateRuns = (messages: TMessage[]): TMessage[] => {
  const result: TMessage[] = [];
  let run: { index: number; senders: string[]; count: number } | null = null;
  for (const message of messages) {
    if (!isTeammateBubble(message)) {
      result.push(message);
      // Rows the list never shows do not split a run.
      const invisible = message.hidden || message.type === 'available_commands' || message.type === 'plan';
      if (!invisible) run = null;
      continue;
    }
    const sender = message.content.senderName?.trim() || '';
    if (run) {
      run.count += 1;
      if (sender && !run.senders.includes(sender)) run.senders.push(sender);
      const head = result[run.index] as IMessageText;
      result[run.index] = {
        ...head,
        content: { ...head.content, teammateDigest: { senders: [...run.senders], count: run.count } },
      };
      continue;
    }
    run = { index: result.length, senders: sender ? [sender] : [], count: 1 };
    result.push({
      ...message,
      content: { ...message.content, teammateDigest: { senders: [...run.senders], count: 1 } },
    });
  }
  return result;
};
