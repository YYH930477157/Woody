/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import i18next, { type TFunction } from 'i18next';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import zhTeam from '@/renderer/services/i18n/locales/zh-CN/team.json';
import zhTodo from '@/renderer/services/i18n/locales/zh-CN/todo.json';
import enTeam from '@/renderer/services/i18n/locales/en-US/team.json';
import enTodo from '@/renderer/services/i18n/locales/en-US/todo.json';

const mocks = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  handOff: vi.fn(),
  addAgent: vi.fn(),
  resolveModel: vi.fn(),
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
}));
vi.mock('@/common', () => ({
  ipcBridge: {
    team: { sendMessage: { invoke: mocks.sendMessage }, addAgent: { invoke: mocks.addAgent } },
    todo: { handOff: { invoke: mocks.handOff } },
    workbench: { get: { invoke: mocks.getSettings }, save: { invoke: mocks.saveSettings } },
  },
}));
vi.mock('@/renderer/pages/team/components/teamCreateModelResolver', () => ({
  resolveDefaultTeamAgentModel: mocks.resolveModel,
}));

import { DOC_EXPERT_ID } from '@/common/types/todo/docStandards';
import { handOffMessage, handOffTodo } from '@/renderer/pages/todo/workbench/handOff';
import { keepOldNameAsAlias, toWorkbench } from '@/renderer/pages/todo/workbench/useWorkbenches';
import { addDocExpert, docTaskFileName, docTaskMessage, findDocExpert } from '@/renderer/pages/team/Workbench/docTasks';

let zh: TFunction;
let en: TFunction;
beforeAll(async () => {
  const make = async (lng: string, team: object, todo: object) => {
    const instance = i18next.createInstance();
    await instance.init({
      lng,
      resources: { [lng]: { translation: { team, todo } } },
      interpolation: { escapeValue: false },
    });
    return instance.t.bind(instance) as TFunction;
  };
  zh = await make('zh-CN', zhTeam, zhTodo);
  en = await make('en-US', enTeam, enTodo);
});

const team = {
  id: 'team-1',
  name: '北辰 A1',
  workspace: 'D:\\work\\beichen-a1',
  assistants: [
    { slot_id: 'lead', role: 'leader', assistant_name: '电表总管', assistant_id: 'woody-meter-lead' },
    { slot_id: 'doc', role: 'teammate', assistant_name: '文档专家', assistant_id: DOC_EXPERT_ID },
  ],
} as unknown as TTeam;
const workbench = toWorkbench(team, [
  { team_id: 'team-1', aliases: ['BC-A1'], requirements_dir: '\\\\fileserver\\北辰A1\\需求文档', updated_at: 1 },
]);

const defect: ITodoItem = {
  id: 'todo_15',
  title: '冻结数据偶发丢失',
  project: 'BC-A1',
  status: 'pending',
  source: 'plane',
  requester: '测试工程师',
  notes: '复现：掉电 3 次后日冻结缺一条。',
  due_at: new Date(2026, 11, 6).getTime(),
  plane_ref: {
    connection_id: 'intranet',
    issue_id: 'i15',
    project_id: 'p1',
    identifier: 'DEMO-15',
    url: 'https://plane.example.test/demo/projects/p1/issues/i15',
    state_id: 's1',
    state_name: 'Todo',
    state_group: 'unstarted',
    kind: 'defect',
    priority: 'urgent',
  },
  created_at: 1,
  updated_at: 1,
};

describe('handing a todo to the code team', () => {
  it('tells the lead what the todo is, where its details are and what to do', () => {
    const text = handOffMessage(zh, defect, workbench, 'zh-CN');
    expect(text).toContain('请处理工作台“北辰 A1”的这个待办');
    expect(text).toContain('标题：冻结数据偶发丢失');
    expect(text).toContain('待办 id：todo_15');
    expect(text).toContain('Plane 工作项：DEMO-15（缺陷） https://plane.example.test/demo/projects/p1/issues/i15');
    expect(text).toContain('提出人：测试工程师');
    expect(text).toContain('摘要：复现：掉电 3 次后日冻结缺一条。');
    expect(text).toContain('需求文档：\\\\fileserver\\北辰A1\\需求文档');
    expect(text).toContain('plane_item');
    expect(text).toContain('workbench_info');
    expect(text).toContain('todo_link_requirement');
    expect(text).not.toMatch(/\{\{|todo\.workbench/);
  });

  it('leaves out what a plain todo does not have', () => {
    const plain: ITodoItem = { ...defect, plane_ref: null, requester: undefined, notes: undefined, due_at: null };
    const bare = toWorkbench(team, []);
    const text = handOffMessage(en, plain, bare, 'en-US');
    expect(text).toContain('Please take care of this todo of the workbench "北辰 A1"');
    expect(text).not.toContain('Plane work item');
    expect(text).not.toContain('Requirement documents');
    expect(text).not.toContain('Due:');
    expect(text).not.toContain('plane_item');
    expect(text).toContain('todo_link_requirement');
  });

  it('sends the message to the lead, then marks the todo', async () => {
    mocks.sendMessage.mockResolvedValue({ accepted: true });
    mocks.handOff.mockResolvedValue({ ...defect, handoff: { team_id: 'team-1', team_name: '北辰 A1', at: 5 } });
    const updated = await handOffTodo(zh, defect, workbench, 'zh-CN');
    expect(mocks.sendMessage).toHaveBeenCalledWith({ team_id: 'team-1', input: expect.stringContaining('DEMO-15') });
    expect(mocks.handOff).toHaveBeenCalledWith({ id: 'todo_15', team_id: 'team-1', team_name: '北辰 A1' });
    expect(updated?.handoff?.team_id).toBe('team-1');

    mocks.handOff.mockClear();
    mocks.sendMessage.mockRejectedValue(new Error('offline'));
    await expect(handOffTodo(zh, defect, workbench, 'zh-CN')).rejects.toThrow('offline');
    // A todo is only marked when its message went out.
    expect(mocks.handOff).not.toHaveBeenCalled();
  });
});

describe('documentation expert tasks', () => {
  it('finds the built-in expert and adds it on the default team model', async () => {
    expect(findDocExpert(team)?.slot_id).toBe('doc');
    expect(findDocExpert({ ...team, assistants: [team.assistants[0]] })).toBeUndefined();

    mocks.resolveModel.mockResolvedValue('deepseek-chat');
    mocks.addAgent.mockResolvedValue({ slot_id: 'doc-2' });
    await addDocExpert(team, '文档专家');
    expect(mocks.resolveModel).toHaveBeenCalledWith({ assistant_id: DOC_EXPERT_ID, assistant_backend: 'aionrs' });
    expect(mocks.addAgent).toHaveBeenCalledWith({
      team_id: 'team-1',
      assistant: { role: 'teammate', assistant_name: '文档专家', assistant_id: DOC_EXPERT_ID, model: 'deepseek-chat' },
    });
  });

  it('names the output after the workbench and the day, without characters Windows refuses', () => {
    const day = new Date(2026, 11, 6, 15).getTime();
    expect(docTaskFileName(zh, 'manual', '北辰 A1', day)).toBe('北辰A1_用户手册_2026-12-06.docx');
    expect(docTaskFileName(zh, 'check', 'A/B:C?', day)).toBe('ABC_需求与代码一致性检查_2026-12-06.xlsx');
    expect(docTaskFileName(en, 'manual', '***', day)).toBe('project_User_Manual_2026-12-06.docx');
    expect(docTaskFileName(zh, 'spec', '北辰 A1', day)).toBe('北辰A1_订货规范_2026-12-06.docx');
  });

  it('gives the expert the folders and the file to write', () => {
    const context = {
      workbenchName: '北辰 A1',
      codeFolder: 'D:\\work\\beichen-a1',
      requirementsDir: '\\\\fileserver\\北辰A1\\需求文档',
      outputDir: 'D:\\work\\beichen-a1\\.woody\\会话文件\\2026-12-06_北辰A1\\成品',
      fileName: '北辰A1_需求与代码一致性检查_2026-12-06.xlsx',
    };
    const check = docTaskMessage(zh, 'check', context);
    expect(check.split('\n')).toEqual([
      '请对照代码检查工作台“北辰 A1”的需求文档。',
      '代码：D:\\work\\beichen-a1',
      '需求文档：\\\\fileserver\\北辰A1\\需求文档',
      '先用 doc_library add 把需求文档文件夹收进文档资料库（已收录且没变的会跳过），之后用 doc_library search 按问题检索，不用反复打开原文件；引用时写明文档、章节和页码。',
      '输出文件：在 D:\\work\\beichen-a1\\.woody\\会话文件\\2026-12-06_北辰A1\\成品 里新建 北辰A1_需求与代码一致性检查_2026-12-06.xlsx',
      '写之前先调用 doc_standard（kind 填 check），按用户设置的公司模板和文档规范写；没有设置就按技能的默认做法。',
      expect.stringContaining('Checking requirements against the code'),
    ]);
    const manual = docTaskMessage(en, 'manual', { ...context, outputDir: null, fileName: 'x.docx' });
    expect(manual).toContain('write the user manual');
    expect(manual).toContain('create x.docx in your output folder');
    expect(manual).toContain('Writing the user manual');
  });

  it('asks for the order specification with its own standard and steps', () => {
    const spec = docTaskMessage(zh, 'spec', {
      workbenchName: '北辰 A1',
      codeFolder: 'D:\\work\\beichen-a1',
      requirementsDir: 'D:\\需求',
      outputDir: null,
      fileName: '北辰A1_订货规范_2026-12-06.docx',
    });
    expect(spec).toContain('请为工作台“北辰 A1”编写订货规范。');
    expect(spec).toContain('doc_standard（kind 填 spec）');
    expect(spec).toContain('Writing an order specification');
  });
});

describe('renaming a workbench', () => {
  it('keeps the todos filed under the old name by making it an alias', async () => {
    mocks.getSettings.mockResolvedValue({
      team_id: 'team-1',
      aliases: ['BC-A1'],
      requirements_dir: null,
      updated_at: 1,
    });
    mocks.saveSettings.mockResolvedValue({});
    expect(await keepOldNameAsAlias('team-1', '北辰 A1', '北辰 A1 电表')).toBe(true);
    expect(mocks.saveSettings).toHaveBeenCalledWith({
      team_id: 'team-1',
      aliases: ['北辰 A1', 'BC-A1'],
      name: '北辰 A1 电表',
    });

    mocks.saveSettings.mockClear();
    // Only the spelling changed, or the old name is an alias already: nothing to keep.
    expect(await keepOldNameAsAlias('team-1', '北辰 A1', '北辰A1')).toBe(false);
    expect(await keepOldNameAsAlias('team-1', 'bc-a1', '北辰 A1 电表')).toBe(false);
    expect(mocks.saveSettings).not.toHaveBeenCalled();
  });
});
