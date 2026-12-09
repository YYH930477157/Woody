/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlaneSurvey } from '@/common/types/todo/planeSurvey';
import type { PlaneIssue } from '@process/services/todo/plane/mapping';
import type { FakePlaneData } from '../planeFake';

/**
 * A made-up Plane whose tasks and defects use a description template, with content that must never
 * reach the survey: titles, body text, people, mail addresses, links and values in table cells.
 */

export const SURVEY_BASE = 'https://plane.intranet.test';
export const SURVEY_TOKEN = 'survey-token';

const at = (day: number) => new Date(Date.UTC(2026, 10, day, 9)).toISOString();

type TaskContent = { what?: string; done?: string; test?: string; version?: string };

const taskHtml = (content: TaskContent = {}) =>
  `<h3>【任务说明】</h3><p>${content.what ?? ''}</p><h3>【完成情况】</h3><p>${content.done ?? ''}</p>` +
  `<p><strong>自测结果：</strong>${content.test ?? ''}</p>` +
  `<table><tbody><tr><th>字段</th><th>内容</th></tr><tr><td>负责人</td><td>张三</td></tr>` +
  `<tr><td>版本</td><td>${content.version ?? ''}</td></tr></tbody></table>`;

type DefectContent = { problem?: string; cause?: string; fix?: string; result?: string };

const defectHtml = (content: DefectContent = {}) =>
  `<p><strong>问题描述：</strong>${content.problem ?? ''}</p><p>【原因分析】${content.cause ?? ''}</p>` +
  `<p>【解决方案】${content.fix ?? ''}</p><p>回归结果：${content.result ?? ''}</p>` +
  `<p>李四</p><p>联系 zhangsan@example.test 查看日志</p>`;

/** Strings from the made-up content that the survey and its report must leave out. */
export const SURVEY_SECRETS = [
  '整理冻结记录接口说明',
  '单元测试 18 项通过',
  'V2.3.1',
  '采样电阻焊错',
  '改用双字节校验',
  '冻结记录丢失',
  '张三',
  '李四',
  '测试用户',
  'zhangsan',
  'example.test',
  'intranet.test',
  'meter-team',
  SURVEY_TOKEN,
  '保密标题',
  '客户甲',
];

const task = (n: number, done: boolean, content?: TaskContent): PlaneIssue => ({
  id: `t${n}`,
  name: `保密标题 任务 ${n}`,
  sequence_id: n,
  state: done ? 's-done' : 's-todo',
  assignees: [n % 2 ? 'u-me' : 'u-zs'],
  created_at: at(n),
  updated_at: at(n),
  description_html: taskHtml(content),
});

const defect = (n: number, closed: boolean, content?: DefectContent): PlaneIssue =>
  Object.assign(
    {
      id: `d${n}`,
      name: `保密标题 缺陷 ${n}`,
      sequence_id: n,
      state: closed ? 's-closed' : 's-regress',
      assignees: ['u-me'],
      labels: ['l-bug'],
      created_at: at(n),
      updated_at: at(n),
      description_html: defectHtml(content),
    },
    { regression_info: { version: 'V2.3.1', verifier: 'u-ls' } }
  );

export function surveyWorkspace(overrides: Partial<FakePlaneData> = {}): FakePlaneData {
  return {
    token: SURVEY_TOKEN,
    slug: 'meter-team',
    me: { id: 'u-me', display_name: '测试用户', email: 'me@example.test' },
    members: [
      { id: 'm1', member: { id: 'u-me', display_name: '测试用户' } },
      { id: 'm2', member: { id: 'u-zs', display_name: '张三', email: 'zhangsan@example.test' } },
      { id: 'm3', member: { id: 'u-ls', display_name: '李四' } },
    ],
    projects: [{ id: 'p1', name: '北辰 A1', identifier: 'BC' }],
    states: {
      p1: [
        { id: 's-todo', name: '待处理', group: 'unstarted', sequence: 1, default: true },
        { id: 's-regress', name: '待回归', group: 'started', sequence: 2 },
        { id: 's-done', name: '已完成', group: 'completed', sequence: 3 },
        { id: 's-closed', name: '已关闭', group: 'completed', sequence: 4 },
      ],
    },
    labels: {
      p1: [
        { id: 'l-bug', name: '缺陷' },
        { id: 'l-req', name: '需求' },
      ],
    },
    issues: {
      p1: [
        task(1, true, {
          what: '客户甲：整理冻结记录接口说明',
          done: '已提交评审',
          test: '单元测试 18 项通过',
          version: 'V2.3.1',
        }),
        task(2, true, {
          what: '客户甲：补齐掉电补冻流程',
          done: '代码已合入',
          test: '台架测试通过',
          version: 'V2.3.0',
        }),
        task(3, false, { what: '客户甲：保留' }),
        task(4, false),
        task(5, false),
        defect(6, true, {
          problem: '冻结记录丢失',
          cause: '采样电阻焊错',
          fix: '改用双字节校验',
          result: '回归通过',
        }),
        defect(7, true, { problem: '液晶缺段', cause: '驱动时序错误', fix: '调整时序', result: '通过' }),
        defect(8, false),
        defect(9, false),
      ],
    },
    comments: {
      d6: [
        { id: 'c1', comment_html: '<p>回归通过，版本 V2.3.1</p>', created_at: at(20) },
        { id: 'c2', comment_html: '<p><strong>回归结果：</strong>通过</p>', created_at: at(21) },
      ],
    },
    ...overrides,
  };
}

/** Everything the survey sends to the renderer except the project names, which only the screen shows. */
export const withoutNames = (survey: PlaneSurvey): string =>
  JSON.stringify({ ...survey, projects: survey.projects.map(({ name: _name, ...rest }) => rest) });
