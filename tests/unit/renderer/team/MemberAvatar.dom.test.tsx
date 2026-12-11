/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TChatConversation } from '@/common/config/storage';
import {
  EXPERT_ICONS,
  normalizeExpertAssistantId,
  resolveExpertIcon,
  resolveMemberAssistantId,
} from '@/renderer/pages/team/identity/expertIcons';
import MemberAvatar, { memberAvatarInitial, memberAvatarRadius } from '@/renderer/pages/team/identity/MemberAvatar';

const EXPECTED_EXPERT_CLASSES = [
  ['woody-meter-lead', 'i-icon-speed'],
  ['woody-alarm-expert', 'i-icon-caution'],
  ['woody-profile-expert', 'i-icon-chart-spline'],
  ['woody-display-expert', 'i-icon-computer'],
  ['woody-status-expert', 'i-icon-all-application'],
  ['woody-qos-expert', 'i-icon-sliders-vertical'],
  ['woody-clock-expert', 'i-icon-time'],
  ['woody-verifier', 'i-icon-shield-check'],
  ['woody-doc-specialist', 'i-icon-doc-search'],
] as const;

describe('MemberAvatar', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, text: () => Promise.resolve('<svg></svg>') }))
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(EXPECTED_EXPERT_CLASSES)(
    'renders the mapped line icon for %s in both raw and builtin- prefixed id forms',
    (expertId, expectedIconClass) => {
      for (const candidateId of [expertId, `builtin-${expertId}`]) {
        const { unmount } = render(
          <MemberAvatar
            name='Expert'
            assistantId={candidateId}
            color='#5c9ea4'
            size={24}
            imageSrc='http://127.0.0.1:1/api/assets/logos/ignored.jpg'
            emoji='⚡'
            testId='expert-avatar'
          />
        );

        const avatar = screen.getByTestId('expert-avatar');
        const iconSpan = avatar.querySelector(`span.i-icon.${expectedIconClass}`);
        const svg = iconSpan?.querySelector('svg');

        expect(avatar).toHaveAttribute('data-avatar-kind', 'expert');
        expect(avatar.style.getPropertyValue('--member-avatar-color')).toBe('#5c9ea4');
        expect(avatar.style.borderRadius).toBe('6px');
        expect(iconSpan).not.toBeNull();
        expect(svg).toHaveAttribute('fill', 'none');
        expect(svg).toHaveAttribute('stroke', 'currentColor');
        expect(svg).toHaveAttribute('width', String(Math.round(24 * 0.6)));
        expect(svg).toHaveAttribute('height', String(Math.round(24 * 0.6)));
        expect(avatar.querySelector('img')).toBeNull();
        unmount();
      }
    }
  );

  it('covers every entry registered in EXPERT_ICONS', () => {
    expect(Object.keys(EXPERT_ICONS).toSorted()).toEqual(EXPECTED_EXPERT_CLASSES.map(([id]) => id).toSorted());
  });

  it('clips non-expert pictures inside the rounded-square box', () => {
    render(
      <MemberAvatar
        name='Claude'
        assistantId='custom-claude'
        color='#4f8ac9'
        size={22}
        imageSrc='http://127.0.0.1:1/api/assets/logos/claude.png'
        imageAlt='Claude Code'
        testId='picture-avatar'
      />
    );

    const avatar = screen.getByTestId('picture-avatar');
    const img = avatar.querySelector('img');

    expect(avatar).toHaveAttribute('data-avatar-kind', 'image');
    expect(avatar.style.borderRadius).toBe('6px');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('src', 'http://127.0.0.1:1/api/assets/logos/claude.png');
    expect(img).toHaveAttribute('alt', 'Claude Code');
  });

  it('renders non-expert emojis inside the rounded-square box', () => {
    render(<MemberAvatar name='Writer' color='#9481bf' size={20} emoji='✍️' testId='emoji-avatar' />);

    const avatar = screen.getByTestId('emoji-avatar');
    expect(avatar).toHaveAttribute('data-avatar-kind', 'emoji');
    expect(avatar.style.borderRadius).toBe('6px');
    expect(avatar).toHaveTextContent('✍️');
  });

  it('falls back to the first letter tinted with the member color when no icon, picture, or emoji exists', () => {
    render(<MemberAvatar name='电表总管' color='#b58a5e' size={24} testId='letter-avatar' />);

    const avatar = screen.getByTestId('letter-avatar');
    expect(avatar).toHaveAttribute('data-avatar-kind', 'letter');
    expect(avatar).toHaveTextContent('电');
    expect(avatar.style.getPropertyValue('--member-avatar-color')).toBe('#b58a5e');
  });

  it('uses 4px corner radius below 20px and 6px at 20px and up, defaulting to the leader brand color', () => {
    const { rerender } = render(<MemberAvatar name='Alice' size={16} testId='sized-avatar' />);
    let avatar = screen.getByTestId('sized-avatar');
    expect(avatar.style.width).toBe('16px');
    expect(avatar.style.height).toBe('16px');
    expect(avatar.style.borderRadius).toBe('4px');
    expect(avatar.style.getPropertyValue('--member-avatar-color')).toBe('var(--brand)');

    rerender(<MemberAvatar name='Alice' size={20} testId='sized-avatar' />);
    avatar = screen.getByTestId('sized-avatar');
    expect(avatar.style.borderRadius).toBe('6px');

    expect(memberAvatarRadius(16)).toBe(4);
    expect(memberAvatarRadius(19)).toBe(4);
    expect(memberAvatarRadius(20)).toBe(6);
    expect(memberAvatarRadius(48)).toBe(6);
  });

  it('renders overlays alongside the avatar box and applies grayscale only to the box', () => {
    render(
      <MemberAvatar
        name='告警专家'
        assistantId='woody-alarm-expert'
        color='#5c9ea4'
        size={22}
        grayscale
        overlay={<span data-testid='avatar-overlay'>!</span>}
        testId='overlay-avatar'
      />
    );

    const avatar = screen.getByTestId('overlay-avatar');
    const overlay = screen.getByTestId('avatar-overlay');
    const box = avatar.firstElementChild as HTMLElement;

    expect(avatar).toContainElement(overlay);
    expect(box).toHaveClass('grayscale');
    expect(box).not.toContainElement(overlay);
  });

  it('handles blank names, surrogate pairs, and non-expert prototype keys safely', () => {
    expect(memberAvatarInitial('')).toBe('?');
    expect(memberAvatarInitial('   ')).toBe('?');
    expect(memberAvatarInitial('🚀 Launch')).toBe('🚀');
    expect(normalizeExpertAssistantId('  builtin-woody-verifier  ')).toBe('woody-verifier');
    expect(normalizeExpertAssistantId(null)).toBe('');
    expect(resolveExpertIcon('toString')).toBeNull();
    expect(resolveExpertIcon('constructor')).toBeNull();
    expect(resolveExpertIcon('unknown-assistant')).toBeNull();
  });

  it('resolves member assistant id across slot, preset, conversation snapshot, and extras', () => {
    const convWithSnapshot = {
      id: 'conv-1',
      assistant: { id: 'builtin-woody-clock-expert', name: 'Clock' },
      extra: { assistant_id: 'woody-qos-expert' },
    } as unknown as TChatConversation;

    const convWithExtra = {
      id: 'conv-2',
      extra: { preset_assistant_id: 'builtin-woody-doc-specialist' },
    } as unknown as TChatConversation;

    expect(
      resolveMemberAssistantId({
        assistantId: 'woody-meter-lead',
        presetAssistantId: 'woody-verifier',
        conversation: convWithSnapshot,
      })
    ).toBe('woody-meter-lead');
    expect(resolveMemberAssistantId({ presetAssistantId: 'woody-verifier', conversation: convWithSnapshot })).toBe(
      'woody-verifier'
    );
    expect(resolveMemberAssistantId({ conversation: convWithSnapshot })).toBe('builtin-woody-clock-expert');
    expect(resolveMemberAssistantId({ conversation: convWithExtra })).toBe('builtin-woody-doc-specialist');
    expect(resolveMemberAssistantId({ assistantId: '   ', conversation: null })).toBeUndefined();
  });
});
