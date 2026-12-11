/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import classNames from 'classnames';
import React from 'react';
import ThemedLogo from '@/renderer/components/agent/ThemedLogo';
import { resolveExpertIcon } from './expertIcons';
import styles from './MemberAvatar.module.css';
import { LEADER_COLOR_INDEX, TEAM_MEMBER_PALETTE } from './teamMemberColors';

const DEFAULT_MEMBER_COLOR = TEAM_MEMBER_PALETTE[LEADER_COLOR_INDEX];

export type MemberAvatarProps = {
  /** Member display name, used for image alt text and letter fallback. */
  name: string;
  /** Assistant id (with or without `builtin-` prefix) used to match built-in Woody expert icons. */
  assistantId?: string | null;
  /** Member identity color CSS value (defaults to the brand leader color). */
  color?: string;
  /** Box width and height in pixels. Corner radius is 6px at 20px and up, 4px below. */
  size: number;
  /** Resolved image URL for non-expert assistants. */
  imageSrc?: string | null;
  /** Optional accessible alt override for `imageSrc` (defaults to `name`). */
  imageAlt?: string;
  /** Resolved emoji glyph for non-expert assistants without a picture. */
  emoji?: string | null;
  /** Render the avatar box in grayscale (e.g. when warm-up failed), leaving overlays intact. */
  grayscale?: boolean;
  /** Optional corner overlay (status badge, failed indicator, etc.). */
  overlay?: React.ReactNode;
  /** Extra classes on the outer avatar container. */
  className?: string;
  /** Optional `data-testid` placed on the outer avatar container. */
  testId?: string;
  /** Marks decorative avatars as hidden from assistive tech. */
  ariaHidden?: boolean;
};

/** Compute the rounded-square corner radius for a member avatar box. */
export function memberAvatarRadius(size: number): number {
  return size >= 20 ? 6 : 4;
}

/** Extract the first Unicode code point from a member name for the letter fallback. */
export function memberAvatarInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return Array.from(trimmed)[0] ?? '?';
}

/**
 * Shared rounded-square avatar for every team member surface.
 *
 * Precedence:
 * 1. Built-in Woody expert -> line icon at ~60% of the box in member color on a tinted surface.
 * 2. Other assistant with picture -> image clipped to the rounded square.
 * 3. Other assistant with emoji -> emoji clipped to the rounded square.
 * 4. Fallback -> first letter in member color on the same tinted surface, weight 500.
 */
const MemberAvatar: React.FC<MemberAvatarProps> = ({
  name,
  assistantId,
  color,
  size,
  imageSrc,
  imageAlt,
  emoji,
  grayscale = false,
  overlay,
  className,
  testId,
  ariaHidden,
}) => {
  const resolvedColor = color?.trim() || DEFAULT_MEMBER_COLOR;
  const radius = memberAvatarRadius(size);
  const ExpertIcon = resolveExpertIcon(assistantId);
  const resolvedImageSrc = imageSrc?.trim() || undefined;
  const resolvedEmoji = emoji?.trim() || undefined;

  const avatarKind = ExpertIcon ? 'expert' : resolvedImageSrc ? 'image' : resolvedEmoji ? 'emoji' : 'letter';
  const iconSize = Math.round(size * 0.6);
  const emojiFontSize = Math.max(10, Math.round(size * 0.62));
  const letterFontSize = Math.max(10, Math.round(size * 0.5));

  const boxClassName = classNames(
    styles.box,
    avatarKind === 'expert' && styles.tinted,
    avatarKind === 'letter' && [styles.tinted, styles.letter],
    avatarKind === 'image' && styles.picture,
    avatarKind === 'emoji' && styles.emoji,
    grayscale && [styles.grayscale, 'grayscale']
  );

  let content: React.ReactNode;
  if (ExpertIcon) {
    content = <ExpertIcon theme='outline' size={iconSize} fill='currentColor' />;
  } else if (resolvedImageSrc) {
    content = <ThemedLogo src={resolvedImageSrc} alt={imageAlt ?? name} className={styles.image} />;
  } else if (resolvedEmoji) {
    content = <span style={{ fontSize: emojiFontSize }}>{resolvedEmoji}</span>;
  } else {
    content = <span style={{ fontSize: letterFontSize }}>{memberAvatarInitial(name)}</span>;
  }

  return (
    <span
      data-testid={testId}
      data-avatar-kind={avatarKind}
      aria-hidden={ariaHidden || undefined}
      className={classNames(styles.avatar, className)}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        ['--member-avatar-color' as string]: resolvedColor,
      }}
    >
      <span className={boxClassName}>{content}</span>
      {overlay}
    </span>
  );
};

export default MemberAvatar;
