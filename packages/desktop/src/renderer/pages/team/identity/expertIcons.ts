/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type React from 'react';
import type { TChatConversation } from '@/common/config/storage';
import {
  AllApplication,
  Caution,
  ChartSpline,
  Computer,
  DocSearch,
  ShieldCheck,
  SlidersVertical,
  Speed,
  Time,
  type IconProps,
} from '@renderer/components/icons';

export type ExpertIconComponent = React.ComponentType<IconProps>;

/**
 * Built-in Woody expert assistant IDs mapped to Lucide line icons from `@renderer/components/icons`.
 * Keys omit the optional `builtin-` prefix; lookup strips it via {@link normalizeExpertAssistantId}.
 */
export const EXPERT_ICONS: Readonly<Record<string, ExpertIconComponent>> = {
  'woody-meter-lead': Speed,
  'woody-alarm-expert': Caution,
  'woody-profile-expert': ChartSpline,
  'woody-display-expert': Computer,
  'woody-status-expert': AllApplication,
  'woody-qos-expert': SlidersVertical,
  'woody-clock-expert': Time,
  'woody-verifier': ShieldCheck,
  'woody-doc-specialist': DocSearch,
};

/** Strip leading/trailing whitespace and an optional `builtin-` prefix from an assistant id. */
export function normalizeExpertAssistantId(assistantId: string | null | undefined): string {
  const trimmed = assistantId?.trim();
  if (!trimmed) return '';
  return trimmed.replace(/^builtin-/, '');
}

/** Return the line icon component for a built-in Woody expert id, or null for other assistants. */
export function resolveExpertIcon(assistantId: string | null | undefined): ExpertIconComponent | null {
  const normalized = normalizeExpertAssistantId(assistantId);
  if (!normalized || !Object.hasOwn(EXPERT_ICONS, normalized)) return null;
  return EXPERT_ICONS[normalized];
}

/**
 * Resolve the assistant id for a team member from its slot id, preset metadata,
 * or conversation snapshot/extras (supports both raw and `builtin-` prefixed ids).
 */
export function resolveMemberAssistantId(params: {
  assistantId?: string | null;
  presetAssistantId?: string | null;
  conversation?: TChatConversation | null;
}): string | undefined {
  const explicit = params.assistantId?.trim();
  if (explicit) return explicit;

  const preset = params.presetAssistantId?.trim();
  if (preset) return preset;

  const snapshotId = params.conversation?.assistant?.id?.trim();
  if (snapshotId) return snapshotId;

  const extra = params.conversation?.extra as
    | {
        assistant_id?: unknown;
        preset_assistant_id?: unknown;
      }
    | undefined;
  const extraAssistantId = typeof extra?.assistant_id === 'string' ? extra.assistant_id.trim() : '';
  if (extraAssistantId) return extraAssistantId;

  const extraPresetId = typeof extra?.preset_assistant_id === 'string' ? extra.preset_assistant_id.trim() : '';
  if (extraPresetId) return extraPresetId;

  return undefined;
}
