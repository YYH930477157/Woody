/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IProvider } from '@/common/config/storage';

const mocks = vi.hoisted(() => ({
  arcoMessageError: vi.fn(),
  arcoMessageSuccess: vi.fn(),
  checkProviderHealth: vi.fn(),
  close: vi.fn(),
  contextLimits: undefined as Record<string, number> | undefined,
  createProvider: vi.fn(),
  deleteProvider: vi.fn(),
  editModeOpen: vi.fn(),
  availableModels: [
    { label: 'GPT 5.6 Sol', value: 'gpt-5.6-sol' },
    { label: 'Claude Sonnet 4', value: 'claude-sonnet-4' },
  ],
  listProviders: vi.fn(),
  messageError: vi.fn(),
  messageInfo: vi.fn(),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
  modelListAsArray: false,
  modelListUnavailable: false,
  mutate: vi.fn(),
  onSubmit: vi.fn(),
  providerMutate: vi.fn(),
  providerError: undefined as Error | undefined,
  providersLoading: false,
  providers: [] as IProvider[],
  protocolReset: vi.fn(),
  singleModelValue: false,
  updateProvider: vi.fn(),
}));

function MockSelectOption({ children, value }: { children?: React.ReactNode; value: string }) {
  return <option value={value}>{typeof children === 'string' ? children : value}</option>;
}

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }),
}));

vi.mock('@/renderer/components/base/AionModal', () => ({
  default: ({
    visible,
    children,
    onOk,
    okText,
  }: {
    visible: boolean;
    children: React.ReactNode;
    onOk?: () => void;
    okText?: React.ReactNode;
  }) =>
    visible ? (
      <div role='dialog'>
        {children}
        <button type='button' onClick={onOk}>
          {okText}
        </button>
      </div>
    ) : null,
}));

vi.mock('@renderer/components/icons', () => ({
  DeleteFour: () => <span>delete</span>,
  Heartbeat: () => <span>health</span>,
  Info: () => <span>info</span>,
  LinkCloud: () => <span aria-hidden='true'>link</span>,
  Loading: () => <span aria-hidden='true'>loading</span>,
  Minus: () => <span>remove-provider</span>,
  Plus: () => <span>add-model</span>,
  PreviewClose: () => <span aria-label='vision-disabled'>vision-disabled</span>,
  PreviewOpen: () => <span aria-hidden='true'>vision</span>,
  Refresh: () => <span aria-hidden='true'>refresh</span>,
  Search: () => <span aria-hidden='true'>search</span>,
  SettingTwo: () => <span>configure</span>,
  Write: () => <span>edit-provider</span>,
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    acpConversation: {
      checkProviderHealth: {
        invoke: mocks.checkProviderHealth,
      },
    },
    mode: {
      createProvider: {
        invoke: mocks.createProvider,
      },
      deleteProvider: {
        invoke: mocks.deleteProvider,
      },
      fetchModelList: {
        invoke: vi.fn(),
      },
      listProviders: {
        invoke: mocks.listProviders,
      },
      updateProvider: {
        invoke: mocks.updateProvider,
      },
    },
  },
}));

vi.mock('@/common/utils', () => ({
  uuid: () => 'provider-id',
}));

vi.mock('@renderer/hooks/agent/useModeModeList', () => ({
  default: () => ({
    data: mocks.modelListUnavailable
      ? undefined
      : mocks.modelListAsArray
        ? mocks.availableModels
        : { models: mocks.availableModels, ...(mocks.contextLimits ? { context_limits: mocks.contextLimits } : {}) },
    error: null,
    isLoading: false,
    mutate: mocks.mutate,
  }),
}));

vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({
  useProvidersQuery: () => ({
    data: mocks.providers,
    mutate: mocks.providerMutate,
    error: mocks.providerError,
    isLoading: mocks.providersLoading,
  }),
}));

vi.mock('@/renderer/components/settings/SettingsModal/settingsViewContext', () => ({
  useSettingsViewMode: () => 'modal',
}));

vi.mock('@/renderer/hooks/system/useDeepLink', () => ({
  consumePendingDeepLink: () => null,
}));

vi.mock('@/renderer/components/base/TalkToButlerButton', () => ({
  default: ({ label }: { label: React.ReactNode }) => <span>{label}</span>,
}));

vi.mock('@/renderer/pages/settings/components/EditModeModal', () => {
  const EditModeModal = () => null;
  EditModeModal.useModal = () => [{ close: mocks.close, open: mocks.editModeOpen }, null];
  return { default: EditModeModal };
});

vi.mock('@renderer/hooks/system/useProtocolDetection', () => ({
  default: () => ({
    isDetecting: false,
    reset: mocks.protocolReset,
    result: null,
  }),
}));

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();

  type Option = {
    disabled?: boolean;
    label?: React.ReactNode;
    value: string;
  };
  type SelectProps = {
    children?: React.ReactNode;
    mode?: 'multiple';
    onChange?: (value: string | string[]) => void;
    options?: Array<Option | string>;
    triggerProps?: { getPopupContainer?: (node: HTMLElement) => HTMLElement };
    value?: string | string[];
  };

  const MockSelect = ({ children, mode, onChange, options = [], triggerProps, value }: SelectProps) => {
    triggerProps?.getPopupContainer?.(document.createElement('span'));
    const optionValues = new Set([
      ...options.map((option) => (typeof option === 'string' ? option : option.value)),
      ...React.Children.toArray(children)
        .filter(React.isValidElement)
        .map((child) => (child as React.ReactElement<{ value?: string }>).props.value)
        .filter((item): item is string => Boolean(item)),
    ]);
    const testId =
      mode === 'multiple'
        ? 'model-select'
        : optionValues.has('supported')
          ? 'vision-select'
          : optionValues.has('chat_completions')
            ? 'api-mode-select'
            : optionValues.has('anthropic') && optionValues.has('gemini')
              ? 'protocol-select'
              : optionValues.has('high')
                ? 'reasoning-select'
                : undefined;

    return (
      <select
        data-testid={testId}
        multiple={mode === 'multiple'}
        value={mode === 'multiple' ? (Array.isArray(value) ? value : []) : typeof value === 'string' ? value : ''}
        onChange={(event) => {
          if (mode === 'multiple') {
            const selected = Array.from(event.currentTarget.selectedOptions, (option) => option.value);
            onChange?.(mocks.singleModelValue ? (selected[0] ?? '') : selected);
            return;
          }
          onChange?.(event.currentTarget.value);
        }}
      >
        {options.map((option) => {
          const normalized = typeof option === 'string' ? { label: option, value: option } : option;
          return (
            <option key={normalized.value} value={normalized.value} disabled={normalized.disabled}>
              {typeof normalized.label === 'string' ? normalized.label : normalized.value}
            </option>
          );
        })}
        {children}
      </select>
    );
  };

  return {
    ...actual,
    Button: ({
      children,
      icon,
      onClick,
    }: {
      children?: React.ReactNode;
      icon?: React.ReactNode;
      onClick?: () => void;
    }) => (
      <button type='button' onClick={onClick}>
        {icon}
        {children}
      </button>
    ),
    Collapse: Object.assign(({ children }: { children?: React.ReactNode }) => <div>{children}</div>, {
      Item: ({ children, header }: { children?: React.ReactNode; header?: React.ReactNode }) => (
        <section>
          {header}
          {children}
        </section>
      ),
    }),
    Divider: () => <hr />,
    Message: {
      error: mocks.arcoMessageError,
      success: mocks.arcoMessageSuccess,
      useMessage: () => [
        {
          error: mocks.messageError,
          info: mocks.messageInfo,
          success: mocks.messageSuccess,
          warning: mocks.messageWarning,
        },
        null,
      ],
    },
    Popconfirm: ({ children, onOk }: { children: React.ReactNode; onOk?: () => void }) =>
      React.isValidElement(children)
        ? React.cloneElement(children as React.ReactElement<{ onClick?: () => void }>, { onClick: onOk })
        : children,
    Select: Object.assign(MockSelect, { Option: MockSelectOption }),
    Switch: ({ checked, onChange }: { checked?: boolean; onChange?: (checked: boolean) => void }) => (
      <button type='button' role='switch' aria-checked={checked} onClick={() => onChange?.(!checked)}>
        switch
      </button>
    ),
    Tag: ({ children, onClick }: { children?: React.ReactNode; onClick?: () => void }) => (
      <span onClick={onClick}>{children}</span>
    ),
    Tooltip: ({ children, content }: { children?: React.ReactNode; content?: React.ReactNode }) => (
      <span title={typeof content === 'string' ? content : undefined}>{children}</span>
    ),
  };
});

import {
  mergeReportedReasoningCapabilities,
  pickContextLimits,
  supportsOpenAiApiMode,
  supportsModelReasoningEffort,
  updateModelSettings,
} from '@/common/utils/modelCapabilities';
import AddModelModal from '@/renderer/pages/settings/components/AddModelModal';
import AddPlatformModal from '@/renderer/pages/settings/components/AddPlatformModal';
import ModelModalContent from '@/renderer/components/settings/SettingsModal/contents/ModelModalContent';

const provider = (overrides: Partial<IProvider> = {}): IProvider => ({
  api_key: 'test-key',
  base_url: 'https://api.example.com/v1',
  id: 'provider-1',
  models: ['gpt-4o'],
  name: 'OpenAI compatible',
  platform: 'openai',
  ...overrides,
});

describe('supportsOpenAiApiMode', () => {
  it('allows OpenAI-compatible providers', () => {
    expect(supportsOpenAiApiMode('openai')).toBe(true);
    expect(supportsOpenAiApiMode('custom')).toBe(true);
  });

  it('hides the selector for non-OpenAI wire protocols', () => {
    expect(supportsOpenAiApiMode('anthropic')).toBe(false);
    expect(supportsOpenAiApiMode('new-api', 'anthropic')).toBe(false);
  });

  it('uses the selected protocol for new-api providers', () => {
    expect(supportsOpenAiApiMode('new-api', 'openai')).toBe(true);
  });
});

describe('supportsModelReasoningEffort', () => {
  it.each([
    ['openai', 'openai', true],
    ['custom', 'openai', true],
    ['custom', 'anthropic', false],
    ['new-api', 'gemini', true],
    ['new-api', 'anthropic', false],
    ['anthropic', 'openai', false],
    ['bedrock', 'openai', false],
    ['gemini-vertex-ai', 'gemini', false],
  ])('matches the runtime mapping for %s / %s', (platform, protocol, expected) => {
    expect(supportsModelReasoningEffort(platform, protocol)).toBe(expected);
  });
});

describe('updateModelSettings', () => {
  it('refreshes discovered metadata without changing preferences or unrelated offline caches', () => {
    const current = {
      model: { reasoning_effort: 'high' as const, context_limit: 8192, reasoning_capability: { supported: true } },
      offline: { reasoning_capability: { supported: false } },
    };
    expect(mergeReportedReasoningCapabilities(current, ['model'], { model: { supported: false } })).toEqual({
      ...current,
      model: { ...current.model, reasoning_capability: { supported: false } },
    });
    expect(mergeReportedReasoningCapabilities(current, ['model'], {})).toEqual({
      ...current,
      model: { reasoning_effort: 'high', context_limit: 8192 },
    });
    expect(mergeReportedReasoningCapabilities(current, ['model'])).toEqual(current);
  });
  it('preserves the reasoning default when a caller only edits other model settings', () => {
    expect(updateModelSettings({ model: { reasoning_effort: 'high' } }, ['model'], 'auto', 'auto')).toEqual({
      model: { reasoning_effort: 'high' },
    });
  });

  it('sets and explicitly clears the reasoning default without losing the API mode', () => {
    const settings = updateModelSettings(undefined, ['model'], 'auto', 'responses', {}, 'high');
    expect(settings.model).toEqual({ openai_api_mode: 'responses', reasoning_effort: 'high' });
    expect(updateModelSettings(settings, ['model'], 'auto', 'responses', {}, 'auto')).toEqual({
      model: { openai_api_mode: 'responses' },
    });
  });
  it('applies explicit settings to every selected model without changing other models', () => {
    const result = updateModelSettings(
      { existing: { image_input: 'unsupported' } },
      ['gpt-4o', 'gpt-5.6-sol'],
      'supported',
      'responses'
    );

    expect(result.existing).toEqual({ image_input: 'unsupported' });
    expect(result['gpt-4o']).toEqual({ image_input: 'supported', openai_api_mode: 'responses' });
    expect(result['gpt-5.6-sol']).toEqual({ image_input: 'supported', openai_api_mode: 'responses' });
  });

  it('stores unsupported when vision is explicitly disabled and the API mode is automatic', () => {
    const result = updateModelSettings(
      {
        'gpt-4o': { image_input: 'supported', openai_api_mode: 'chat_completions' },
        other: { image_input: 'supported' },
      },
      ['gpt-4o'],
      'unsupported',
      'auto'
    );

    expect(result).toEqual({
      'gpt-4o': { image_input: 'unsupported' },
      other: { image_input: 'supported' },
    });
  });

  it('keeps a newly configured model on automatic capability detection', () => {
    expect(updateModelSettings(undefined, ['gpt-4o'], 'auto', 'auto')).toEqual({});
  });

  it('stores only API mode when vision remains automatic', () => {
    expect(updateModelSettings(undefined, ['gpt-4o'], 'auto', 'responses')).toEqual({
      'gpt-4o': { openai_api_mode: 'responses' },
    });
  });

  it('removes an existing model override when both settings return to automatic', () => {
    expect(
      updateModelSettings(
        {
          'gpt-4o': { image_input: 'unsupported', openai_api_mode: 'responses' },
          other: { image_input: 'supported' },
        },
        ['gpt-4o'],
        'auto',
        'auto'
      )
    ).toEqual({ other: { image_input: 'supported' } });
  });

  it('stores a context limit on its own and beside other overrides', () => {
    expect(updateModelSettings(undefined, ['qwen3'], 'auto', 'auto', { qwen3: 32_768 })).toEqual({
      qwen3: { context_limit: 32_768 },
    });
    expect(updateModelSettings(undefined, ['gpt-4o'], 'supported', 'auto', { 'gpt-4o': 128_000 })).toEqual({
      'gpt-4o': { image_input: 'supported', context_limit: 128_000 },
    });
  });

  it('drops a stored context limit when none is given', () => {
    expect(updateModelSettings({ qwen3: { context_limit: 32_768 } }, ['qwen3'], 'auto', 'auto')).toEqual({});
  });
});

describe('pickContextLimits', () => {
  it('applies a typed limit to every model', () => {
    expect(pickContextLimits(['a', 'b'], 64_000, { a: 32_768 })).toEqual({ a: 64_000, b: 64_000 });
  });

  it('falls back to the limit each model reported', () => {
    expect(pickContextLimits(['a', 'b'], undefined, { a: 32_768 })).toEqual({ a: 32_768 });
    expect(pickContextLimits(['a'], undefined, undefined)).toEqual({});
  });
});

describe('model capability selectors', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.modelListAsArray = false;
    mocks.modelListUnavailable = false;
    mocks.singleModelValue = false;
    mocks.contextLimits = undefined;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        addEventListener: vi.fn(),
        addListener: vi.fn(),
        dispatchEvent: vi.fn(),
        matches: false,
        media: query,
        onchange: null,
        removeEventListener: vi.fn(),
        removeListener: vi.fn(),
      })),
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('uses dropdowns and preserves explicit values while editing a model', async () => {
    render(
      <AddModelModal
        data={provider({
          model_settings: {
            'gpt-4o': { image_input: 'supported', openai_api_mode: 'responses' },
          },
        })}
        model='gpt-4o'
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('vision-select')).toHaveValue('supported');
      expect(screen.getByTestId('api-mode-select')).toHaveValue('responses');
    });

    fireEvent.change(screen.getByTestId('vision-select'), { target: { value: 'unsupported' } });
    fireEvent.change(screen.getByTestId('api-mode-select'), { target: { value: 'chat_completions' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    expect(mocks.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        model_settings: {
          'gpt-4o': { image_input: 'unsupported', openai_api_mode: 'chat_completions' },
        },
      })
    );
  });

  it('limits effort choices to provider capabilities and distinguishes literal none from omission', async () => {
    render(
      <AddModelModal
        data={provider({
          reasoning_capabilities: { 'gpt-4o': { supported: true, efforts: ['none', 'high', 'xhigh'] } },
        })}
        model='gpt-4o'
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );
    const select = await screen.findByTestId('reasoning-select');
    expect(Array.from((select as HTMLSelectElement).options, (option) => option.value)).toEqual([
      'auto',
      'none',
      'provider_none',
      'high',
      'xhigh',
    ]);
    fireEvent.change(select, { target: { value: 'provider_none' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));
    expect(mocks.onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ model_settings: { 'gpt-4o': { reasoning_effort: 'provider_none' } } })
    );
  });

  it.each(['low', 'none'])('restores, changes to %s and clears the configured reasoning strength', async (strength) => {
    render(
      <AddModelModal
        data={provider({
          model_settings: { 'gpt-4o': { reasoning_effort: 'high', openai_api_mode: 'responses' } },
        })}
        model='gpt-4o'
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );
    const select = await screen.findByTestId('reasoning-select');
    expect(select).toHaveValue('high');
    fireEvent.change(select, { target: { value: strength } });
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));
    expect(mocks.onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model_settings: { 'gpt-4o': { openai_api_mode: 'responses', reasoning_effort: strength } },
      })
    );
    fireEvent.change(select, { target: { value: 'auto' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));
    expect(mocks.onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model_settings: { 'gpt-4o': { openai_api_mode: 'responses' } },
      })
    );
  });

  it('edits the context limit of a configured model', async () => {
    render(
      <AddModelModal
        data={provider({ model_settings: { 'gpt-4o': { context_limit: 128_000 } } })}
        model='gpt-4o'
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    const input = await screen.findByPlaceholderText('settings.contextLimitAuto');
    await waitFor(() => expect(input).toHaveValue('128000'));

    fireEvent.change(input, { target: { value: '32768' } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    expect(mocks.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ model_settings: { 'gpt-4o': { context_limit: 32_768 } } })
    );
  });

  it('removes the context limit when the field is cleared', async () => {
    render(
      <AddModelModal
        data={provider({ model_settings: { 'gpt-4o': { context_limit: 128_000 } } })}
        model='gpt-4o'
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    const input = await screen.findByPlaceholderText('settings.contextLimitAuto');
    await waitFor(() => expect(input).toHaveValue('128000'));

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    expect(mocks.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ model_settings: {} }));
  });

  it('fills the context limit the gateway reported for a newly added model', async () => {
    mocks.contextLimits = { 'claude-sonnet-4': 200_000, 'gpt-5.6-sol': 400_000 };
    render(
      <AddModelModal
        data={provider({ platform: 'anthropic' })}
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    const modelSelect = (await screen.findByTestId('model-select')) as HTMLSelectElement;
    Array.from(modelSelect.options).forEach((option) => {
      option.selected = option.value === 'gpt-5.6-sol';
    });
    fireEvent.change(modelSelect);

    expect(screen.getByPlaceholderText('settings.contextLimitReported')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    expect(mocks.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ model_settings: { 'gpt-5.6-sol': { context_limit: 400_000 } } })
    );
  });

  it('does not render an API mode dropdown for a non-OpenAI provider', async () => {
    render(
      <AddModelModal
        data={provider({ platform: 'anthropic' })}
        model='gpt-4o'
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('vision-select')).toHaveValue('auto');
    });
    expect(screen.queryByTestId('api-mode-select')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reasoning-select')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));
    expect(mocks.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ model_settings: {} }));
  });

  it('does not submit when provider data is unavailable', () => {
    mocks.modelListUnavailable = true;
    render(
      <AddModelModal modalProps={{ visible: true }} modalCtrl={{ close: mocks.close }} onSubmit={mocks.onSubmit} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    expect(mocks.onSubmit).not.toHaveBeenCalled();
  });

  it('adds a standard provider model without protocol detection', async () => {
    mocks.modelListAsArray = true;
    render(
      <AddModelModal
        data={provider({ platform: 'anthropic' })}
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    const modelSelect = (await screen.findByTestId('model-select')) as HTMLSelectElement;
    Array.from(modelSelect.options).forEach((option) => {
      option.selected = option.value === 'gpt-5.6-sol';
    });
    fireEvent.change(modelSelect);
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    expect(mocks.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ models: ['gpt-4o', 'gpt-5.6-sol'] }));
    expect(mocks.onSubmit.mock.calls[0][0]).not.toHaveProperty('model_protocols');
  });

  it('applies detected protocol and explicit capabilities to every newly selected model', async () => {
    render(
      <AddModelModal
        data={provider({ platform: 'new-api' })}
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    const modelSelect = (await screen.findByTestId('model-select')) as HTMLSelectElement;
    Array.from(modelSelect.options).forEach((option) => {
      option.selected = option.value === 'gpt-5.6-sol' || option.value === 'claude-sonnet-4';
    });
    fireEvent.change(modelSelect);

    expect(screen.getByTestId('protocol-select')).toHaveValue('anthropic');
    expect(screen.queryByTestId('api-mode-select')).not.toBeInTheDocument();

    fireEvent.change(screen.getByTestId('protocol-select'), { target: { value: 'openai' } });
    fireEvent.change(screen.getByTestId('vision-select'), { target: { value: 'supported' } });
    fireEvent.change(screen.getByTestId('api-mode-select'), { target: { value: 'responses' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    expect(mocks.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        model_protocols: {
          'claude-sonnet-4': 'openai',
          'gpt-5.6-sol': 'openai',
        },
        model_settings: {
          'claude-sonnet-4': { image_input: 'supported', openai_api_mode: 'responses' },
          'gpt-5.6-sol': { image_input: 'supported', openai_api_mode: 'responses' },
        },
        models: ['gpt-4o', 'gpt-5.6-sol', 'claude-sonnet-4'],
      })
    );
  });

  it('shows dropdowns for the new OpenAI-compatible provider form', async () => {
    render(
      <AddPlatformModal
        deepLinkData={{ api_key: 'test-key', base_url: 'https://api.example.com/v1', platform: 'OpenAI' }}
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('vision-select')).toHaveValue('auto');
      expect(screen.getByTestId('api-mode-select')).toHaveValue('auto');
    });

    fireEvent.change(screen.getByTestId('vision-select'), { target: { value: 'supported' } });
    fireEvent.change(screen.getByTestId('api-mode-select'), { target: { value: 'responses' } });
    const modelSelect = screen.getByTestId('model-select') as HTMLSelectElement;
    Array.from(modelSelect.options).forEach((option) => {
      option.selected = option.value === 'gpt-5.6-sol';
    });
    fireEvent.change(modelSelect);
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    await waitFor(() => {
      expect(mocks.onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          model_settings: {
            'gpt-5.6-sol': { image_input: 'supported', openai_api_mode: 'responses' },
          },
          models: ['gpt-5.6-sol'],
        })
      );
    });
  });

  it('stores the gateway context limits of models picked in the provider form', async () => {
    mocks.contextLimits = { 'gpt-5.6-sol': 400_000 };
    render(
      <AddPlatformModal
        deepLinkData={{ api_key: 'test-key', base_url: 'https://api.example.com/v1', platform: 'OpenAI' }}
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    const modelSelect = (await screen.findByTestId('model-select')) as HTMLSelectElement;
    Array.from(modelSelect.options).forEach((option) => {
      option.selected = option.value === 'gpt-5.6-sol';
    });
    fireEvent.change(modelSelect);
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    await waitFor(() => {
      expect(mocks.onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ model_settings: { 'gpt-5.6-sol': { context_limit: 400_000 } } })
      );
    });
  });

  it('keeps API mode hidden on the Gemini provider form', async () => {
    mocks.singleModelValue = true;
    render(
      <AddPlatformModal
        deepLinkData={{ api_key: 'test-key', platform: 'gemini' }}
        modalProps={{ visible: true }}
        modalCtrl={{ close: mocks.close }}
        onSubmit={mocks.onSubmit}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('vision-select')).toHaveValue('auto');
    });
    expect(screen.queryByTestId('api-mode-select')).not.toBeInTheDocument();

    const modelSelect = screen.getByTestId('model-select') as HTMLSelectElement;
    Array.from(modelSelect.options).forEach((option) => {
      option.selected = option.value === 'gpt-5.6-sol';
    });
    fireEvent.change(modelSelect);
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    await waitFor(() => {
      expect(mocks.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ model_settings: {} }));
    });
  });
});

describe('configured model list', () => {
  const configuredProvider = provider({
    model_enabled: {
      'claude-direct': true,
      'gpt-auto': true,
      'gpt-chat': true,
      'gpt-responses': true,
    },
    model_health: {
      'claude-direct': { status: 'healthy' },
      'gpt-auto': { status: 'healthy' },
      'gpt-chat': { status: 'unhealthy' },
      'gpt-responses': { status: 'healthy' },
    },
    model_protocols: {
      'claude-direct': 'anthropic',
      'gpt-chat': 'openai',
      'gpt-responses': 'openai',
    },
    model_settings: {
      'claude-direct': { image_input: 'supported' },
      'gpt-auto': { context_limit: 128_000 },
      'gpt-chat': { image_input: 'unsupported', openai_api_mode: 'chat_completions' },
      'gpt-responses': { image_input: 'supported', openai_api_mode: 'responses' },
    },
    models: ['gpt-responses', 'gpt-chat', 'gpt-auto', 'claude-direct'],
    platform: 'new-api',
  });

  beforeEach(() => {
    mocks.providers.splice(0, mocks.providers.length, configuredProvider);
    mocks.updateProvider.mockResolvedValue(configuredProvider);
    mocks.providerError = undefined;
    mocks.providersLoading = false;
    mocks.providerMutate.mockResolvedValue(undefined);
  });

  it('shows a load error and retry instead of claiming no models are configured', async () => {
    mocks.providers.splice(0);
    mocks.providerError = new Error('offline');
    render(<ModelModalContent />);
    expect(screen.getByText('settings.loadModelConfigFailed')).toBeInTheDocument();
    expect(screen.queryByText('settings.noConfiguredModels')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(mocks.providerMutate).toHaveBeenCalled());
  });

  it('shows loading instead of an empty configuration during the initial request', () => {
    mocks.providers.splice(0);
    mocks.providersLoading = true;
    render(<ModelModalContent />);
    expect(screen.getByText('common.loading')).toBeInTheDocument();
    expect(screen.queryByText('settings.noConfiguredModels')).not.toBeInTheDocument();
  });

  it('shows explicit and automatic Vision and API mode states', () => {
    render(<ModelModalContent />);

    expect(screen.getAllByTitle('settings.imageInputSupported')).toHaveLength(2);
    expect(screen.getByTitle('settings.imageInputUnsupported')).toBeInTheDocument();
    expect(screen.getByTitle('settings.imageInputAuto')).toBeInTheDocument();
    expect(screen.getByText('settings.openAiApiModeResponses')).toBeInTheDocument();
    expect(screen.getByText('settings.openAiApiModeChatCompletions')).toBeInTheDocument();
    expect(screen.getByText('settings.openAiApiModeAuto')).toBeInTheDocument();
    expect(screen.getByText('128K')).toBeInTheDocument();
  });

  it('opens the selected model in the configuration dialog', async () => {
    render(<ModelModalContent />);

    fireEvent.click(screen.getAllByRole('button', { name: 'configure' })[1]);

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByTestId('vision-select')).toHaveValue('unsupported');
      expect(screen.getByTestId('api-mode-select')).toHaveValue('chat_completions');
    });
  });

  it('removes all per-model state when deleting a model', async () => {
    render(<ModelModalContent />);

    fireEvent.click(screen.getAllByRole('button', { name: 'delete' })[0]);

    await waitFor(() => {
      expect(mocks.updateProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'provider-1',
          model_enabled: {
            'claude-direct': true,
            'gpt-auto': true,
            'gpt-chat': true,
          },
          model_health: {
            'claude-direct': { status: 'healthy' },
            'gpt-auto': { status: 'healthy' },
            'gpt-chat': { status: 'unhealthy' },
          },
          model_protocols: {
            'claude-direct': 'anthropic',
            'gpt-chat': 'openai',
          },
          model_settings: {
            'claude-direct': { image_input: 'supported' },
            'gpt-auto': { context_limit: 128_000 },
            'gpt-chat': { image_input: 'unsupported', openai_api_mode: 'chat_completions' },
          },
          models: ['gpt-chat', 'gpt-auto', 'claude-direct'],
        })
      );
    });
  });

  it('checks health of every configured model when clicking "check all health"', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.messageSuccess.mockClear();
    mocks.checkProviderHealth.mockResolvedValue({ elapsed_ms: 12, status: 'healthy' });
    mocks.listProviders.mockResolvedValue([configuredProvider]);

    render(<ModelModalContent />);

    fireEvent.click(screen.getByRole('button', { name: 'settings.checkAllHealth' }));

    await waitFor(() => {
      expect(mocks.checkProviderHealth).toHaveBeenCalledTimes(4);
      expect(mocks.updateProvider).toHaveBeenCalledTimes(4);
    });

    expect(mocks.messageSuccess).toHaveBeenCalledWith('settings.healthCheckAllSummary');

    expect(mocks.checkProviderHealth).toHaveBeenNthCalledWith(1, {
      model: 'gpt-responses',
      provider_id: 'provider-1',
    });
    expect(mocks.checkProviderHealth).toHaveBeenNthCalledWith(4, {
      model: 'claude-direct',
      provider_id: 'provider-1',
    });

    const written: Record<string, string> = {};
    for (const [args] of mocks.updateProvider.mock.calls) {
      for (const [model, health] of Object.entries(args.model_health ?? {})) {
        if ((health as { last_check?: number })?.last_check !== undefined) {
          written[model] = (health as { status: string }).status;
        }
      }
    }
    expect(written).toEqual({
      'claude-direct': 'healthy',
      'gpt-auto': 'healthy',
      'gpt-chat': 'healthy',
      'gpt-responses': 'healthy',
    });
  });

  it('keeps checking remaining models when a single model is unhealthy', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.messageSuccess.mockClear();
    mocks.checkProviderHealth.mockImplementation(({ model }: { model: string }) =>
      Promise.resolve(
        model === 'gpt-chat'
          ? { elapsed_ms: 5, message: 'boom', status: 'unhealthy' }
          : { elapsed_ms: 12, status: 'healthy' }
      )
    );
    mocks.listProviders.mockResolvedValue([configuredProvider]);

    render(<ModelModalContent />);

    fireEvent.click(screen.getByRole('button', { name: 'settings.checkAllHealth' }));

    await waitFor(() => {
      expect(mocks.checkProviderHealth).toHaveBeenCalledTimes(4);
      expect(mocks.updateProvider).toHaveBeenCalledTimes(4);
    });

    expect(mocks.messageSuccess).toHaveBeenCalledWith('settings.healthCheckAllSummary');

    const written: Record<string, string> = {};
    for (const [args] of mocks.updateProvider.mock.calls) {
      for (const [model, health] of Object.entries(args.model_health ?? {})) {
        if ((health as { last_check?: number })?.last_check !== undefined) {
          written[model] = (health as { status: string }).status;
        }
      }
    }
    expect(written).toEqual({
      'claude-direct': 'healthy',
      'gpt-auto': 'healthy',
      'gpt-chat': 'unhealthy',
      'gpt-responses': 'healthy',
    });
  });

  it('shows a success toast when checking a single model health', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.arcoMessageSuccess.mockClear();
    mocks.checkProviderHealth.mockResolvedValue({ elapsed_ms: 12, status: 'healthy' });
    mocks.listProviders.mockResolvedValue([configuredProvider]);

    render(<ModelModalContent />);

    fireEvent.click(screen.getAllByRole('button', { name: 'health' })[0]);

    await waitFor(() => {
      expect(mocks.arcoMessageSuccess).toHaveBeenCalled();
    });
    expect(mocks.checkProviderHealth).toHaveBeenCalledTimes(1);
    expect(mocks.checkProviderHealth).toHaveBeenCalledWith({
      model: 'gpt-responses',
      provider_id: 'provider-1',
    });
  });

  it('shows an error toast when a single model health check reports unhealthy', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.arcoMessageError.mockClear();
    mocks.checkProviderHealth.mockResolvedValue({ elapsed_ms: 5, message: 'boom', status: 'unhealthy' });
    mocks.listProviders.mockResolvedValue([configuredProvider]);

    render(<ModelModalContent />);

    fireEvent.click(screen.getAllByRole('button', { name: 'health' })[0]);

    await waitFor(() => {
      expect(mocks.arcoMessageError).toHaveBeenCalledWith(
        expect.objectContaining({ content: expect.stringContaining('boom') })
      );
    });
    expect(mocks.updateProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'provider-1',
        model_health: expect.objectContaining({
          'gpt-responses': expect.objectContaining({ error: 'boom', status: 'unhealthy' }),
        }),
      })
    );
  });

  it('marks a model unhealthy and shows an error toast when a single health check rejects', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.arcoMessageError.mockClear();
    mocks.checkProviderHealth.mockRejectedValue(new Error('network down'));
    mocks.listProviders.mockResolvedValue([configuredProvider]);

    render(<ModelModalContent />);

    fireEvent.click(screen.getAllByRole('button', { name: 'health' })[0]);

    await waitFor(() => {
      expect(mocks.updateProvider).toHaveBeenCalledTimes(1);
    });
    expect(mocks.arcoMessageError).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('network down') })
    );
    expect(mocks.updateProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'provider-1',
        model_health: expect.objectContaining({
          'gpt-responses': expect.objectContaining({ error: 'network down', status: 'unhealthy' }),
        }),
      })
    );
  });

  it('shows a save-failed toast when persisting a health result fails', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.arcoMessageError.mockClear();
    mocks.checkProviderHealth.mockResolvedValue({ elapsed_ms: 12, status: 'healthy' });
    mocks.listProviders.mockResolvedValue([configuredProvider]);
    mocks.updateProvider.mockRejectedValue(new Error('save failed'));

    render(<ModelModalContent />);

    fireEvent.click(screen.getAllByRole('button', { name: 'health' })[0]);

    await waitFor(() => {
      expect(mocks.arcoMessageError).toHaveBeenCalledWith(
        expect.objectContaining({ content: 'settings.saveModelConfigFailed' })
      );
    });
  });

  it('shows an info message when no models are configured', async () => {
    mocks.messageInfo.mockClear();
    mocks.providers.splice(0, mocks.providers.length, { ...configuredProvider, models: [] });

    render(<ModelModalContent />);

    fireEvent.click(screen.getByRole('button', { name: 'settings.checkAllHealth' }));

    await waitFor(() => {
      expect(mocks.messageInfo).toHaveBeenCalledWith('settings.noConfiguredModels');
    });
  });

  it('skips the batch check when provider data is not loaded', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.providers = undefined as unknown as IProvider[];
    try {
      render(<ModelModalContent />);

      fireEvent.click(screen.getByRole('button', { name: 'settings.checkAllHealth' }));

      expect(mocks.checkProviderHealth).not.toHaveBeenCalled();
    } finally {
      mocks.providers = [configuredProvider];
    }
  });

  it('ignores repeated clicks while a batch check is running', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.checkProviderHealth.mockImplementation(() => new Promise(() => {}));

    render(<ModelModalContent />);

    const button = screen.getByRole('button', { name: 'settings.checkAllHealth' });
    fireEvent.click(button);

    await waitFor(() => {
      expect(mocks.checkProviderHealth).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(button);

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(mocks.checkProviderHealth).toHaveBeenCalledTimes(1);
  });

  it('skips the batch loop when a provider omits its models list', async () => {
    mocks.messageInfo.mockClear();
    mocks.providers.splice(0, mocks.providers.length, { ...configuredProvider, models: undefined });

    render(<ModelModalContent />);

    fireEvent.click(screen.getByRole('button', { name: 'settings.checkAllHealth' }));

    await waitFor(() => {
      expect(mocks.messageInfo).toHaveBeenCalledWith('settings.noConfiguredModels');
    });
  });

  it('handles a failing batch check without per-model error toasts', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.arcoMessageError.mockClear();
    mocks.checkProviderHealth.mockRejectedValue(new Error('network down'));
    mocks.listProviders.mockResolvedValue([configuredProvider]);

    render(<ModelModalContent />);

    fireEvent.click(screen.getByRole('button', { name: 'settings.checkAllHealth' }));

    await waitFor(() => {
      expect(mocks.updateProvider).toHaveBeenCalledTimes(4);
    });
    // Batch mode suppresses per-model toasts and only reports the summary.
    expect(mocks.arcoMessageError).not.toHaveBeenCalled();
    expect(mocks.messageSuccess).toHaveBeenCalledWith('settings.healthCheckAllSummary');
  });

  it('handles a save failure during batch check without per-model error toasts', async () => {
    mocks.checkProviderHealth.mockClear();
    mocks.updateProvider.mockClear();
    mocks.listProviders.mockClear();
    mocks.arcoMessageError.mockClear();
    mocks.checkProviderHealth.mockResolvedValue({ elapsed_ms: 12, status: 'healthy' });
    mocks.listProviders.mockResolvedValue([configuredProvider]);
    mocks.updateProvider.mockRejectedValue(new Error('save failed'));

    render(<ModelModalContent />);

    fireEvent.click(screen.getByRole('button', { name: 'settings.checkAllHealth' }));

    await waitFor(() => {
      expect(mocks.checkProviderHealth).toHaveBeenCalledTimes(4);
    });
    expect(mocks.arcoMessageError).not.toHaveBeenCalled();
    expect(mocks.messageSuccess).toHaveBeenCalledWith('settings.healthCheckAllSummary');
  });
});
