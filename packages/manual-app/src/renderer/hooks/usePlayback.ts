/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The chats hand in a whole chapter's answers or text at once. The page shows them one after the
 * other, as they were found and written, and never anything that did not happen.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ManualDetail, ManualPart } from '@/common/types/todo/manualRun';

export type Scene =
  /** Something was found out, or not found. */
  | { kind: 'answer'; part: string; point: string }
  /** A piece of the text was written. */
  | { kind: 'block'; part: string; index: number }
  /** The second reader agreed with a piece of the text. */
  | { kind: 'tick'; part: string; index: number };

const sameBlock = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function scenesOfPart(before: ManualPart | undefined, after: ManualPart): Scene[] {
  const part = after.id;
  const states = new Map(before?.points.map(({ id, state }) => [id, state]));
  const answers = after.points
    .filter(({ id, state }) => state !== 'open' && (states.get(id) ?? 'open') === 'open')
    .map(({ id }): Scene => ({ kind: 'answer', part, point: id }));
  const blocks = after.blocks.flatMap((block, index): Scene[] =>
    sameBlock(block, before?.blocks[index]) ? [] : [{ kind: 'block', part, index }]
  );
  const agreed = before?.needs === 'review' && after.needs === 'nothing';
  const ticks = agreed ? after.blocks.map((_, index): Scene => ({ kind: 'tick', part, index })) : [];
  return [...answers, ...blocks, ...ticks];
}

/** What happened between two looks at a manual, in the order of its chapters. */
export function scenesOf(before: ManualDetail, after: ManualDetail): Scene[] {
  const parts = new Map(before.parts.map((part) => [part.id, part]));
  return after.parts.flatMap((part) => scenesOfPart(parts.get(part.id), part));
}

const PACE: Record<Scene['kind'], [calm: number, busy: number]> = {
  answer: [2_600, 900],
  block: [900, 260],
  tick: [220, 80],
};
/** With more than this waiting it goes faster: the page must not fall far behind the work. */
const BUSY = 14;
export const paceOf = ({ kind }: Scene, waiting: number): number => PACE[kind][waiting > BUSY ? 1 : 0];

export type Playback = {
  /** What is being shown now. */
  scene: Scene | null;
  /** The answer after it, to have its code at hand. */
  next: Scene | null;
  isHidden: (part: string, what: 'point' | 'block', which: string | number) => boolean;
  /** Pieces of a chapter that are ticked off; all of them once nothing is left to play. */
  ticked: (part: ManualPart) => number;
};

export function usePlayback(detail: ManualDetail | null, isRunning: boolean): Playback {
  const [waiting, setWaiting] = useState<Scene[]>([]);
  const last = useRef<ManualDetail | null>(null);

  useEffect(() => {
    const before = last.current;
    last.current = detail;
    if (!detail || !before || !isRunning) {
      // The end of the work shows everything at once; the finished book is what counts then.
      if (!isRunning) setWaiting([]);
      return;
    }
    const scenes = scenesOf(before, detail);
    if (scenes.length > 0) setWaiting((now) => [...now, ...scenes]);
  }, [detail, isRunning]);

  const [scene = null] = waiting;
  useEffect(() => {
    if (!scene) return undefined;
    const timer = setTimeout(() => setWaiting((now) => now.slice(1)), paceOf(scene, waiting.length));
    return () => clearTimeout(timer);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- more to come must not start the scene anew
  }, [scene]);

  return useMemo(() => {
    const later = new Set(
      waiting
        .slice(1)
        .flatMap((entry) =>
          entry.kind === 'answer'
            ? [`${entry.part} point ${entry.point}`]
            : entry.kind === 'block'
              ? [`${entry.part} block ${entry.index}`]
              : []
        )
    );
    return {
      scene,
      next: waiting.slice(1).find(({ kind }) => kind === 'answer') ?? null,
      isHidden: (part, what, which) => later.has(`${part} ${what} ${which}`),
      ticked: ({ id, needs, blocks }) => {
        if (needs !== 'nothing') return 0;
        return blocks.length - waiting.filter((entry) => entry.kind === 'tick' && entry.part === id).length;
      },
    };
  }, [scene, waiting]);
}
