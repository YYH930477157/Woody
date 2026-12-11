/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import useSWR from 'swr';
import { usePresetAssistantInfo } from '@renderer/hooks/agent/usePresetAssistantInfo';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { resolveMemberAssistantId } from '@renderer/pages/team/identity/expertIcons';
import MemberAvatar from '@renderer/pages/team/identity/MemberAvatar';
import { useTeammateColor } from '@renderer/pages/team/identity/TeamIdentityContext';

type Props = {
  senderName: string;
  /** Sender teammate's conversation id — enables preset-aware avatar resolution via conversation extras. */
  senderConversationId?: string;
  /** Precomputed backend logo URL (fallback when no preset avatar is found). */
  backendLogo?: string | null;
  /** Optional member identity color override (falls back to TeamIdentityContext). */
  color?: string;
};

/**
 * Avatar shown next to a teammate's message bubble. Delegates to MemberAvatar so
 * built-in Woody experts render their line icon while other assistants keep their
 * preset picture, emoji, backend logo, or tinted initial.
 */
const TeammateMessageAvatar: React.FC<Props> = ({ senderName, senderConversationId, backendLogo = null, color }) => {
  // Share the SWR key with AgentChatSlot / TeamAgentIdentity so this hits cache
  // instead of firing another fetch for the same conversation.
  const { data: conversation } = useSWR(senderConversationId ? ['team-conversation', senderConversationId] : null, () =>
    getConversationOrNull(senderConversationId!)
  );
  const { info: presetInfo } = usePresetAssistantInfo(conversation ?? undefined);
  const contextColor = useTeammateColor(senderConversationId);
  const resolvedColor = color ?? contextColor;
  const assistantId = resolveMemberAssistantId({
    presetAssistantId: presetInfo?.assistantId,
    conversation: conversation ?? undefined,
  });

  let imageSrc: string | undefined;
  let emoji: string | undefined;
  if (presetInfo) {
    if (!presetInfo.isFallback) {
      if (presetInfo.isEmoji) {
        emoji = presetInfo.logo;
      } else {
        imageSrc = presetInfo.logo;
      }
    }
  } else if (backendLogo) {
    imageSrc = backendLogo;
  }

  return (
    <MemberAvatar
      name={senderName}
      assistantId={assistantId}
      color={resolvedColor}
      size={20}
      imageSrc={imageSrc}
      imageAlt={presetInfo?.name || senderName}
      emoji={emoji}
    />
  );
};

export default TeammateMessageAvatar;
