/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef, useState } from 'react';
import { TeamQuestionCard } from './TeamQuestionCard';
import { useTeamQuestionContext } from './TeamQuestionContext';
import styles from './TeamQuestionDialog.module.css';

/**
 * Fallback non-blocking floating host for pending team questions.
 * Whenever the asking member's chat is active on screen, PendingQuestionBar renders
 * the paged question card inline right above the SendBox and this component yields.
 * When the user is viewing another tab or the overview/delivery board, this shows
 * the same compact paged card at the bottom-right without dimming or blocking the page.
 */
const TeamQuestionDialog: React.FC = () => {
  const context = useTeamQuestionContext();
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragOriginRef = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const shown = context?.shown;
  const hasVisibleInlineCard = context?.questions.some(
    (candidate) => !context.isPostponed(candidate.id) && context.hasInlineHost(candidate.slot_id)
  );
  if (!context || !shown || context.hasInlineHost(shown.slot_id) || hasVisibleInlineCard) return null;

  const handleHeaderPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    dragOriginRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      baseX: offset.x,
      baseY: offset.y,
    };
    setDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      const origin = dragOriginRef.current;
      if (!origin) return;
      const panelWidth = panelRef.current?.offsetWidth ?? 460;
      const panelHeight = panelRef.current?.offsetHeight ?? 360;
      const minX = -(window.innerWidth - panelWidth - 28);
      const maxX = 12;
      const minY = -(window.innerHeight - panelHeight - 68);
      const maxY = 12;
      setOffset({
        x: Math.min(maxX, Math.max(minX, origin.baseX + (moveEvent.clientX - origin.startX))),
        y: Math.min(maxY, Math.max(minY, origin.baseY + (moveEvent.clientY - origin.startY))),
      });
    };

    const onUp = () => {
      dragOriginRef.current = null;
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      ref={panelRef}
      className={styles.floatingWrap}
      style={
        offset.x !== 0 || offset.y !== 0 ? { transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` } : undefined
      }
    >
      <TeamQuestionCard
        key={shown.id}
        context={context}
        question={shown}
        draggable
        dragging={dragging}
        onHeaderPointerDown={handleHeaderPointerDown}
        onHeaderDoubleClick={() => setOffset({ x: 0, y: 0 })}
      />
    </div>
  );
};

export default TeamQuestionDialog;
