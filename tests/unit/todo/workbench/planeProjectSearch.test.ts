/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('@/common', () => ({ ipcBridge: {} }));

import {
  planeProjectMatch,
  searchPlaneProjects,
  type PlaneProjectChoice,
} from '@/renderer/pages/team/Workbench/PlaneProjectsField';

const choice = (name: string, identifier: string, owner: string | null = null): PlaneProjectChoice => ({
  project: { connection_id: 'c1', project_id: identifier, name, identifier },
  connection: '内网 Plane',
  owner,
});

const beichen = choice('北辰电表二期', 'BCDB2');
const zhenghe = choice('Zhenghe M2', 'ZHM2');
const tianshu = choice('天枢平台', 'TSPT');

describe('finding a Plane project by what the user types', () => {
  it('finds a Chinese name from characters that are not adjacent', () => {
    expect(planeProjectMatch('北电', beichen)).toBeGreaterThan(0);
    expect(planeProjectMatch('北电二', beichen)).toBeGreaterThan(0);
  });

  it('ignores case, spaces and punctuation', () => {
    expect(planeProjectMatch('zhenghe-m2', zhenghe)).toBeGreaterThan(0);
    expect(planeProjectMatch('ZHENGHEM2', zhenghe)).toBeGreaterThan(0);
  });

  it('finds a project by its identifier or its connection', () => {
    expect(planeProjectMatch('bcdb', beichen)).toBeGreaterThan(0);
    expect(planeProjectMatch('内网', tianshu)).toBeGreaterThan(0);
  });

  it('needs every typed word, so a word that is missing finds nothing', () => {
    expect(planeProjectMatch('北辰 天枢', beichen)).toBe(0);
    expect(planeProjectMatch('电北', beichen)).toBe(0);
  });

  it('finds everything for an empty or blank query', () => {
    expect(planeProjectMatch('', tianshu)).toBeGreaterThan(0);
    expect(searchPlaneProjects([beichen, zhenghe, tianshu], '   ')).toEqual([beichen, zhenghe, tianshu]);
  });

  it('puts a whole-word hit before letters scattered through a longer name', () => {
    const scattered = choice('Meter Plus', 'MTP');
    const exact = choice('MP', 'MP-1');
    expect(searchPlaneProjects([scattered, exact], 'mp')[0]).toBe(exact);
  });

  it('puts a free project before a taken one that matches as well', () => {
    const taken = choice('电表一期', 'DB1', '天枢平台');
    const free = choice('电表二期', 'DB2');
    expect(searchPlaneProjects([taken, free], '电表')).toEqual([free, taken]);
  });

  it('leaves out the projects the query does not find', () => {
    expect(searchPlaneProjects([beichen, zhenghe, tianshu], '天枢')).toEqual([tianshu]);
  });
});
