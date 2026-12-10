/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import i18next, { type TFunction } from 'i18next';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlaneSurvey } from '@/common/types/todo/planeSurvey';
import enSettings from '@/renderer/services/i18n/locales/en-US/settings.json';
import enTodo from '@/renderer/services/i18n/locales/en-US/todo.json';
import zhSettings from '@/renderer/services/i18n/locales/zh-CN/settings.json';
import zhTodo from '@/renderer/services/i18n/locales/zh-CN/todo.json';
import { createPlaneService } from '@process/services/todo/plane';
import { surveyReport, surveyTime } from '@/renderer/pages/settings/ToolsSettings/PlaneSurvey/surveyReport';
import { fakePlane } from '../planeFake';
import { SURVEY_BASE, SURVEY_SECRETS, SURVEY_TOKEN, surveyWorkspace } from './surveyFixture';

const NOW = new Date(2026, 11, 9, 10, 5).getTime();

async function translator(lng: 'zh-CN' | 'en-US'): Promise<TFunction> {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng,
    resources: {
      'zh-CN': { translation: { settings: zhSettings, todo: zhTodo } },
      'en-US': { translation: { settings: enSettings, todo: enTodo } },
    },
    interpolation: { escapeValue: false },
  });
  return i18n.t;
}

async function collect(dir: string, samples: string[]): Promise<PlaneSurvey> {
  const fake = fakePlane(surveyWorkspace());
  const store = { version: 1 as const, todos: [], processed_message_ids: [] };
  const service = createPlaneService({
    configFile: path.join(dir, 'plane.json'),
    cipher: {
      isAvailable: () => true,
      encrypt: (plaintext) => Buffer.from(plaintext),
      decrypt: (encrypted) => encrypted.toString(),
    },
    store: { list: () => store.todos, withLock: async (mutate) => mutate(store), update: async () => null },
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
    active: false,
  });
  return service.survey(id, samples);
}

describe('survey report', () => {
  let survey: PlaneSurvey;
  let zh: TFunction;
  let en: TFunction;
  let dir: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plane-survey-report-'));
    survey = await collect(dir, ['BC-6', 'BC-99']);
    zh = await translator('zh-CN');
    en = await translator('en-US');
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes every section in the interface language, with no project name or content', () => {
    const report = surveyReport(survey, zh);
    expect(report.startsWith('# Plane 模板信息（Woody 收集）\n')).toBe(true);
    expect(report).toContain(`- 收集时间：${surveyTime(NOW)}`);
    expect(report).toContain('- Woody 版本：2.2.12');
    expect(report).toContain('| 工作项类型 | 失败 1 次：在 Plane 里找不到它，可能已被删除或移走 (HTTP 404) |');
    expect(report).toContain('### P1');
    expect(report).toContain('| 待回归 | 进行中 |  |');
    expect(report).toContain('- 工作项 9 个（我的 7 个）：任务 5，缺陷 4（按类型认出 0，按标签认出 4）');
    expect(report).toContain('- 按状态分组：未开始 3、进行中 2、已完成 4');
    expect(report).toContain('标签：缺陷、需求');
    expect(report).toContain('| regression_info | object | 4 | 否 | verifier, version |');
    expect(report).toContain('### 缺陷：读取 4 个，有描述 4 个');
    expect(report).toContain('| 1 | 问题描述： | p、加粗、行首标题 | 4/4 |');
    expect(report).toContain('### 样例 1：缺陷，P1，状态「已关闭」（已完成），你填的第 1 行');
    expect(report).toContain('p | 【原因分析】 [6]');
    expect(report).toContain('- 第 2 行：');
    for (const secret of [...SURVEY_SECRETS, '北辰 A1']) expect(report).not.toContain(secret);
  });

  it('has an English version, and keeps Markdown tables intact', () => {
    const report = surveyReport(
      {
        ...survey,
        projects: [{ ...survey.projects[0], labels: ['a|b'] }],
      },
      en
    );
    expect(report).toContain('## 1. API');
    expect(report).toContain('Labels: a|b');
    expect(report).toContain('| In open-source Plane |');
    const withPipe = surveyReport(
      {
        ...survey,
        projects: [{ ...survey.projects[0], states: [{ name: '待|回归', group: 'started', default: false }] }],
      },
      en
    );
    expect(withPipe).toContain('| 待\\|回归 | Started |  |');
  });

  it('says a project was skipped because the user is not a member', () => {
    const skipped = { ...survey.projects[0], alias: 'P2', name: '公开项目', not_member: true };
    const report = surveyReport({ ...survey, projects: [survey.projects[0], skipped] }, zh);
    expect(report).toContain('### P2\n\n你不是这个项目的成员，Plane 不让读它的内容，没有读取。\n');
    expect(report).not.toContain('公开项目');
  });
});
