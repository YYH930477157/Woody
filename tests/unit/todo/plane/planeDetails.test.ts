/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { TodoPlaneRef } from '@/common/types/todo/planeTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import {
  describePlaneItem,
  normalizeIdentifier,
  parseItemUrl,
  planeErrorText,
  resolvePlaneTarget,
  type PlaneItemDetails,
} from '@process/services/todo/plane/details';

const ref: TodoPlaneRef = {
  connection_id: 'conn_1',
  issue_id: '7d1c2a3b-0000-4000-8000-000000000002',
  project_id: '5e6f7a8b-0000-4000-8000-000000000001',
  identifier: 'BC-2',
  url: 'https://plane.example.test/meter-team/projects/5e6f7a8b-0000-4000-8000-000000000001/issues/7d1c2a3b-0000-4000-8000-000000000002',
  state_id: 's-todo',
  state_name: '待处理',
  state_group: 'unstarted',
  kind: 'defect',
  priority: 'urgent',
};
const todos: ITodoItem[] = [
  { id: 'manual', title: '手动待办', status: 'pending', source: 'manual', created_at: 1, updated_at: 1 },
  {
    id: 'todo_2',
    title: '显示屏偶发花屏',
    status: 'pending',
    source: 'plane',
    created_at: 1,
    updated_at: 1,
    plane_ref: ref,
  },
];

describe('which Plane work item a request means', () => {
  it('reads readable ids in any case and rejects anything else', () => {
    expect(normalizeIdentifier(' bc-2 ')).toBe('BC-2');
    expect(normalizeIdentifier('METER_X-120')).toBe('METER_X-120');
    for (const value of ['BC2', '2-BC', 'BC-', '', undefined, 'BC-2; drop'])
      expect(normalizeIdentifier(value)).toBeNull();
  });

  it('reads a work item page link by its ids or its readable id', () => {
    expect(parseItemUrl(ref.url)).toEqual({
      project_id: ref.project_id,
      issue_id: ref.issue_id,
      origin: 'https://plane.example.test',
      workspace_slug: 'meter-team',
    });
    expect(parseItemUrl('https://plane.example.test/meter-team/browse/bc-14/')).toEqual({
      identifier: 'BC-14',
      origin: 'https://plane.example.test',
      workspace_slug: 'meter-team',
    });
    expect(parseItemUrl('https://plane.example.test/meter-team/projects/')).toBeNull();
    expect(parseItemUrl('not a link')).toBeNull();
    expect(parseItemUrl('file:///C:/BC-2')).toBeNull();
  });

  it('prefers the todo on the list, which knows its connection', () => {
    expect(resolvePlaneTarget({ todo_id: 'todo_2' }, todos)).toEqual({ kind: 'ref', ref, todo_id: 'todo_2' });
    expect(resolvePlaneTarget({ identifier: 'bc-2' }, todos)).toEqual({ kind: 'ref', ref, todo_id: 'todo_2' });
    expect(resolvePlaneTarget({ url: ref.url }, todos)).toEqual({ kind: 'ref', ref, todo_id: 'todo_2' });
    expect(resolvePlaneTarget({ identifier: 'BC-9' }, todos)).toEqual({ kind: 'identifier', identifier: 'BC-9' });
    expect(resolvePlaneTarget({ url: 'https://plane.example.test/meter-team/browse/BC-9' }, todos)).toEqual({
      kind: 'identifier',
      identifier: 'BC-9',
      origin: 'https://plane.example.test',
      workspace_slug: 'meter-team',
    });
    // A todo that is not from Plane, or nothing usable, means no work item.
    expect(resolvePlaneTarget({ todo_id: 'manual' }, todos)).toBeNull();
    expect(resolvePlaneTarget({}, todos)).toBeNull();
  });
});

describe('what the agent reads back', () => {
  const item: PlaneItemDetails = {
    connection: '内网 Plane',
    identifier: 'BC-2',
    url: ref.url,
    title: '显示屏偶发花屏',
    kind: 'defect',
    state: '待处理',
    state_group: 'unstarted',
    priority: 'urgent',
    project: '北辰 A1',
    assignees: ['测试用户'],
    labels: ['缺陷'],
    start_date: null,
    target_date: '2026-12-10',
    created_by: '测试工程师',
    created_at: '2026-12-01 17:00',
    updated_at: '2026-12-02 09:30',
    completed_at: null,
    parent: null,
    description: '复现步骤：\n- 连续掉电 3 次',
    comments: [{ author: '测试工程师', at: '2026-12-02 09:30', text: '样机 3 号可复现' }],
    older_comments: 2,
    links: [{ title: '测试报告', url: 'https://docs.example.test/report' }],
    attachments: [{ name: 'log.txt', size: 4096 }],
    images: [],
    downloaded: false,
    unread: [],
    todo_id: 'todo_2',
  };

  it('gives the whole work item as plain text', () => {
    const text = describePlaneItem(item);
    for (const part of [
      'BC-2 · defect · 显示屏偶发花屏',
      'Plane: 内网 Plane · project 北辰 A1',
      'State: 待处理 (unstarted) · priority urgent',
      'Assignees: 测试用户',
      'Dates: due 2026-12-10',
      'Todo id: todo_2',
      'Description:\n复现步骤：\n- 连续掉电 3 次',
      'Comments (3, oldest first):\n(2 older comments not shown)\n- 测试工程师 · 2026-12-02 09:30:\n样机 3 号可复现',
      'Links:\n- 测试报告 — https://docs.example.test/report',
      '- log.txt (4 KB)',
    ])
      expect(text).toContain(part);
    expect(text).not.toContain('Not read from this Plane');
  });

  it('says what it could not read and when the item is not on the list', () => {
    const text = describePlaneItem({
      ...item,
      todo_id: undefined,
      comments: [],
      older_comments: 0,
      links: [],
      attachments: [],
      description: '',
      unread: ['links', 'attachments'],
    });
    expect(text).toContain('Not on the user’s todo list.');
    expect(text).toContain('Description:\n(empty)');
    expect(text).toContain('Comments (0, oldest first):\n(none)');
    expect(text).toContain('Not read from this Plane: links, attachments.');
    expect(text).not.toContain('Links:');
  });

  it('explains failures without any secret', () => {
    expect(planeErrorText('NOT_CONFIGURED')).toContain('Settings → Plane配置');
    expect(planeErrorText('AUTH')).toContain('token');
    expect(planeErrorText('HTTP')).toContain('HTTP');
  });

  it('lists undownloaded images and explains how to fetch them', () => {
    const text = describePlaneItem({
      ...item,
      downloaded: false,
      images: [
        { n: 1, where: 'description', source: 'https://s3.example.test/a.png?X-Amz-Signature=secret123' },
        { n: 2, where: 'comment', source: '11111111-2222-3333-4444-555555555555', author: 'Wang Wu' },
        { n: 3, where: 'attachment', source: '22222222-3333-4444-5555-666666666666', name: 'screen.png' },
      ],
    });
    expect(text).toContain(
      'Images (3), marked [image n] above. They are not downloaded: call plane_item again with images: true to save them as local files you can view.'
    );
    expect(text).toContain('- [image 1] in the description');
    expect(text).toContain('- [image 2] in a comment by Wang Wu');
    expect(text).toContain('- [image 3] attachment screen.png');
    expect(text).not.toContain('X-Amz-Signature');
    expect(text).not.toContain('secret123');
  });

  it('lists downloaded image file paths and points failures at the Plane page without leaking URLs', () => {
    const text = describePlaneItem({
      ...item,
      downloaded: true,
      images: [
        {
          n: 1,
          where: 'description',
          source: 'https://s3.example.test/a.png?X-Amz-Signature=secret123',
          file: 'C:\\plane-images\\conn_1\\i2\\3f2a9c1e0b7d4a55.png',
        },
        {
          n: 2,
          where: 'comment',
          source: 'https://s3.example.test/b.png?X-Amz-Signature=secret456',
          author: 'Wang Wu',
          error: 'Plane gives no download for it: an older Plane, or the file was removed',
        },
        {
          n: 3,
          where: 'attachment',
          source: '22222222-3333-4444-5555-666666666666',
          name: 'screen.png',
          file: 'C:\\plane-images\\conn_1\\i2\\abcdef0123456789.png',
        },
      ],
    });
    expect(text).toContain(
      'Images (3), saved as local files for viewing. Woody deletes them when the todo is done, or 3 days after last use when the work item is not on the todo list.'
    );
    expect(text).toContain('- [image 1] in the description: C:\\plane-images\\conn_1\\i2\\3f2a9c1e0b7d4a55.png');
    expect(text).toContain(
      `- [image 2] in a comment by Wang Wu: not downloaded (Plane gives no download for it: an older Plane, or the file was removed). Open the work item page in a browser to see it: ${ref.url}`
    );
    expect(text).toContain('- [image 3] attachment screen.png: C:\\plane-images\\conn_1\\i2\\abcdef0123456789.png');
    expect(text).not.toContain('X-Amz-Signature');
    expect(text).not.toContain('secret123');
    expect(text).not.toContain('secret456');
  });
});

describe('work item links that are not plain ids', () => {
  it('ignores ids that could change the API path', () => {
    expect(parseItemUrl('https://plane.example.test/meter-team/projects/../issues/i2')).toBeNull();
    expect(parseItemUrl('https://plane.example.test/meter-team/projects/p1/issues/i2%2F..%2Fmembers')).toBeNull();
  });
});
