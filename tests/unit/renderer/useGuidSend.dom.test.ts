/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_BROWSER_MCP_NAME, WEBSITE_LOGIN_SKILL_NAME } from '@/common/config/constants';
import type { IMcpServer } from '@/common/config/storage';
import { presetSkills, useGuidSend, type GuidSendDeps } from '@/renderer/pages/guid/hooks/useGuidSend';

const createConversationInvokeMock = vi.fn();
const swrMutateMock = vi.fn();
const cbmSessionMock = vi.fn();
const cbmSkillsMock = vi.fn();
const cbmImportMock = vi.fn();
const sessionFilesPrepareMock = vi.fn();

vi.mock('@/common', () => ({
  ipcBridge: {
    codebaseMemory: { session: { invoke: (...args: unknown[]) => cbmSessionMock(...args) } },
    sessionFiles: { prepare: { invoke: (...args: unknown[]) => sessionFilesPrepareMock(...args) } },
    fs: {
      listAvailableSkills: { invoke: () => cbmSkillsMock() },
      importSkill: { invoke: (...args: unknown[]) => cbmImportMock(...args) },
    },
    conversation: {
      create: {
        invoke: (...args: unknown[]) => createConversationInvokeMock(...args),
      },
    },
  },
}));

vi.mock('@/renderer/utils/emitter', () => ({
  emitter: {
    emit: vi.fn(),
  },
}));

vi.mock('swr', () => ({
  mutate: (...args: unknown[]) => swrMutateMock(...args),
}));

vi.mock('@/renderer/utils/workspace/workspaceHistory', () => ({
  updateWorkspaceTime: vi.fn(),
}));

vi.mock('@arco-design/web-react', () => ({
  Message: {
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

const createDeps = (): GuidSendDeps => ({
  input: 'hello',
  setInput: vi.fn(),
  files: [],
  setFiles: vi.fn(),
  dir: '',
  setDir: vi.fn(),
  setLoading: vi.fn(),
  loading: false,
  selectedAssistantId: 'assistant-1',
  selectedAssistantBackend: 'claude',
  selectedMode: 'bypassPermissions',
  selectedAcpModel: 'claude-opus',
  current_model: undefined,
  guidDisabledBuiltinSkills: undefined,
  guidEnabledSkills: undefined,
  assistantDefaultSkillIds: undefined,
  assistantDefaultDisabledBuiltinSkillIds: undefined,
  availableMcpServers: [{ id: 'mcp-user', name: 'User MCP', enabled: true, builtin: false } as IMcpServer],
  selectedMcpServerIds: ['mcp-user'],
  assistantDefaultMcpIds: undefined,
  isGoogleAuth: false,
  setMentionOpen: vi.fn(),
  setMentionQuery: vi.fn(),
  setMentionSelectorOpen: vi.fn(),
  setMentionActiveIndex: vi.fn(),
  navigate: vi.fn(() => Promise.resolve()) as never,
  t: vi.fn((key: string, options?: { defaultValue?: string }) => options?.defaultValue || key) as never,
  localeKey: 'zh-CN',
});

describe('useGuidSend', () => {
  beforeEach(() => {
    createConversationInvokeMock.mockReset();
    createConversationInvokeMock.mockResolvedValue({ id: 'conv-1' });
    swrMutateMock.mockReset();
    swrMutateMock.mockResolvedValue(undefined);
    cbmSessionMock.mockReset();
    cbmSkillsMock.mockReset();
    cbmImportMock.mockReset();
    sessionFilesPrepareMock.mockReset();
  });

  it.each(['low', 'high', 'auto', 'none'])('sends %s on the first provider-backed conversation', async (strength) => {
    const deps: GuidSendDeps = {
      ...createDeps(),
      selectedAssistantBackend: 'aionrs',
      selectedThoughtLevelValue: strength,
      current_model: {
        id: 'provider-1',
        platform: 'openai',
        name: 'Test',
        base_url: 'http://localhost/v1',
        api_key: 'local-test',
        models: ['model'],
        use_model: 'model',
      },
    };
    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });
    expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
    expect(createConversationInvokeMock.mock.calls[0][0].assistant.conversation_overrides.thought_level).toBe(strength);
  });

  /** Send from the new-chat page with codebase memory enabled for the project; returns the create extra. */
  const sendWithCodebaseMemory = async (patch: Partial<GuidSendDeps> = {}) => {
    const previous = Object.getOwnPropertyDescriptor(window, 'electronAPI');
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} });
    try {
      const deps = { ...createDeps(), ...patch };
      deps.dir = 'D:/project';
      deps.selectedMcpServerIds = undefined;
      deps.availableMcpServers = [
        ...createDeps().availableMcpServers,
        {
          id: 'cbm',
          name: 'woody-codebase-memory',
          enabled: true,
          builtin: true,
          transport: { type: 'stdio', command: 'node', args: ['generic.cjs'] },
        } as IMcpServer,
      ];
      cbmSessionMock.mockResolvedValue({
        enabled: true,
        transport: { type: 'stdio', command: 'node', args: ['bound.cjs'] },
        skillPath: 'D:/skill/SKILL.md',
      });
      cbmSkillsMock.mockResolvedValue([]);
      cbmImportMock.mockResolvedValue({ skill_name: 'woody-codebase-memory' });
      const { result } = renderHook(() => useGuidSend(deps));
      await act(async () => result.current.handleSend());
      return createConversationInvokeMock.mock.calls[0][0].extra;
    } finally {
      if (previous) Object.defineProperty(window, 'electronAPI', previous);
      else Reflect.deleteProperty(window, 'electronAPI');
    }
  };

  it('attaches project-bound architecture tools and skill for a new desktop conversation', async () => {
    const extra = await sendWithCodebaseMemory();
    expect(extra.selected_session_mcp_servers).toContainEqual({
      id: 'cbm',
      name: 'woody-codebase-memory',
      transport: { type: 'stdio', command: 'node', args: ['bound.cjs'] },
    });
    expect(extra.preset_enabled_skills).toEqual(['woody-codebase-memory']);
    expect(cbmImportMock).toHaveBeenCalledWith({ skill_path: 'D:/skill/SKILL.md' });
  });

  it('still attaches the skill once the page has filled in the assistant default skills', async () => {
    // The page always sets guidEnabledSkills from the assistant defaults, which never name this skill.
    const extra = await sendWithCodebaseMemory({ guidEnabledSkills: ['officecli'], guidDisabledBuiltinSkills: [] });
    expect(extra.preset_enabled_skills).toEqual(['woody-codebase-memory']);
  });

  it('leaves the skill out when the user switched it off, but keeps the tools', async () => {
    const extra = await sendWithCodebaseMemory({
      guidEnabledSkills: ['officecli'],
      guidDisabledBuiltinSkills: ['woody-codebase-memory'],
    });
    expect(extra.preset_enabled_skills).toBeUndefined();
    expect(cbmImportMock).not.toHaveBeenCalled();
    expect(extra.selected_session_mcp_servers).toContainEqual(expect.objectContaining({ id: 'cbm' }));
  });

  it('passes selected mode into assistant conversation overrides when creating a preset ACP conversation', async () => {
    const deps = createDeps();
    (deps as any).selectedThoughtLevelValue = 'high';

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.type).toBeUndefined();
    expect('model' in payload).toBe(false);
    expect(payload.assistant?.conversation_overrides?.permission).toBe('bypassPermissions');
    expect(payload.assistant?.conversation_overrides?.model).toBe('claude-opus');
    expect(payload.assistant?.conversation_overrides?.thought_level).toBe('high');
    expect(payload.extra.backend).toBeUndefined();
    expect(payload.extra.agent_name).toBeUndefined();
    expect(payload.extra.agent_id).toBeUndefined();
    expect(payload.extra.custom_agent_id).toBeUndefined();
    expect(payload.extra.preset_rules).toBeUndefined();
    expect(payload.extra.preset_context).toBeUndefined();
    expect(payload.extra.session_mode).toBeUndefined();
    expect(payload.extra.current_model_id).toBeUndefined();
    expect(payload.extra.preset_assistant_id).toBeUndefined();
    expect(swrMutateMock).toHaveBeenCalledWith('guid.assistant.detail.assistant-1.zh-CN');
    expect(swrMutateMock).toHaveBeenCalledWith('assistants.list');
  });

  it('falls back to assistant default skill and MCP ids for preset conversations before local Guid overrides exist', async () => {
    const deps = createDeps();
    deps.guidEnabledSkills = undefined;
    deps.guidDisabledBuiltinSkills = undefined;
    deps.assistantDefaultSkillIds = ['assistant-skill'];
    deps.assistantDefaultDisabledBuiltinSkillIds = ['builtin-skill'];
    deps.selectedMcpServerIds = undefined;
    deps.assistantDefaultMcpIds = ['mcp-user'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.conversation_overrides?.skill_ids).toEqual(['assistant-skill']);
    expect(payload.assistant?.conversation_overrides?.disabled_builtin_skill_ids).toEqual(['builtin-skill']);
    expect(payload.assistant?.conversation_overrides?.mcp_ids).toEqual(['mcp-user']);
    expect(payload.extra.selected_mcp_server_ids).toEqual(['mcp-user']);
  });

  it('preserves builtin MCP ids in assistant overrides while only sending user MCP ids to runtime selection', async () => {
    const deps = createDeps();
    deps.availableMcpServers = [
      { id: 'mcp-user', name: 'User MCP', enabled: true, builtin: false } as IMcpServer,
      { id: 'builtin-mcp', name: 'Builtin MCP', enabled: true, builtin: true } as IMcpServer,
    ];
    deps.selectedMcpServerIds = ['mcp-user', 'builtin-mcp'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.conversation_overrides?.mcp_ids).toEqual(['mcp-user', 'builtin-mcp']);
    expect(payload.extra.selected_mcp_server_ids).toEqual(['mcp-user']);
    expect(payload.extra.selected_session_mcp_servers).toEqual([expect.objectContaining({ id: 'builtin-mcp' })]);
  });

  it('respects a built-in browser MCP the user unticked', async () => {
    const deps = createDeps();
    deps.availableMcpServers = [
      { id: 'mcp-user', name: 'User MCP', enabled: true, builtin: false } as IMcpServer,
      { id: 'browser-mcp', name: BUILTIN_BROWSER_MCP_NAME, enabled: true, builtin: true } as IMcpServer,
    ];
    deps.selectedMcpServerIds = ['mcp-user'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    const sent = (payload.extra.selected_session_mcp_servers ?? []) as Array<{ id: string }>;
    expect(sent.map((server) => server.id)).not.toContain('browser-mcp');
    // Without the browser the login skill has nothing to drive.
    expect(payload.extra.preset_enabled_skills).toBeUndefined();
  });

  it('automatically sends the enabled built-in browser MCP when nothing was picked', async () => {
    const deps = createDeps();
    deps.availableMcpServers = [
      { id: 'mcp-user', name: 'User MCP', enabled: true, builtin: false } as IMcpServer,
      { id: 'browser-mcp', name: BUILTIN_BROWSER_MCP_NAME, enabled: true, builtin: true } as IMcpServer,
    ];
    deps.selectedMcpServerIds = undefined;

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.extra.selected_session_mcp_servers).toEqual([
      expect.objectContaining({ id: 'browser-mcp', name: BUILTIN_BROWSER_MCP_NAME }),
    ]);
    // The browser comes with the skill that finds the saved website accounts.
    expect(payload.extra.preset_enabled_skills).toEqual([WEBSITE_LOGIN_SKILL_NAME]);
  });

  it('leaves the login skill out when the user switched it off', () => {
    const browser = [{ name: BUILTIN_BROWSER_MCP_NAME }];
    expect(presetSkills(['woody-codebase-memory'], browser, undefined)).toEqual([
      'woody-codebase-memory',
      WEBSITE_LOGIN_SKILL_NAME,
    ]);
    expect(presetSkills([], browser, [WEBSITE_LOGIN_SKILL_NAME])).toBeUndefined();
    expect(presetSkills([WEBSITE_LOGIN_SKILL_NAME], browser, undefined)).toEqual([WEBSITE_LOGIN_SKILL_NAME]);
    expect(presetSkills([], [{ name: 'other' }], undefined)).toBeUndefined();
  });

  it('does not write legacy preset_assistant_id for preset assistant sends', async () => {
    const deps = createDeps();

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.id).toBe('assistant-1');
    expect(payload.extra.preset_assistant_id).toBeUndefined();
  });

  it('forwards local skill overrides through assistant conversation overrides for ACP assistants', async () => {
    const deps = createDeps();
    deps.guidEnabledSkills = ['pdf-reader'];
    deps.guidDisabledBuiltinSkills = ['todo-tracker'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.id).toBe('assistant-1');
    expect(payload.assistant?.conversation_overrides?.skill_ids).toEqual(['pdf-reader']);
    expect(payload.assistant?.conversation_overrides?.disabled_builtin_skill_ids).toEqual(['todo-tracker']);
  });

  it('forwards local skill overrides for generated Aion CLI assistants through assistant conversation overrides', async () => {
    const deps = createDeps();
    deps.selectedAssistantId = 'bare:aionrs';
    deps.selectedAssistantBackend = 'aionrs';
    deps.current_model = { provider_id: 'openai', model: 'gemini-2.5-pro', use_model: 'gemini-2.5-pro' } as never;
    deps.guidEnabledSkills = ['pdf-reader'];
    deps.guidDisabledBuiltinSkills = ['todo-tracker'];

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.type).toBeUndefined();
    expect(payload.model).toBe(deps.current_model);
    expect(payload.assistant?.id).toBe('bare:aionrs');
    expect(payload.assistant?.conversation_overrides?.skill_ids).toEqual(['pdf-reader']);
    expect(payload.assistant?.conversation_overrides?.disabled_builtin_skill_ids).toEqual(['todo-tracker']);
    expect(payload.extra.session_mode).toBeUndefined();
  });

  it('does not write legacy preset_assistant_id for generated Aion CLI assistant conversations', async () => {
    const deps = createDeps();
    deps.selectedAssistantId = 'bare:aionrs';
    deps.selectedAssistantBackend = 'aionrs';
    deps.current_model = { provider_id: 'openai', model: 'gemini-2.5-pro', use_model: 'gemini-2.5-pro' } as never;

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.id).toBe('bare:aionrs');
    expect(payload.extra.preset_assistant_id).toBeUndefined();
  });

  it('does not write legacy preset_assistant_id for generated ACP assistant conversations', async () => {
    const deps = createDeps();
    deps.selectedAssistantId = 'bare:claude';
    deps.selectedAssistantBackend = 'claude';
    deps.current_model = { provider_id: 'anthropic', model: 'claude-sonnet', use_model: 'claude-sonnet' } as never;

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant?.id).toBe('bare:claude');
    expect(payload.type).toBeUndefined();
    expect('model' in payload).toBe(false);
    expect(payload.extra.preset_assistant_id).toBeUndefined();
    expect(payload.extra.backend).toBeUndefined();
  });

  it('does not hand a CLI agent the aionrs provider model on its first turn', async () => {
    // Reproduces the first-use failure: before the agent's catalog has been
    // probed there is no ACP model to offer, and the provider selection used to
    // fill the gap. A brand new Antigravity conversation therefore started on
    // `gemini-3.1-pro-preview` — a model agy has never heard of — and the turn
    // died with USER_LLM_PROVIDER_MODEL_NOT_FOUND. Once the catalog landed the
    // earlier option won again, which is why it only ever showed up on a fresh
    // machine.
    const deps = createDeps();
    deps.selectedAssistantBackend = 'antigravity';
    deps.selectedAcpModel = null;
    deps.current_model = { id: 'p1', name: 'Gemini', use_model: 'gemini-3.1-pro-preview' } as never;

    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    // No model at all: the agent then starts on its own default, which is what
    // "the user has not picked one" actually means.
    expect(payload.assistant.conversation_overrides.model).toBeUndefined();
  });

  it('still gives aionrs its provider model', async () => {
    // The fallback exists for aionrs, whose model IS the provider selection.
    const deps = createDeps();
    deps.selectedAssistantBackend = 'aionrs';
    deps.selectedAcpModel = null;
    deps.current_model = { id: 'p1', name: 'Gemini', use_model: 'gemini-3.1-pro-preview' } as never;

    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant.conversation_overrides.model).toBe('gemini-3.1-pro-preview');
  });

  it('sends no model override for a CLI agent when the user has not picked one', async () => {
    // The agent's own catalog is NOT a stand-in for the user's intent. It used to be
    // substituted here, so an unpicked conversation inherited whatever the agent's LAST
    // session had written back — for claude usually its `default` row, which pins the
    // account default and overrides the user's own ANTHROPIC_MODEL. Omitting the override
    // is what lets the agent resolve the model from the user's config, exactly as its CLI
    // does; the aionrs provider model stays gated to aionrs.
    const deps = createDeps();
    deps.selectedAssistantBackend = 'antigravity';
    deps.selectedAcpModel = null;
    deps.current_model = { id: 'p1', name: 'Gemini', use_model: 'gemini-3.1-pro-preview' } as never;

    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    expect(payload.assistant.conversation_overrides.model).toBeUndefined();
  });

  it('sends the model the user actually picked for a CLI agent', async () => {
    const deps = createDeps();
    deps.selectedAssistantBackend = 'claude';
    deps.selectedAcpModel = 'default';
    deps.current_model = { id: 'p1', name: 'Gemini', use_model: 'gemini-3.1-pro-preview' } as never;

    const { result } = renderHook(() => useGuidSend(deps));
    await act(async () => {
      await result.current.handleSend();
    });

    const payload = createConversationInvokeMock.mock.calls[0][0];
    // `default` is a real row of claude's catalog, not a synonym for "unpicked": it must
    // travel so the agent runs the account default the row advertises.
    expect(payload.assistant.conversation_overrides.model).toBe('default');
  });

  it('does not create a conversation without assistant identity', async () => {
    const deps = createDeps();
    deps.selectedAssistantId = null;
    deps.selectedAssistantBackend = 'claude';

    const { result } = renderHook(() => useGuidSend(deps));

    expect(result.current.isButtonDisabled).toBe(true);

    await act(async () => {
      await result.current.handleSend();
    });

    expect(createConversationInvokeMock).not.toHaveBeenCalled();
  });

  it('allows an empty-input start: creates the conversation but stashes no initial ACP message', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const deps = createDeps();
    deps.input = '   '; // whitespace only counts as empty

    const { result } = renderHook(() => useGuidSend(deps));

    // Empty input is no longer gated once an assistant is selected.
    expect(result.current.isButtonDisabled).toBe(false);

    await act(async () => {
      await result.current.handleSend();
    });

    expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
    expect(deps.navigate).toHaveBeenCalledWith('/conversation/conv-1');
    // No initial message is queued, so the window opens idle on the empty state.
    expect(setItemSpy).not.toHaveBeenCalledWith('acp_initial_message_conv-1', expect.anything());
    setItemSpy.mockRestore();
  });

  it('allows an empty-input start for aionrs without stashing an initial message', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const deps = createDeps();
    deps.input = '';
    deps.selectedAssistantBackend = 'aionrs';
    deps.current_model = { provider_id: 'openai', model: 'gemini-2.5-pro', use_model: 'gemini-2.5-pro' } as never;

    const { result } = renderHook(() => useGuidSend(deps));

    await act(async () => {
      await result.current.handleSend();
    });

    expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
    expect(deps.navigate).toHaveBeenCalledWith('/conversation/conv-1');
    expect(setItemSpy).not.toHaveBeenCalledWith('aionrs_initial_message_conv-1', expect.anything());
    setItemSpy.mockRestore();
  });

  describe('chat folders', () => {
    const folders = {
      dir: 'D:\\project\\.woody\\chat-files\\2026-11-06_hello',
      work_dir: 'D:\\project\\.woody\\chat-files\\2026-11-06_hello\\work',
      output_dir: 'D:\\project\\.woody\\chat-files\\2026-11-06_hello\\output',
    };
    let previous: PropertyDescriptor | undefined;

    beforeEach(() => {
      previous = Object.getOwnPropertyDescriptor(window, 'electronAPI');
      Object.defineProperty(window, 'electronAPI', { configurable: true, value: {} });
    });

    afterEach(() => {
      vi.useRealTimers();
      if (previous) Object.defineProperty(window, 'electronAPI', previous);
      else Reflect.deleteProperty(window, 'electronAPI');
    });

    it('gives a chat in the chosen folder its own file folders, named from the first message', async () => {
      sessionFilesPrepareMock.mockResolvedValue(folders);
      const deps = createDeps();
      deps.dir = 'D:\\project';
      deps.input = '修复串口接收超时。然后看日志';

      const { result } = renderHook(() => useGuidSend(deps));
      await act(async () => result.current.handleSend());

      expect(sessionFilesPrepareMock).toHaveBeenCalledWith({
        workspace: 'D:\\project',
        title: '修复串口接收超时。然后看日志',
        names: {
          root: 'conversation.sessionFiles.rootFolder',
          work: 'conversation.sessionFiles.workFolder',
          output: 'conversation.sessionFiles.outputFolder',
          untitled: 'conversation.sessionFiles.untitled',
        },
      });
      expect(createConversationInvokeMock.mock.calls[0][0].extra.session_files).toEqual(folders);
    });

    it('does the same for aionrs', async () => {
      sessionFilesPrepareMock.mockResolvedValue(folders);
      const deps = createDeps();
      deps.dir = 'D:\\project';
      deps.selectedAssistantBackend = 'aionrs';
      deps.current_model = { provider_id: 'openai', model: 'm', use_model: 'm' } as never;

      const { result } = renderHook(() => useGuidSend(deps));
      await act(async () => result.current.handleSend());

      expect(createConversationInvokeMock.mock.calls[0][0].extra.session_files).toEqual(folders);
    });

    it('asks for nothing when the chat runs in its own temporary folder', async () => {
      const deps = createDeps();

      const { result } = renderHook(() => useGuidSend(deps));
      await act(async () => result.current.handleSend());

      expect(sessionFilesPrepareMock).not.toHaveBeenCalled();
      expect(createConversationInvokeMock.mock.calls[0][0].extra.session_files).toBeUndefined();
    });

    it('starts the chat without folders when the main process fails', async () => {
      sessionFilesPrepareMock.mockRejectedValue(new Error('disk is read-only'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const deps = createDeps();
      deps.dir = 'D:\\project';

      const { result } = renderHook(() => useGuidSend(deps));
      await act(async () => result.current.handleSend());

      expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
      expect(createConversationInvokeMock.mock.calls[0][0].extra.session_files).toBeUndefined();
      warn.mockRestore();
    });

    it('stops waiting for the folders after three seconds', async () => {
      vi.useFakeTimers();
      sessionFilesPrepareMock.mockReturnValue(new Promise(() => undefined));
      const deps = createDeps();
      deps.dir = 'D:\\project';

      const { result } = renderHook(() => useGuidSend(deps));
      let sending: Promise<void> | undefined;
      act(() => {
        sending = result.current.handleSend();
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2999);
      });
      expect(createConversationInvokeMock).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
        await sending;
      });

      expect(createConversationInvokeMock).toHaveBeenCalledTimes(1);
      expect(createConversationInvokeMock.mock.calls[0][0].extra.session_files).toBeUndefined();
    });
  });
});
