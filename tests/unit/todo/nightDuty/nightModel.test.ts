/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { duration, nextOccurrence, nightEnd, nightError } from '@/renderer/pages/team/Workbench/NightDuty/nightModel';

const at = (hours: number, minutes: number) => new Date(2026, 11, 9, hours, minutes, 0, 0);

describe('nextOccurrence', () => {
  it('is tomorrow morning when started in the evening', () => {
    expect(nextOccurrence('07:30', at(22, 15))?.getTime()).toBe(new Date(2026, 11, 10, 7, 30).getTime());
  });

  it('is later today when started after midnight', () => {
    expect(nextOccurrence('07:30', at(1, 0))?.getTime()).toBe(at(7, 30).getTime());
  });

  it('is tomorrow when the time is exactly now', () => {
    expect(nextOccurrence('07:30', at(7, 30))?.getDate()).toBe(10);
  });

  it('rejects malformed times', () => {
    expect(nextOccurrence('25:00', at(1, 0))).toBeNull();
    expect(nextOccurrence('7.30', at(1, 0))).toBeNull();
    expect(nextOccurrence('', at(1, 0))).toBeNull();
  });
});

describe('nightEnd', () => {
  it('gives the end and a padded label', () => {
    expect(nightEnd('7:30', at(22, 0))).toEqual({ until: new Date(2026, 11, 10, 7, 30).getTime(), label: '07:30' });
  });

  it('refuses an end only minutes away', () => {
    expect(nightEnd('07:30', at(7, 25))).toEqual({ error: 'tooSoon' });
  });

  it('refuses an invalid time', () => {
    expect(nightEnd('x', at(7, 25))).toEqual({ error: 'invalid' });
  });
});

describe('duration', () => {
  it('splits into hours and minutes and never goes negative', () => {
    expect(duration(0, (9 * 60 + 15) * 60_000 + 59_000)).toEqual({ hours: 9, minutes: 15 });
    expect(duration(10, 0)).toEqual({ hours: 0, minutes: 0 });
  });
});

describe('nightError', () => {
  const t = ((key: string) => `T:${key}`) as never;

  it('translates night error keys and shows other messages as they are', () => {
    expect(nightError(t, new Error('team.workbench.night.errors.dirty'))).toBe('T:team.workbench.night.errors.dirty');
    expect(nightError(t, new Error('backend down'))).toBe('backend down');
    expect(nightError(t, 'plain')).toBe('plain');
  });
});
