/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the page about a manual in work shows, told from the work itself and from what is played. */

import type { TFunction } from 'i18next';
import type { ManualDetail, ManualDrive, ManualPart, ManualPoint } from '@/common/types/todo/manualRun';
import type { Doing, Working } from '../../../shared/types';
import { chapterName, questionText } from '../../../shared/words';
import type { Playback, Scene } from '../../hooks/usePlayback';

export type Phase = 'read' | 'plan' | 'check' | 'write' | 'review' | 'build';

const PHASE_OF_SCENE: Record<Scene['kind'], Phase> = { answer: 'check', block: 'write', tick: 'review' };
type StepKind = NonNullable<ManualDrive['step']>['kind'];
const PHASE_OF_STEP: Record<StepKind, Phase> = {
  read: 'read',
  plan: 'plan',
  place: 'plan',
  check: 'check',
  write: 'write',
  review: 'review',
  build: 'build',
};

/** What is played comes first: the page is a little behind the work. */
export function phaseOf(scene: Scene | null, drive: ManualDrive | null, part: ManualPart | null): Phase {
  if (scene) return PHASE_OF_SCENE[scene.kind];
  if (drive?.step) return PHASE_OF_STEP[drive.step.kind];
  if (part && ['check', 'write', 'review'].includes(part.needs)) return part.needs as Phase;
  return 'plan';
}

/**
 * The chat in front: the one the user chose, the one shown before, or the first. What is played decides on the
 * chapter, and no chat is in front when none is at that one any more.
 */
export function chatInFront(
  working: readonly Working[],
  scene: Scene | null,
  { chosen, before }: { chosen: number | null; before: number | null }
): Working | null {
  const isShown = ({ part }: Working): boolean => !scene || part === scene.part;
  return (
    working.find((chat) => chat.id === chosen && isShown(chat)) ??
    working.find((chat) => chat.id === before && isShown(chat)) ??
    working.find(isShown) ??
    null
  );
}

/** The chapter in front: that of the scene, that of the chat in front, or the one in work. */
export function partInFront(detail: ManualDetail | null, scene: Scene | null, chat: Working | null): ManualPart | null {
  if (!detail) return null;
  const id = scene?.part ?? (chat?.part || detail.now?.part);
  return detail.parts.find((part) => part.id === id) ?? null;
}

/** Points of a chapter that are answered and have been shown. */
export const answeredIn = (part: ManualPart, { isHidden }: Pick<Playback, 'isHidden'>): ManualPoint[] =>
  part.points.filter(({ id, state }) => state !== 'open' && !isHidden(part.id, 'point', id));

export const questionOf = ({ text }: Pick<ManualPoint, 'text'>): string => questionText(text);
export const titleOf = (part: ManualPart | null): string => (part ? chapterName(part.title) : '');

/** One line about what is going on at the moment. */
export function actionOf(
  t: TFunction,
  {
    scene,
    doing,
    part,
    phase,
    name = titleOf(part),
  }: { scene: Scene | null; doing: Doing | null; part: ManualPart | null; phase: Phase; name?: string }
): string {
  if (scene?.kind === 'answer') {
    const point = part?.points.find(({ id }) => id === scene.point);
    const [place] = point?.answers.flatMap(({ places }) => places) ?? [];
    const question = point ? questionOf(point) : '';
    if (place && point?.state !== 'unclear')
      return t('manualApp.scene.place', { file: place.file, line: place.line, question });
    return t(`manualApp.scene.${point?.state === 'unclear' ? 'unclear' : 'nowhere'}`, { question });
  }
  if (scene) return t(`manualApp.scene.${scene.kind}`, { title: titleOf(part) });
  // The chat still says its last words about a chapter that is done.
  if (phase === 'review' && part?.needs === 'nothing') return t('manualApp.scene.tick', { title: titleOf(part) });
  if (!doing) return t(`manualApp.phase.${phase}`, { title: name });
  if (doing.kind === 'read' && !doing.values.to) return t('manualApp.doing.readFrom', doing.values);
  if (doing.kind === 'think' && phase === 'check') return t('manualApp.doing.think', doing.values);
  return t(`manualApp.doing.${doing.kind}`, doing.values);
}

/** Which of the drawings stands for it. */
export function glyphOf(scene: Scene | null, doing: Doing | null, phase: Phase): 'search' | 'match' | Phase {
  if (scene?.kind === 'answer') return 'match';
  if (phase === 'read') return 'search';
  if (phase === 'check') return doing?.kind === 'hand' ? 'match' : 'search';
  return phase;
}
