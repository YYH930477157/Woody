import { describe, expect, it, vi } from 'vitest';
import { INTERNAL_TURN_MARKER } from '@/common/chat/chatLib';
import {
  createWorkflowAgentService,
  dropCheckOnlyNotes,
  parseCommitDraft,
} from '@/process/services/sourceControl/workflowAgentService';

const fields = {
  reason: '【OPT】fix',
  scope: '【驱动】',
  solution: 'nullptr',
  impact: '【无影响】',
  tests: 'scan and build',
};
const runtime = (processing = false, turnId: string | null = null) => ({
  runtime: { is_processing: processing, can_send_message: !processing, turn_id: turnId },
});
type Request = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const backend = (answer = JSON.stringify(fields)) => {
  let sent = false;
  const request = vi.fn(async (method: string, path: string): Promise<unknown> => {
    if (method === 'POST' && path.endsWith('/messages')) {
      sent = true;
      return { turn_id: 'workflow-turn', msg_id: 'request-message' };
    }
    if (path.includes('/messages?'))
      return {
        items: [
          { id: 'old-answer', type: 'text', content: { content: 'old unrelated answer' }, position: 'left' },
          { id: 'request-message', type: 'text', position: 'right', content: {} },
          { id: 'new-answer', type: 'text', content: { content: answer }, position: 'left' },
        ],
        has_more_after: false,
      };
    return runtime(false, sent ? 'workflow-turn' : null);
  });
  return request;
};

describe('existing conversation workflow agent', () => {
  it('ignores superseded hidden response text while retaining the hidden request anchor', async () => {
    const request = backend();
    request
      .mockResolvedValueOnce(runtime())
      .mockResolvedValueOnce({ turn_id: 'workflow-turn', msg_id: 'request-message' })
      .mockResolvedValueOnce(runtime(false, 'workflow-turn'))
      .mockResolvedValueOnce({
        items: [
          { id: 'request-message', type: 'text', position: 'right', hidden: true, content: {} },
          { id: 'answer', type: 'text', position: 'left', content: { content: JSON.stringify(fields) } },
          { id: 'superseded', type: 'text', position: 'left', hidden: true, content: { content: 'old text' } },
        ],
        has_more_after: false,
      });
    const service = createWorkflowAgentService({ request: request as Request, capture: async () => new Map() });
    await expect(service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).resolves.toEqual(fields);
  });
  it('generates a draft in the same conversation, using only the response to its own message', async () => {
    const request = backend();
    const service = createWorkflowAgentService({ request: request as Request, capture: async () => new Map() });
    expect(await service.generateMessage('current-chat', 'D:/repo', ['a.cpp'], fields, 'build passed')).toEqual(fields);
    expect(request).toHaveBeenCalledWith(
      'POST',
      '/api/conversations/current-chat/messages',
      expect.objectContaining({
        content: expect.stringContaining('build passed'),
        hidden: true,
      })
    );
    expect(request.mock.calls[1]?.[2]).toEqual(
      expect.objectContaining({
        content: expect.stringContaining('【修改原因】:【BUG[x]|REQ[x]|OPT】说明修改原因'),
      })
    );
  });
  it('asks for one main module, EE/DataFlash storage impact, multi-point paragraphs, and no build results as test steps', async () => {
    const request = backend();
    const service = createWorkflowAgentService({ request: request as Request, capture: async () => new Map() });
    await service.generateMessage('chat', 'repo', ['a.cpp'], fields, '');
    const prompt = (request.mock.calls[1]?.[2] as { content?: string } | undefined)?.content ?? '';
    expect(prompt).toContain('only the one module where the main change is');
    expect(prompt).toContain('at most about 30 characters');
    expect(prompt).toContain('EEPROM (EE) or DataFlash storage structure/layout');
    expect(prompt).toContain('never one long paragraph');
    expect(prompt).toContain('No risk analysis or speculation');
    expect(prompt).toContain('Never mention compiling, building, static scans, lint or type checks');
    expect(prompt).toContain('2-4 most important');
    expect(prompt).toContain('expected result');
    expect(prompt).toContain('All five fields must be nonempty');
    expect(prompt).not.toContain('Workflow checks');
  });
  it('marks commit draft prompts as internal turns while keeping repair prompts visible', async () => {
    const draftRequest = backend();
    const draftService = createWorkflowAgentService({
      request: draftRequest as Request,
      capture: async () => new Map(),
    });
    await draftService.generateMessage('chat', 'repo', ['a.cpp'], fields, '');
    const draftPrompt = (draftRequest.mock.calls[1]?.[2] as { content?: string } | undefined)?.content ?? '';
    expect(draftPrompt.startsWith(`${INTERNAL_TURN_MARKER}\n`)).toBe(true);

    const repairRequest = backend('fixed');
    const repairService = createWorkflowAgentService({
      request: repairRequest as Request,
      capture: async () => new Map(),
    });
    await repairService.repair('chat')({ repoPath: 'repo', selectedPaths: ['a.cpp'], diagnostics: [], attempt: 1 });
    const repairPrompt = (repairRequest.mock.calls[1]?.[2] as { content?: string } | undefined)?.content ?? '';
    expect(repairPrompt.startsWith(INTERNAL_TURN_MARKER)).toBe(false);
  });
  it('blocks before sending when no current conversation is available', async () => {
    const request = backend();
    const service = createWorkflowAgentService({ request: request as Request });
    await expect(
      service.repair(undefined)({ repoPath: 'repo', selectedPaths: ['a.cpp'], diagnostics: [], attempt: 1 })
    ).rejects.toMatchObject({ reasonCode: 'conversationRequired' });
    expect(request).not.toHaveBeenCalled();
  });
  it('does not inject a workflow message into a busy conversation', async () => {
    const request = vi.fn(async () => runtime(true, 'user-turn'));
    const service = createWorkflowAgentService({ request: request as Request });
    await expect(service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).rejects.toMatchObject({
      reasonCode: 'conversationBusy',
    });
    expect(request).toHaveBeenCalledOnce();
  });
  it('cancels its own turn and blocks if a repair modifies an unselected file', async () => {
    const request = backend();
    const capture = vi
      .fn()
      .mockResolvedValueOnce(new Map([['other.cpp', 'user version']]))
      .mockResolvedValue(new Map([['other.cpp', 'agent version']]));
    const service = createWorkflowAgentService({ request: request as Request, capture });
    await expect(
      service.repair('chat')({ repoPath: 'repo', selectedPaths: ['a.cpp'], diagnostics: [], attempt: 1 })
    ).rejects.toMatchObject({ reasonCode: 'repairOutsideSelection' });
    expect(request).toHaveBeenCalledWith('POST', '/api/conversations/chat/cancel', { turn_id: 'workflow-turn' });
  });
  it('allows selected file repairs then waits for the accepted turn to finish', async () => {
    const request = backend('fixed');
    const capture = vi
      .fn()
      .mockResolvedValueOnce(new Map([['a.cpp', 'before']]))
      .mockResolvedValue(new Map([['a.cpp', 'after']]));
    const service = createWorkflowAgentService({ request: request as Request, capture });
    await expect(
      service.repair('chat')({ repoPath: 'repo', selectedPaths: ['a.cpp'], diagnostics: [], attempt: 1 })
    ).resolves.toEqual({ changedPaths: ['a.cpp'] });
  });
  it('rejects a draft turn that edits files, even selected ones', async () => {
    const capture = vi
      .fn()
      .mockResolvedValueOnce(new Map())
      .mockResolvedValue(new Map([['a.cpp', 'changed']]));
    const service = createWorkflowAgentService({ request: backend() as Request, capture });
    await expect(service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).rejects.toMatchObject({
      reasonCode: 'repairOutsideSelection',
    });
  });
  it('blocks a subsequent user turn rather than treating it as workflow completion', async () => {
    const request = backend();
    request
      .mockResolvedValueOnce(runtime())
      .mockResolvedValueOnce({ turn_id: 'workflow-turn', msg_id: 'request-message' })
      .mockResolvedValueOnce(runtime(true, 'other-turn'));
    const service = createWorkflowAgentService({ request: request as Request, capture: async () => new Map() });
    await expect(service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).rejects.toMatchObject({
      reasonCode: 'conversationBusy',
    });
  });
  it('times out and cancels without allowing a commit', async () => {
    const request = backend();
    const service = createWorkflowAgentService({
      request: request as Request,
      capture: async () => new Map(),
      timeoutMs: 0,
    });
    await expect(service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).rejects.toMatchObject({
      reasonCode: 'agentFailed',
    });
    expect(request).toHaveBeenCalledWith('POST', '/api/conversations/chat/cancel', { turn_id: 'workflow-turn' });
  });
  it('rejects missing or empty fields rather than filling in invented values', () => {
    expect(() => parseCommitDraft('{"reason":"fix"}')).toThrow();
    expect(() => parseCommitDraft(JSON.stringify({ ...fields, solution: '' }))).toThrow();
    expect(() => parseCommitDraft(JSON.stringify({ ...fields, tests: 1 }))).toThrow();
    expect(parseCommitDraft('```json\n' + JSON.stringify(fields) + '\n```')).toEqual(fields);
  });
  it('leaves test steps empty for the user when the draft has no real self-test', () => {
    expect(parseCommitDraft(JSON.stringify({ ...fields, tests: '' })).tests).toBe('');
    const { tests: _tests, ...withoutTests } = fields;
    expect(parseCommitDraft(JSON.stringify(withoutTests)).tests).toBe('');
    expect(parseCommitDraft(JSON.stringify({ ...fields, tests: '编译通过，静态扫描无告警。' })).tests).toBe('');
  });
  it('separates multi-point solution and tests into numbered paragraphs while keeping decimals intact', () => {
    expect(
      parseCommitDraft(
        JSON.stringify({
          ...fields,
          solution: '- 修正状态字更新条件\n- 补充越界判断',
          tests: '1. 烧录表计验证状态字正常；2. 掉电上电后复测正常',
        })
      )
    ).toMatchObject({
      solution: '1. 修正状态字更新条件\n2. 补充越界判断',
      tests: '1. 烧录表计验证状态字正常\n2. 掉电上电后复测正常',
    });

    expect(parseCommitDraft(JSON.stringify({ ...fields, solution: '调整 3.3V 掉电检测阈值' })).solution).toBe(
      '调整 3.3V 掉电检测阈值'
    );
  });
  it('extracts draft JSON even when surrounded by tool narration, prose, or raw newlines inside strings', () => {
    const narrated = [
      '我先查看一下这几个文件的具体改动。',
      '```json',
      '{',
      '  "reason": "【BUG[x]】修复费率存储异常",',
      '  "scope": "【费率】",',
      '  "solution": "1. 修正费率结构体对齐',
      '2. 补充掉电校验",',
      '  "impact": "【EEPROM】费率结构体新增校验字",',
      '  "tests": ""',
      '}',
      '```',
      '以上为提交说明草稿。',
    ].join('\n');

    expect(parseCommitDraft(narrated)).toEqual({
      reason: '【BUG[x]】修复费率存储异常',
      scope: '【费率】',
      solution: '1. 修正费率结构体对齐\n2. 补充掉电校验',
      impact: '【EEPROM】费率结构体新增校验字',
      tests: '',
    });
  });
  it('falls back to parsing the 5-section Chinese template if the model replies without JSON', () => {
    const templateReply = [
      '好的，草稿如下：',
      '【修改原因】: 【REQ[42]】支持曲线分段存储',
      '【修改范围】: 【曲线】',
      '【修改方案】:',
      '1. 调整曲线存储块头结构',
      '2. 补充初始化清零逻辑',
      '【影响评估】: 【DATAFLASH】曲线存储块头扩展 4 字节',
      '【测试步骤】: 烧录表计抄读曲线数据正常',
    ].join('\n');

    expect(parseCommitDraft(templateReply)).toEqual({
      reason: '【REQ[42]】支持曲线分段存储',
      scope: '【曲线】',
      solution: '1. 调整曲线存储块头结构\n2. 补充初始化清零逻辑',
      impact: '【DATAFLASH】曲线存储块头扩展 4 字节',
      tests: '烧录表计抄读曲线数据正常',
    });
  });
  it('retries briefly when runtime reports idle before the assistant message is persisted and includes diff context', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(runtime(false, null))
      .mockResolvedValueOnce({ turn_id: 'workflow-turn', msg_id: 'request-message' })
      .mockResolvedValueOnce(runtime(false, null))
      .mockResolvedValueOnce({
        items: [{ id: 'request-message', type: 'text', position: 'right', hidden: true, content: {} }],
        has_more_after: false,
      })
      .mockResolvedValueOnce(runtime(false, 'workflow-turn'))
      .mockResolvedValueOnce({
        items: [
          { id: 'request-message', type: 'text', position: 'right', hidden: true, content: {} },
          { id: 'answer', type: 'text', position: 'left', content: { content: JSON.stringify(fields) } },
        ],
        has_more_after: false,
      });
    const wait = vi.fn(async (): Promise<void> => {});
    const service = createWorkflowAgentService({
      request: request as Request,
      capture: async () => new Map(),
      readDiff: async () => 'Diff:\n+int v = 1;',
      wait,
    });
    await expect(service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).resolves.toEqual(fields);
    expect(wait).toHaveBeenCalledWith(1000);
    const prompt = (request.mock.calls[1]?.[2] as { content?: string } | undefined)?.content ?? '';
    expect(prompt).toContain('Selected changes summary:\nDiff:\n+int v = 1;');
  });
  it('drops build and scan results across single-line and multi-point tests while keeping real self-tests', () => {
    expect(dropCheckOnlyNotes('编译通过，烧录到表计后费率切换正常')).toBe('烧录到表计后费率切换正常');
    expect(dropCheckOnlyNotes('台体验证冻结数据正确；编译成功')).toBe('台体验证冻结数据正确');
    expect(dropCheckOnlyNotes('Build passed, lint clean')).toBe('');
    expect(dropCheckOnlyNotes('构建并运行单元测试通过')).toBe('构建并运行单元测试通过');
    expect(dropCheckOnlyNotes('事件告警上报正常')).toBe('事件告警上报正常');
    expect(dropCheckOnlyNotes('1. 编译通过，静态扫描无告警\n2. 烧录表计测试费率切换正常\n3. 掉电抄读EE正常')).toBe(
      '1. 烧录表计测试费率切换正常\n2. 掉电抄读EE正常'
    );
  });
  it('strips outer template labels when the model echoes the full template', () => {
    expect(
      parseCommitDraft(
        JSON.stringify({
          reason: '【修改原因】: 【BUG[x]】修复空指针',
          scope: '【修改范围】: 【驱动】',
          solution: '【修改方案】: 补充空指针判断',
          impact: '【影响评估】: 【无影响】',
          tests: '【测试步骤】: 运行单元测试',
        })
      )
    ).toEqual({
      reason: '【BUG[x]】修复空指针',
      scope: '【驱动】',
      solution: '补充空指针判断',
      impact: '【无影响】',
      tests: '运行单元测试',
    });
  });
  it('waits for its own active turn and then reads the final response', async () => {
    const request = backend();
    request
      .mockResolvedValueOnce(runtime())
      .mockResolvedValueOnce({ turn_id: 'workflow-turn', msg_id: 'request-message' })
      .mockResolvedValueOnce(runtime(true, 'workflow-turn'));
    const wait = vi.fn(async (): Promise<void> => {});
    const service = createWorkflowAgentService({ request: request as Request, capture: async () => new Map(), wait });
    expect(await service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).toEqual(fields);
    expect(wait).toHaveBeenCalledWith(1000);
  });
  it('reads paginated response messages without including earlier conversation content', async () => {
    const request = backend();
    request
      .mockResolvedValueOnce(runtime())
      .mockResolvedValueOnce({ turn_id: 'workflow-turn', msg_id: 'request-message' })
      .mockResolvedValueOnce(runtime(false, 'workflow-turn'))
      .mockResolvedValueOnce({
        items: [{ id: 'request-message', type: 'text', position: 'right', content: {} }],
        newest_cursor: 'next-cursor',
        has_more_after: true,
      })
      .mockResolvedValueOnce({
        items: [{ id: 'answer', type: 'text', position: 'left', content: { content: JSON.stringify(fields) } }],
        has_more_after: false,
      });
    const service = createWorkflowAgentService({ request: request as Request, capture: async () => new Map() });
    expect(await service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).toEqual(fields);
    expect(request).toHaveBeenCalledWith('GET', expect.stringContaining('after=next-cursor'), undefined);
  });
  it('blocks backend errors instead of allowing an empty repair result', async () => {
    const request = vi.fn(async (): Promise<never> => {
      throw new Error('offline');
    });
    const service = createWorkflowAgentService({ request });
    await expect(service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).rejects.toMatchObject({
      reasonCode: 'agentFailed',
    });
  });
  it('blocks a message stream with a server-reported error', async () => {
    const request = backend();
    request
      .mockResolvedValueOnce(runtime())
      .mockResolvedValueOnce({ turn_id: 'workflow-turn', msg_id: 'request-message' })
      .mockResolvedValueOnce(runtime(false, 'workflow-turn'))
      .mockResolvedValueOnce({
        items: [
          { id: 'request-message', type: 'text', position: 'right', content: {} },
          { id: 'error', type: 'tips', position: 'center', status: 'error', content: { content: 'provider failed' } },
        ],
        has_more_after: false,
      });
    const service = createWorkflowAgentService({ request: request as Request, capture: async () => new Map() });
    await expect(service.generateMessage('chat', 'repo', ['a.cpp'], fields, '')).rejects.toMatchObject({
      reasonCode: 'agentFailed',
      message: 'provider failed',
    });
  });
});
