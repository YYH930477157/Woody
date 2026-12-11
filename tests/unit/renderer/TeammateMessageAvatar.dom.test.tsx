/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

const { usePresetAssistantInfoMock, useSWRMock, getConversationOrNullMock } = vi.hoisted(() => ({
  usePresetAssistantInfoMock: vi.fn(),
  useSWRMock: vi.fn(),
  getConversationOrNullMock: vi.fn(),
}));

vi.mock('swr', () => ({
  __esModule: true,
  default: (...args: unknown[]) => useSWRMock(...args),
}));

vi.mock('@renderer/hooks/agent/usePresetAssistantInfo', () => ({
  usePresetAssistantInfo: (...args: unknown[]) => usePresetAssistantInfoMock(...args),
}));

vi.mock('@/renderer/pages/conversation/utils/conversationCache', () => ({
  getConversationOrNull: (...args: unknown[]) => getConversationOrNullMock(...args),
}));

vi.mock('@renderer/components/icons', () => {
  const mockIcon =
    (name: string) =>
    ({ size, className }: { size?: number | string; className?: string }) => (
      <span data-mock-icon={name} className={className} data-size={size} />
    );

  return {
    AllApplication: mockIcon('AllApplication'),
    Caution: mockIcon('Caution'),
    ChartSpline: mockIcon('ChartSpline'),
    Computer: mockIcon('Computer'),
    DocSearch: mockIcon('DocSearch'),
    LinkCloud: mockIcon('LinkCloud'),
    Robot: ({ size, className }: { size?: number; className?: string }) => (
      <span data-testid='robot-fallback' className={className} data-size={size} />
    ),
    ShieldCheck: mockIcon('ShieldCheck'),
    SlidersVertical: mockIcon('SlidersVertical'),
    Speed: mockIcon('Speed'),
    Time: mockIcon('Time'),
  };
});

// Stub fetch to avoid network calls from ThemedLogo's detection
vi.stubGlobal(
  'fetch',
  vi.fn(() => Promise.resolve({ ok: true, text: () => Promise.resolve('<svg></svg>') }))
);

import TeammateMessageAvatar from '@/renderer/pages/conversation/Messages/components/TeammateMessageAvatar';

describe('TeammateMessageAvatar', () => {
  it('renders preset assistant logo as ThemedLogo image when isEmoji is false', async () => {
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

    const { container } = render(<TeammateMessageAvatar senderName='Claude' senderConversationId='conv-1' />);

    // Wait for ThemedLogo detection fetch to settle
    await act(async () => {
      await Promise.resolve();
    });

    // Non-tintable SVG (no currentColor in stub) → renders as <img>
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('alt')).toBe('Claude Code');
  });

  it('renders emoji preset without ThemedLogo', () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-2' } });
    usePresetAssistantInfoMock.mockReturnValue({
      info: { name: 'Writer', logo: '✍️', isEmoji: true, backend: 'claude' },
    });
    getConversationOrNullMock.mockResolvedValue(undefined);

    render(<TeammateMessageAvatar senderName='Writer' senderConversationId='conv-2' />);
    expect(screen.getByText('✍️')).toBeInTheDocument();
  });

  it('renders the mapped expert line icon instead of a picture for built-in Woody experts', () => {
    useSWRMock.mockReturnValue({
      data: {
        id: 'conv-3',
        assistant: { id: 'builtin-woody-alarm-expert', name: '告警专家' },
      },
    });
    usePresetAssistantInfoMock.mockReturnValue({
      info: {
        name: '告警专家',
        logo: 'http://127.0.0.1:1/api/assets/logos/woody-alarm.jpg',
        isEmoji: false,
        backend: 'aionrs',
      },
    });
    getConversationOrNullMock.mockResolvedValue(undefined);

    const { container } = render(
      <TeammateMessageAvatar senderName='告警专家' senderConversationId='conv-3' color='#5c9ea4' />
    );

    const avatar = container.querySelector('[data-avatar-kind="expert"]') as HTMLElement | null;
    expect(avatar).not.toBeNull();
    expect(avatar?.style.borderRadius).toBe('6px');
    expect(avatar?.style.getPropertyValue('--member-avatar-color')).toBe('#5c9ea4');
    expect(container.querySelector('[data-mock-icon="Caution"]')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('falls back to a tinted first-letter rounded square when neither expert id, logo, nor emoji exists', () => {
    useSWRMock.mockReturnValue({ data: { id: 'conv-4' } });
    usePresetAssistantInfoMock.mockReturnValue({ info: null });
    getConversationOrNullMock.mockResolvedValue(undefined);

    const { container } = render(
      <TeammateMessageAvatar senderName='Reviewer' senderConversationId='conv-4' color='#b58a5e' />
    );

    const avatar = container.querySelector('[data-avatar-kind="letter"]') as HTMLElement | null;
    expect(avatar).not.toBeNull();
    expect(avatar).toHaveTextContent('R');
    expect(avatar?.style.borderRadius).toBe('6px');
    expect(avatar?.style.getPropertyValue('--member-avatar-color')).toBe('#b58a5e');
  });
});
