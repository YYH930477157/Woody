/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { diffNotesStorageKey, type DiffNote, type DiffNoteSide, type NewDiffNoteInput } from './diffNotes';

const EMPTY_NOTES: ReadonlyArray<DiffNote> = [];
let fallbackNoteSeq = 0;

function isDiffNoteSide(value: unknown): value is DiffNoteSide {
  return value === 'added' || value === 'removed' || value === 'context';
}

function isDiffNote(value: unknown): value is DiffNote {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.file === 'string' &&
    isDiffNoteSide(candidate.side) &&
    typeof candidate.line === 'number' &&
    Number.isFinite(candidate.line) &&
    typeof candidate.code === 'string' &&
    typeof candidate.text === 'string' &&
    typeof candidate.createdAt === 'number' &&
    Number.isFinite(candidate.createdAt)
  );
}

function createNoteId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  fallbackNoteSeq += 1;
  return `diff-note-${Date.now()}-${fallbackNoteSeq}`;
}

function readStoredNotes(storageKey: string): DiffNote[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isDiffNote);
  } catch {
    return [];
  }
}

function writeStoredNotes(storageKey: string, notes: ReadonlyArray<DiffNote>): void {
  try {
    if (notes.length === 0) {
      localStorage.removeItem(storageKey);
    } else {
      localStorage.setItem(storageKey, JSON.stringify(notes));
    }
  } catch {
    // Storage unavailable or full: keep notes in memory for this visit only.
  }
}

type StoredNotesState = {
  storageKey: string | null;
  notes: DiffNote[];
};

/** State and mutators returned by {@link useDiffNotes}. */
export type UseDiffNotesResult = {
  notes: ReadonlyArray<DiffNote>;
  addNote: (input: NewDiffNoteInput) => void;
  updateNote: (id: string, text: string) => void;
  deleteNote: (id: string) => void;
  clearNotes: () => void;
};

/**
 * Manages persisted line notes for a requirement's diff under
 * `team-diff-notes:<teamId>:<requirementKey>` in localStorage.
 */
export function useDiffNotes(teamId: string, requirementKey?: string): UseDiffNotesResult {
  const storageKey = teamId && requirementKey ? diffNotesStorageKey(teamId, requirementKey) : null;
  const [state, setState] = useState<StoredNotesState>(() => ({
    storageKey,
    notes: storageKey ? readStoredNotes(storageKey) : [],
  }));

  useEffect(() => {
    setState((prev) =>
      prev.storageKey === storageKey ? prev : { storageKey, notes: storageKey ? readStoredNotes(storageKey) : [] }
    );
  }, [storageKey]);

  const commit = useCallback(
    (updater: (prev: DiffNote[]) => DiffNote[]) => {
      if (!storageKey) return;
      setState((prev) => {
        const current = prev.storageKey === storageKey ? prev.notes : readStoredNotes(storageKey);
        const next = updater(current);
        writeStoredNotes(storageKey, next);
        return { storageKey, notes: next };
      });
    },
    [storageKey]
  );

  const addNote = useCallback(
    (input: NewDiffNoteInput) => {
      const text = input.text.trim();
      if (!text) return;
      const created: DiffNote = {
        id: createNoteId(),
        file: input.file,
        side: input.side,
        line: input.line,
        code: input.code,
        text,
        createdAt: Date.now(),
      };
      commit((prev) => [...prev, created]);
    },
    [commit]
  );

  const updateNote = useCallback(
    (id: string, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      commit((prev) => prev.map((note) => (note.id === id ? { ...note, text: trimmed } : note)));
    },
    [commit]
  );

  const deleteNote = useCallback(
    (id: string) => {
      commit((prev) => prev.filter((note) => note.id !== id));
    },
    [commit]
  );

  const clearNotes = useCallback(() => {
    commit(() => []);
  }, [commit]);

  const notes = !storageKey ? EMPTY_NOTES : state.storageKey === storageKey ? state.notes : readStoredNotes(storageKey);

  return { notes, addNote, updateNote, deleteNote, clearNotes };
}
