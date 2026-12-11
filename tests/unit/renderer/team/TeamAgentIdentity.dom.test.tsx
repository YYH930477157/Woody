import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

const useSWRMock = vi.fn();
const usePresetAssistantInfoMock = vi.fn();
const getConversationOrNullMock = vi.fn();
const resolveAgentAvatarMock = vi.fn(() => ({ kind: 'fallback' }) as const);

vi.mock('swr', () => ({
  __esModule: true,
  default: (...args: unknown[]) => useSWRMock(...args),
}));

vi.mock('@/renderer/hooks/agent/usePresetAssistantInfo', () => ({
  usePresetAssistantInfo: (...args: unknown[]) => usePresetAssistantInfoMock(...args),
}));

vi.mock('@/renderer/pages/conversation/utils/conversationCache', () => ({
  getConversationOrNull: (...args: unknown[]) => getConversationOrNullMock(...args),
}));

vi.mock('@renderer/utils/model/agentLogo', () => ({
  useAgentLogos: () => ({}),
  resolveAgentLogo: () => null,
  resolveAgentAvatar: (...args: unknown[]) => resolveAgentAvatarMock(...args),
}));

vi.mock('@renderer/utils/platform', () => ({
  resolveBackendAssetUrl: (value: string | undefined) => value,
}));

import TeamAgentIdentity from '@/renderer/pages/team/components/TeamAgentIdentity';

describe('TeamAgentIdentity', () => {
  beforeEach(() => {
    useSWRMock.mockReset();
    usePresetAssistantInfoMock.mockReset();
    getConversationOrNullMock.mockReset();
    resolveAgentAvatarMock.mockReturnValue({ kind: 'fallback' });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, text: () => Promise.resolve('<svg></svg>') }))
    );
  });

  it('prefers the team slot name over preset assistant name when conversation identity exists', () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-1' } });
    usePresetAssistantInfoMock.mockReturnValue({
      info: { name: 'Writer Assistant', logo: '✍️', isEmoji: true },
    });

    render(
      <TeamAgentIdentity assistant_name='Legacy Runtime Name' assistant_backend='claude' conversation_id='conv-1' />
    );

    expect(screen.getByText('Legacy Runtime Name')).toBeInTheDocument();
    expect(screen.queryByText('Writer Assistant')).not.toBeInTheDocument();
  });

  it('falls back to the runtime name when no preset assistant info exists', () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-1' } });
    usePresetAssistantInfoMock.mockReturnValue({ info: null });

    render(
      <TeamAgentIdentity assistant_name='Legacy Runtime Name' assistant_backend='claude' conversation_id='conv-1' />
    );

    expect(screen.getByText('Legacy Runtime Name')).toBeInTheDocument();
  });

  it('falls back to a safe assistant label when the runtime name is empty', () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-1' } });
    usePresetAssistantInfoMock.mockReturnValue({ info: null });

    render(<TeamAgentIdentity assistant_name='' assistant_backend='claude' conversation_id='conv-1' />);

    expect(screen.getByText('Assistant')).toBeInTheDocument();
  });

  it('renders preset image logo through ThemedLogo', async () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-1' } });
    usePresetAssistantInfoMock.mockReturnValue({
      info: {
        name: 'Claude Code',
        logo: 'http://127.0.0.1:1/api/assets/logos/ai-major/claude.svg',
        isEmoji: false,
        backend: 'claude',
      },
    });
    getConversationOrNullMock.mockResolvedValue(undefined);
    resolveAgentAvatarMock.mockReturnValue({
      kind: 'image',
      value: 'http://127.0.0.1:1/api/assets/logos/ai-major/claude.svg',
    });

    const { container } = render(
      <TeamAgentIdentity assistant_name='' assistant_backend='claude' conversation_id='conv-1' />
    );

    // Wait for ThemedLogo detection to settle
    await act(async () => {
      await Promise.resolve();
    });

    // Non-tintable SVG (no currentColor in stub) → renders as <img>
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
  });

  it('renders the leader crown as a warning-stroked line icon with its test ids and tooltip', async () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-1' } });
    usePresetAssistantInfoMock.mockReturnValue({ info: null });

    render(
      <TeamAgentIdentity
        assistant_name='电表总管'
        assistant_backend='aionrs'
        assistant_id='woody-meter-lead'
        conversation_id='conv-1'
        isLeader
      />
    );

    const crownWrapper = screen.getByTestId('team-leader-crown');
    const crownIcon = screen.getByTestId('team-leader-crown-icon');
    const svg = crownIcon.querySelector('svg');

    expect(crownIcon).toHaveClass('i-icon', 'i-icon-crown');
    expect(svg).toHaveAttribute('fill', 'none');
    expect(svg).toHaveAttribute('stroke', 'var(--warning)');
    expect(svg).toHaveAttribute('width', '13');
    expect(svg).toHaveAttribute('height', '13');

    fireEvent.mouseEnter(crownWrapper);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Team Leader');
  });

  it('does not render the leader crown for non-leader members', () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-1' } });
    usePresetAssistantInfoMock.mockReturnValue({ info: null });

    render(
      <TeamAgentIdentity
        assistant_name='告警专家'
        assistant_backend='aionrs'
        assistant_id='woody-alarm-expert'
        conversation_id='conv-1'
      />
    );

    expect(screen.queryByTestId('team-leader-crown')).not.toBeInTheDocument();
  });

  it('uses the mapped expert line icon and keeps member names in primary text at weight 500', () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-1' } });
    usePresetAssistantInfoMock.mockReturnValue({
      info: {
        name: '告警专家',
        logo: 'http://127.0.0.1:1/api/assets/logos/woody-alarm.jpg',
        isEmoji: false,
        backend: 'aionrs',
      },
    });

    const { container } = render(
      <TeamAgentIdentity
        assistant_name='告警专家'
        assistant_backend='aionrs'
        assistant_id='builtin-woody-alarm-expert'
        conversation_id='conv-1'
        color='#5c9ea4'
        avatarSize={22}
        avatarTestId='identity-avatar'
        nameTestId='identity-name'
      />
    );

    const avatar = screen.getByTestId('identity-avatar');
    expect(avatar).toHaveAttribute('data-avatar-kind', 'expert');
    expect(avatar.style.getPropertyValue('--member-avatar-color')).toBe('#5c9ea4');
    expect(avatar.querySelector('span.i-icon.i-icon-caution')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();

    const name = screen.getByTestId('identity-name');
    expect(name).toHaveClass('font-500', 'text-t-primary');
    expect(name.style.color).toBe('');
  });
});
