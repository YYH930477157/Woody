import { Tooltip } from '@arco-design/web-react';
import { Crown } from '@renderer/components/icons';
import { usePresetAssistantInfo } from '@renderer/hooks/agent/usePresetAssistantInfo';
import { resolveAgentAvatar, useAgentLogos } from '@renderer/utils/model/agentLogo';
import React from 'react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { resolveMemberAssistantId } from '../identity/expertIcons';
import MemberAvatar from '../identity/MemberAvatar';

type Props = {
  assistant_name: string;
  assistant_backend: string;
  /** Optional assistant id from the team slot (supports raw and `builtin-` ids). */
  assistant_id?: string;
  icon?: string;
  /** When provided, enables preset-aware avatar (emoji / custom svg) via the agent's conversation extras. */
  conversation_id?: string;
  /** Member identity color CSS value for the avatar. */
  color?: string;
  /** Square avatar box size in pixels (defaults to 16). */
  avatarSize?: number;
  /** Render the avatar in grayscale (e.g. when warm-up failed). */
  avatarGrayscale?: boolean;
  /** Optional `data-testid` placed on the avatar element. */
  avatarTestId?: string;
  isLeader?: boolean;
  className?: string;
  nameClassName?: string;
  nameStyle?: React.CSSProperties;
  nameTestId?: string;
  crownClassName?: string;
  /** Overlay node rendered at the corner of the avatar (e.g. status dot or failure mark). */
  avatarOverlay?: React.ReactNode;
};

const TeamAgentIdentity: React.FC<Props> = ({
  assistant_name,
  assistant_backend,
  assistant_id,
  icon,
  conversation_id,
  color,
  avatarSize = 16,
  avatarGrayscale = false,
  avatarTestId,
  isLeader = false,
  className,
  nameClassName,
  nameStyle,
  nameTestId,
  crownClassName,
  avatarOverlay,
}) => {
  const { t } = useTranslation();
  const logos = useAgentLogos();
  // Share the SWR key with AgentChatSlot / TeamChatEmptyState so this hits cache instead of firing a fetch
  const { data: conversation } = useSWR(conversation_id ? ['team-conversation', conversation_id] : null, () =>
    getConversationOrNull(conversation_id!)
  );
  const { info: presetInfo } = usePresetAssistantInfo(conversation ?? undefined);
  const displayName = assistant_name || presetInfo?.name || 'Assistant';
  const agentAvatar = resolveAgentAvatar(logos, { icon, backend: assistant_backend });
  const resolvedAssistantId = resolveMemberAssistantId({
    assistantId: assistant_id,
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
  } else if (agentAvatar.kind === 'image') {
    imageSrc = agentAvatar.value;
  } else if (agentAvatar.kind === 'emoji') {
    emoji = agentAvatar.value;
  }

  return (
    <div className={['flex items-center gap-8px', className].filter(Boolean).join(' ')}>
      <MemberAvatar
        name={displayName}
        assistantId={resolvedAssistantId}
        color={color}
        size={avatarSize}
        imageSrc={imageSrc}
        emoji={emoji}
        grayscale={avatarGrayscale}
        overlay={avatarOverlay}
        testId={avatarTestId}
      />
      <span
        data-testid={nameTestId}
        className={['min-w-0 flex-1 truncate', nameClassName ?? 'font-500 text-t-primary'].filter(Boolean).join(' ')}
        style={nameStyle}
      >
        {displayName}
      </span>
      {isLeader && (
        <Tooltip content={t('team.create.teamLeader', { defaultValue: 'Team Leader' })} mini>
          <span
            data-testid='team-leader-crown'
            className={['shrink-0 inline-flex items-center leading-none', crownClassName].filter(Boolean).join(' ')}
          >
            <Crown data-testid='team-leader-crown-icon' theme='outline' size={13} fill='var(--warning)' />
          </span>
        </Tooltip>
      )}
    </div>
  );
};

export default TeamAgentIdentity;
