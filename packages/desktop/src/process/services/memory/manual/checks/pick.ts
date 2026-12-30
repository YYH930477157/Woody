/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Which piece of the check a chat does next, while others work on the same manual. */

import type { ManualRun } from '../types';
import { chatsEach, checkUnits, REST_UNIT, type CheckUnit } from './index';

const PIECES_PER_CHAT = 2;
/**
 * The chat a piece belongs to. Two of a module share one, as the second needs what the first has read;
 * one that goes on for longer is slow, and forgets what it read.
 */
export function chatOf(id: string): string {
  const [, module, piece] = /^check-(\d+)-(\d+)$/.exec(id) ?? [];
  return module && module !== '0' ? `check-${module}/${Math.ceil(Number(piece) / PIECES_PER_CHAT)}` : id;
}

/** Whether a piece builds on what another one finds out. */
function needs(unit: CheckUnit, other: CheckUnit): boolean {
  if (unit === other) return false;
  // What else there is can only be told when all the rest is known, and changed code by the entries it is about.
  if (unit.id === REST_UNIT) return true;
  if (!unit.module.chapter) return Boolean(other.module.chapter);
  // The lines of a checklist point to the entries that say it.
  return unit.questions.length > 0 && other.questions.length === 0 && other.module.chapter === unit.module.chapter;
}

export type Picking = {
  /** Pieces others are working on. */
  taken: readonly string[];
  /** The piece this chat had last, and the chat it belongs to. */
  unit: string | null;
  group: string | null;
};

/** The next piece; `wait` when what is left builds on pieces others have, null when nothing is left. */
export function pickUnit(run: ManualRun, { taken, unit, group }: Picking): CheckUnit | 'wait' | null {
  const open = checkUnits(run).filter(({ id }) => !run.units_done.includes(id));
  if (open.length === 0) return null;
  const others = open.filter(({ id }) => taken.includes(id));
  const free = open.filter((entry) => !others.includes(entry) && !open.some((other) => needs(entry, other)));
  const isAlone = ({ module }: CheckUnit): boolean => !others.some((other) => other.module.chapter === module.chapter);
  const isOwnChat = ({ id }: CheckUnit): boolean => !others.some((other) => chatOf(other.id) === chatOf(id));
  return (
    free.find(({ id }) => id === unit) ??
    free.find(({ id }) => chatOf(id) === group) ??
    // A module of its own comes before a part of one in work: the parts tell each other less then.
    free.find(isAlone) ??
    free.find(isOwnChat) ??
    // The rest belongs to chats at work: they have read the code for it already, a new one would begin again.
    (chatsEach(run) > 1 ? free[0] : undefined) ??
    (others.length > 0 ? 'wait' : open[0])
  );
}
