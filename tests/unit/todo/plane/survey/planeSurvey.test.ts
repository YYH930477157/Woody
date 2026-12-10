/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TodoStoreData } from '@/common/types/todo/todoTypes';
import { createPlaneService, type TokenCipher } from '@process/services/todo/plane';
import { surveyFileName } from '@process/services/todo/plane/survey';
import { fakePlane, type FakePlaneData } from '../planeFake';
import { SURVEY_BASE, SURVEY_SECRETS, SURVEY_TOKEN, surveyWorkspace, withoutNames } from './surveyFixture';

const NOW = new Date(2026, 11, 9, 10, 0).getTime();

const cipher: TokenCipher = {
  isAvailable: () => true,
  encrypt: (plaintext) => Buffer.from(plaintext, 'utf8'),
  decrypt: (encrypted) => encrypted.toString('utf8'),
};

describe('Plane template survey', () => {
  let dir: string;
  let fake: ReturnType<typeof fakePlane>;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plane-survey-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const survey = async (data: FakePlaneData, samples: string[] = [], active = false) => {
    fake = fakePlane(data);
    const store: TodoStoreData = { version: 1, todos: [], processed_message_ids: [] };
    const service = createPlaneService({
      configFile: path.join(dir, 'plane.json'),
      cipher,
      store: {
        list: () => store.todos,
        withLock: async (mutate) => mutate(store),
        update: async () => null,
      },
      fetch: fake.fetch,
      newId: () => 'todo_1',
      now: () => NOW,
      sleep: async () => {},
      appVersion: '2.2.12',
    });
    const { id } = await service.save({
      name: '内网 Plane',
      url: `${SURVEY_BASE}/meter-team/`,
      token: SURVEY_TOKEN,
      active,
    });
    return service.survey(id, samples);
  };

  it('finds the description templates of tasks and defects, in their order', async () => {
    const result = await survey(surveyWorkspace());
    expect(result).toMatchObject({
      connection: '内网 Plane',
      collected_at: NOW,
      app_version: '2.2.12',
      issue_path: 'issues',
      description_source: 'list',
      min_repeat: 3,
    });
    const task = result.template.task;
    expect(task).toMatchObject({ items: 5, described: 5 });
    expect(task.lines.map((line) => line.text)).toEqual([
      '【任务说明】',
      '【完成情况】',
      '自测结果：',
      '字段',
      '内容',
      '负责人',
      '版本',
    ]);
    expect(task.lines[0]).toMatchObject({ path: 'h3', items: 5, position: 0, lead: false });
    expect(task.lines.find((line) => line.text === '自测结果：')).toMatchObject({ bold: true, items: 5 });

    const defect = result.template.defect;
    expect(defect).toMatchObject({ items: 4, described: 4 });
    expect(defect.lines.map((line) => line.text)).toEqual(['问题描述：', '【原因分析】', '【解决方案】', '回归结果：']);
    // Two closed defects carry content after the heading, two open ones only the heading.
    expect(defect.lines[1]).toMatchObject({ items: 4, lead: true, bold: false });
    expect(defect.lines[0]).toMatchObject({ items: 4, lead: true, bold: true });
  });

  it('leaves out titles, content, people, addresses and table values', async () => {
    const result = await survey(surveyWorkspace(), ['BC-6']);
    const text = withoutNames(result);
    for (const secret of SURVEY_SECRETS) expect(text).not.toContain(secret);
    expect(text).not.toContain('北辰 A1');
    expect(result.projects[0]).toMatchObject({ alias: 'P1', name: '北辰 A1' });
  });

  it('describes projects: states, labels, counts and how defects are recognised', async () => {
    const result = await survey(surveyWorkspace());
    expect(result.projects).toEqual([
      {
        alias: 'P1',
        name: '北辰 A1',
        states: [
          { name: '待处理', group: 'unstarted', default: true },
          { name: '待回归', group: 'started', default: false },
          { name: '已完成', group: 'completed', default: false },
          { name: '已关闭', group: 'completed', default: false },
        ],
        labels: ['缺陷', '需求'],
        types: null,
        items: {
          total: 9,
          mine: 7,
          task: 5,
          defect: 4,
          by_type: 0,
          by_label: 4,
          groups: { unstarted: 3, started: 2, completed: 4 },
        },
      },
    ]);
    expect(result.probes.find((probe) => probe.endpoint === 'issue_types')).toMatchObject({
      ok: 0,
      failed: 1,
      error: 'NOT_FOUND',
      status: 404,
    });
  });

  it('lists field names and the shape of fields open-source Plane does not have, never their values', async () => {
    const result = await survey(surveyWorkspace());
    expect(result.field_items).toBe(9);
    expect(result.fields[0]).toEqual({
      key: 'regression_info',
      types: ['object'],
      filled: 4,
      standard: false,
      nested: ['verifier', 'version'],
    });
    expect(result.fields.find((field) => field.key === 'description_html')).toMatchObject({
      standard: true,
      filled: 9,
    });
  });

  it('reads the samples the user named, with their comments, and says which could not be read', async () => {
    const result = await survey(surveyWorkspace(), [
      'bc-6',
      `${SURVEY_BASE}/meter-team/projects/p1/issues/t1`,
      'hello world',
      'BC-99',
      'bc-6',
    ]);
    const given = result.samples.filter((sample) => sample.source === 'given');
    expect(given.map((sample) => [sample.given, sample.kind, sample.state, sample.group])).toEqual([
      [1, 'defect', '已关闭', 'completed'],
      [2, 'task', '已完成', 'completed'],
    ]);
    expect(given[0].blocks.slice(0, 4)).toEqual([
      { path: 'p', lead: '问题描述：', hidden: 6 },
      { path: 'p', lead: '【原因分析】', hidden: 6 },
      { path: 'p', lead: '【解决方案】', hidden: 7 },
      { path: 'p', lead: '回归结果：', hidden: 4 },
    ]);
    expect(given[0].comments).toEqual([[{ path: 'p', hidden: 14 }], [{ path: 'p', lead: '回归结果：', hidden: 2 }]]);
    expect(given[1].html).toContain('<h3>【任务说明】</h3><p>[14]</p>');
    expect(given[1].html).toContain('<tr><td>负责人</td><td>[2]</td></tr>');
    expect(result.sample_errors).toEqual([
      { given: 3, error: 'INVALID_URL' },
      { given: 4, error: 'NOT_FOUND' },
    ]);
    expect(result.probes.find((probe) => probe.endpoint === 'identifier')).toMatchObject({ ok: 1, failed: 1 });
  });

  it('picks typical filled and blank descriptions of each kind when no sample is named', async () => {
    const result = await survey(surveyWorkspace());
    const picked = result.samples.map((sample) => [sample.source, sample.kind, sample.group]);
    expect(picked).toEqual([
      ['picked', 'task', 'completed'],
      ['picked', 'task', 'completed'],
      ['picked', 'task', 'unstarted'],
      ['picked', 'task', 'unstarted'],
      ['picked', 'defect', 'completed'],
      ['picked', 'defect', 'completed'],
      ['picked', 'defect', 'started'],
      ['picked', 'defect', 'started'],
    ]);
    // It still learns whether one item, a number and comments can be read.
    expect(result.probes.map((probe) => [probe.endpoint, probe.ok, probe.failed])).toEqual([
      ['me', 1, 0],
      ['members', 1, 0],
      ['projects', 1, 0],
      ['states', 1, 0],
      ['labels', 1, 0],
      ['issues', 1, 0],
      ['issue', 1, 0],
      ['identifier', 1, 0],
      ['comments', 1, 0],
      ['issue_types', 0, 1],
    ]);
  });

  it('reads descriptions one by one when lists leave them out', async () => {
    const result = await survey(surveyWorkspace({ listWithoutDescriptions: true }));
    expect(result.description_source).toBe('detail');
    expect(result.template.task.lines.map((line) => line.text)).toContain('【任务说明】');
    expect(result.template.defect.lines.map((line) => line.text)).toContain('【原因分析】');
    expect(result.probes.find((probe) => probe.endpoint === 'issue')).toMatchObject({ ok: 9, failed: 0 });
  });

  it('lists work item types and their custom properties where Plane has them', async () => {
    const result = await survey(
      surveyWorkspace({
        workItemsOnly: true,
        types: {
          p1: {
            segment: 'work-item-types',
            types: [
              { id: 'ty-task', name: '任务', is_default: true },
              { id: 'ty-bug', name: '缺陷' },
              { id: 'ty-old', name: '旧类型', is_active: false },
            ],
            properties: {
              'ty-bug': [
                { id: 'pr1', display_name: '回归版本', property_type: 'TEXT', is_required: true },
                { id: 'pr2', display_name: '回归人', property_type: 'RELATION', relation_type: 'USER', is_multi: true },
              ],
            },
          },
        },
      })
    );
    expect(result.issue_path).toBe('work-items');
    expect(result.projects[0].types).toEqual([
      { name: '任务', default: true, properties: [] },
      {
        name: '缺陷',
        default: false,
        properties: [
          { name: '回归版本', type: 'TEXT', required: true, multi: false },
          { name: '回归人', type: 'RELATION/USER', required: false, multi: true },
        ],
      },
    ]);
  });

  it('works for a guest, past public projects the user never joined and projects Plane refuses', async () => {
    const base = surveyWorkspace();
    const result = await survey(
      surveyWorkspace({
        // A guest may not list the workspace members; their own project's members stand in.
        guest: true,
        projectMembers: { p1: base.members.map((member) => member.member ?? member) },
        projects: [
          { id: 'p0', name: '公开项目', identifier: 'GK', is_member: false },
          { id: 'p1', name: '北辰 A1', identifier: 'BC', is_member: true },
          { id: 'p9', name: '老项目', identifier: 'LX' },
        ],
        forbidden: ['p0', 'p9'],
        types: {
          p1: { segment: 'issue-types', types: [{ id: 'ty-task', name: '任务', is_default: true }], properties: {} },
        },
      })
    );
    expect(result.projects.map((project) => [project.alias, project.not_member ?? false])).toEqual([
      ['P1', true],
      ['P2', false],
      ['P3', true],
    ]);
    // A refused project does not stop the types of the readable one after it.
    expect(result.projects[1]).toMatchObject({
      items: { total: 9, task: 5, defect: 4 },
      types: [{ name: '任务', default: true, properties: [] }],
    });
    expect(fake.calls.some((call) => call.path.includes('/projects/p0/'))).toBe(false);
    expect(result.probes).toEqual(
      expect.arrayContaining([
        { endpoint: 'members', ok: 0, failed: 1, error: 'FORBIDDEN', status: 403 },
        expect.objectContaining({ endpoint: 'project_members', ok: 1 }),
      ])
    );
    expect(result.template.defect.lines.map((line) => line.text)).toEqual([
      '问题描述：',
      '【原因分析】',
      '【解决方案】',
      '回归结果：',
    ]);
    // 李四 stands on a line of its own in every defect; only the member list keeps it out.
    for (const secret of SURVEY_SECRETS) expect(withoutNames(result)).not.toContain(secret);
  });

  it('names the saved file plainly, without folders or characters Windows refuses', () => {
    expect(surveyFileName('Plane模板信息-20261209')).toBe('Plane模板信息-20261209.md');
    expect(surveyFileName('..\\..\\Windows/system.md')).toBe('system.md');
    expect(surveyFileName('a:b?<c>.MD')).toBe('a_b__c_.md');
    expect(surveyFileName('  ')).toBe('plane-template-survey.md');
  });

  it('fails as a whole only when the token or the address does not work', async () => {
    await expect(survey(surveyWorkspace({ token: 'another-token' }))).rejects.toThrow('PLANE_AUTH');
  });
});
