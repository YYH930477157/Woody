import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CodebaseMemoryStatus } from '@/common/types/codebaseMemory/types';
import CodebaseMemoryPanel from '@/renderer/pages/conversation/CodebaseMemory';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  start: vi.fn(),
  include: vi.fn(),
  architecture: vi.fn(),
  cancel: vi.fn(),
  openLens: vi.fn(),
  experts: vi.fn(),
  saveExperts: vi.fn(),
  repairExperts: vi.fn(),
  resetExperts: vi.fn(),
  openExpertsFile: vi.fn(),
  moduleCards: vi.fn(),
  listDirs: vi.fn(),
}));
vi.mock('@/common', () => ({
  ipcBridge: { codebaseMemory: Object.fromEntries(Object.entries(api).map(([key, invoke]) => [key, { invoke }])) },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}));
const key = (name: string) => `conversation.codebaseMemory.${name}`;
const status = (repoPath = 'D:/one', extra: Partial<CodebaseMemoryStatus> = {}): CodebaseMemoryStatus => ({
  repoPath,
  config: { version: 1, enabled: false, mode: 'fast' },
  available: true,
  phase: 'idle',
  log: '',
  ...extra,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockImplementation(async ({ repoPath }) => status(repoPath));
  api.save.mockImplementation(async ({ repoPath, config }) => status(repoPath, { config }));
  api.start.mockResolvedValue(
    status('D:/one', { phase: 'running', config: { version: 1, enabled: true, mode: 'fast' } })
  );
  api.cancel.mockResolvedValue(status('D:/one', { phase: 'cancelled' }));
  api.experts.mockResolvedValue({ file: 'D:/one/.woody/experts.json', saved: null, cards: [] });
  api.moduleCards.mockResolvedValue({ modules: [], experts: [] });
  api.listDirs.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('project architecture panel', () => {
  it('opens Lens for the selected initialized folder and prevents duplicate clicks', async () => {
    const ready = status('D:/two', { phase: 'succeeded', config: { version: 1, enabled: true, mode: 'fast' } });
    api.get.mockResolvedValue(ready);
    const opening = deferred<CodebaseMemoryStatus>();
    api.openLens.mockReturnValue(opening.promise);
    render(<CodebaseMemoryPanel repoPaths={{ two: 'D:/two' }} />);
    const button = await screen.findByRole('button', { name: key('openLens') });
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    fireEvent.click(button);
    expect(api.openLens).toHaveBeenCalledExactlyOnceWith({ repoPath: 'D:/two' });
    await act(async () => opening.resolve(ready));
    expect(screen.getByText(key('phase.succeeded'))).toBeInTheDocument();
  });
  it('generates the architecture file in the interface language once the project is indexed', async () => {
    const config = { version: 1, enabled: true, mode: 'full' } as const;
    api.get.mockResolvedValue(status('D:/one', { phase: 'succeeded', config }));
    const generating = deferred<CodebaseMemoryStatus>();
    api.architecture.mockReturnValue(generating.promise);
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    const button = await screen.findByRole('button', { name: key('architecture.generate') });
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    fireEvent.click(button);
    expect(api.architecture).toHaveBeenCalledExactlyOnceWith({ repoPath: 'D:/one', language: 'zh-CN' });
    await act(async () =>
      generating.resolve(
        status('D:/one', { phase: 'succeeded', config, architecture: { generatedAt: 1, tasks: 6, tables: 8 } })
      )
    );
    expect(screen.getByRole('button', { name: key('architecture.update') })).toBeInTheDocument();
    expect(screen.getByText(key('architecture.summary'))).toBeInTheDocument();
  });
  it('shows why the architecture file was not updated, and needs an index first', async () => {
    api.get.mockResolvedValue(
      status('D:/one', {
        phase: 'idle',
        config: { version: 1, enabled: true, mode: 'full' },
        architecture: { generatedAt: 1, tasks: 6, tables: 8, error: 'no woody:generated markers' },
      })
    );
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText(key('architecture.failed'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: key('architecture.update') })).toBeDisabled();
  });
  it('lists source folders the indexer skipped and adds one to the index on request', async () => {
    const config = { version: 1, enabled: true, mode: 'full' } as const;
    api.get.mockResolvedValue(
      status('D:/one', {
        phase: 'succeeded',
        config,
        skippedSources: [
          { path: 'app/proto/obj', files: 32 },
          { path: 'build', files: 3, requested: true },
          { path: 'gen', files: 1, manual: true },
        ],
      })
    );
    const including = deferred<CodebaseMemoryStatus>();
    api.include.mockReturnValue(including.promise);
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText('app/proto/obj')).toBeInTheDocument();
    // .gitignore keeps build skipped, and an unreadable .cbmignore needs the line by hand: no button for either.
    expect(screen.getByText(key('skipped.stillSkipped'))).toBeInTheDocument();
    expect(screen.getByText(key('skipped.manual'))).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: key('skipped.include') });
    expect(buttons).toHaveLength(1);
    await waitFor(() => expect(buttons[0]).not.toBeDisabled());
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[0]);
    expect(api.include).toHaveBeenCalledExactlyOnceWith({ repoPath: 'D:/one', folder: 'app/proto/obj' });
    await act(async () => including.resolve(status('D:/one', { phase: 'running', config })));
    expect(screen.queryByText('app/proto/obj')).not.toBeInTheDocument();
  });
  it('shows Lens launch errors and permits retry', async () => {
    api.get.mockResolvedValue(
      status('D:/one', { phase: 'succeeded', config: { version: 1, enabled: true, mode: 'fast' } })
    );
    api.openLens.mockRejectedValue(new Error('Lens startup timed out'));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    const button = await screen.findByRole('button', { name: key('openLens') });
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    expect(await screen.findByText('Lens startup timed out')).toBeInTheDocument();
    expect(button).not.toBeDisabled();
  });
  it.each(['idle', 'running', 'failed', 'cancelled'] as const)(
    'requires a completed index before opening Lens (%s)',
    async (phase) => {
      api.get.mockResolvedValue(status('D:/one', { phase, config: { version: 1, enabled: true, mode: 'fast' } }));
      render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
      expect(await screen.findByRole('button', { name: key('openLens') })).toBeDisabled();
      expect(api.openLens).not.toHaveBeenCalled();
    }
  );
  it('does not save on mount or enable indexing until the changed config is explicitly saved', async () => {
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    const toggle = await screen.findByRole('switch');
    expect(screen.getByRole('button', { name: key('start') })).toBeDisabled();
    fireEvent.click(toggle);
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await waitFor(() => expect(screen.getByRole('button', { name: key('start') })).not.toBeDisabled());
  });
  it('saves custom excludePaths and excludeLibraries settings from the panel', async () => {
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    const excludeInput = await screen.findByTestId('codebase-exclude-paths');
    fireEvent.change(excludeInput, { target: { value: 'software/project\nsource/drivers\n' } });
    fireEvent.click(screen.getByTestId('codebase-exclude-libraries'));
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        repoPath: 'D:/one',
        config: expect.objectContaining({
          excludeLibraries: false,
          excludePaths: ['software/project', 'source/drivers'],
        }),
      })
    );
  });
  it('configures excluded and force-included folders visually via ExcludeFoldersModal', async () => {
    api.listDirs.mockResolvedValue([
      { path: 'software', depth: 1, autoExcluded: false },
      { path: 'software/project', depth: 2, autoExcluded: true, autoReason: 'project' },
      { path: 'source', depth: 1, autoExcluded: false },
      { path: 'source/app', depth: 2, autoExcluded: false },
      { path: 'source/Driver_STM32', depth: 2, autoExcluded: true, autoReason: 'driver' },
    ]);
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    const openBtn = await screen.findByTestId('codebase-open-scope-modal');
    await waitFor(() => expect(openBtn).not.toBeDisabled());
    fireEvent.click(openBtn);

    // Wait for visual directory rows to appear
    expect(await screen.findByTestId('codebase-dir-row-source/app')).toBeInTheDocument();
    expect(screen.getByTestId('codebase-dir-row-source/Driver_STM32')).toBeInTheDocument();

    // Uncheck source/app (manual exclude) and check auto-skipped source/Driver_STM32 (force include)
    fireEvent.click(screen.getByTestId('codebase-dir-check-source/app'));
    fireEvent.click(screen.getByTestId('codebase-dir-check-source/Driver_STM32'));

    // Add a custom deeper excluded folder
    const customInput = screen.getByTestId('codebase-scope-custom-input');
    fireEvent.change(customInput.querySelector('input') ?? customInput, { target: { value: 'source/vendor/chip' } });
    fireEvent.click(screen.getByTestId('codebase-scope-custom-add'));

    fireEvent.click(screen.getByTestId('codebase-scope-save-and-index'));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        repoPath: 'D:/one',
        config: expect.objectContaining({
          version: 1,
          enabled: true,
          excludePaths: ['source/app', 'source/vendor/chip'],
          includePaths: ['source/Driver_STM32'],
        }),
      })
    );
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledWith({
        repoPath: 'D:/one',
        bypassPrecheck: false,
        language: 'zh-CN',
      })
    );
  });
  it('does not flicker or reset unsaved directory toggles when the panel polls status every 2s', async () => {
    vi.useFakeTimers();
    api.listDirs.mockResolvedValue([
      { path: 'app', depth: 1, autoExcluded: false },
      { path: 'app/billing', depth: 2, autoExcluded: false },
    ]);
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await act(async () => {});
    fireEvent.click(screen.getByTestId('codebase-open-scope-modal'));
    await act(async () => {});

    expect(api.listDirs).toHaveBeenCalledTimes(1);
    const checkbox = screen.getByTestId('codebase-dir-check-app/billing');
    fireEvent.click(checkbox);

    // Trigger multiple 2s background status polls while the modal stays open
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4500);
    });

    // Directory list must not reload or wipe the user's checkbox toggle
    expect(api.listDirs).toHaveBeenCalledTimes(1);
    expect(checkbox.querySelector('input')).not.toBeChecked();
  });
  it('shows missing bundled executable and prevents indexing', async () => {
    api.get.mockResolvedValue(status('D:/one', { available: false }));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText(key('unavailable'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: key('start') })).toBeDisabled();
  });
  it('keeps invalid config errors visible and prevents overwriting an unreadable config', async () => {
    api.get.mockRejectedValue(new Error('Invalid configuration'));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText('Invalid configuration')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
    expect(api.save).not.toHaveBeenCalled();
  });
  it('shows start failures without a success status', async () => {
    api.get.mockResolvedValue(status('D:/one', { config: { version: 1, enabled: true, mode: 'fast' } }));
    api.start.mockRejectedValue(new Error('Native index failed'));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await waitFor(() => expect(screen.getByRole('button', { name: key('start') })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: key('start') }));
    expect(await screen.findByText('Native index failed')).toBeInTheDocument();
    expect(screen.queryByText(key('phase.succeeded'))).not.toBeInTheDocument();
  });
  it('cancels a running job and prevents duplicate actions', async () => {
    api.get.mockResolvedValue(status('D:/one', { phase: 'running', log: 'Parsing source' }));
    const cancellation = deferred<CodebaseMemoryStatus>();
    api.cancel.mockReturnValue(cancellation.promise);
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    const cancel = await screen.findByRole('button', { name: 'common.cancel' });
    fireEvent.click(cancel);
    fireEvent.click(cancel);
    expect(api.cancel).toHaveBeenCalledTimes(1);
    await act(async () => cancellation.resolve(status('D:/one', { phase: 'cancelled' })));
    expect(await screen.findByText(key('phase.cancelled'))).toBeInTheDocument();
  });
  it('ignores a stale folder response after the project roots change', async () => {
    const old = deferred<CodebaseMemoryStatus>();
    api.get.mockImplementation(({ repoPath }) =>
      repoPath === 'D:/one' ? old.promise : Promise.resolve(status(repoPath, { log: 'Second folder' }))
    );
    const view = render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    view.rerender(<CodebaseMemoryPanel repoPaths={{ two: 'D:/two' }} />);
    const output = await screen.findByRole('button', { name: key('output') });
    expect(output).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(output);
    expect(await screen.findByText('Second folder')).toBeInTheDocument();
    await act(async () => old.resolve(status('D:/one', { log: 'Stale folder' })));
    expect(screen.queryByText('Stale folder')).not.toBeInTheDocument();
  });
  it('polls a running job when hidden and stops after unmount', async () => {
    vi.useFakeTimers();
    api.get.mockResolvedValue(status('D:/one', { phase: 'running' }));
    const view = render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} visible={false} />);
    await act(async () => {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(api.get.mock.calls.length).toBeGreaterThan(1);
    view.unmount();
    const count = api.get.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(api.get).toHaveBeenCalledTimes(count);
  });
  it('does not invoke desktop APIs in the browser', () => {
    const original = window.electronAPI;
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: undefined });
    try {
      render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
      expect(screen.getByText(key('desktopOnly'))).toBeInTheDocument();
      expect(api.get).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'electronAPI', { configurable: true, value: original });
    }
  });
  it('clears a read error after a successful reload', async () => {
    api.get.mockRejectedValueOnce(new Error('Unreadable config'));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText('Unreadable config');
    fireEvent.click(screen.getByRole('button', { name: key('reload') }));
    await waitFor(() => expect(screen.queryByText('Unreadable config')).not.toBeInTheDocument());
  });
  it('preserves an explicit disabled setting when saved', async () => {
    api.get.mockResolvedValue(status('D:/one', { config: { version: 1, enabled: true, mode: 'full' } }));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await waitFor(() => expect(screen.getByRole('switch')).toBeChecked());
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        repoPath: 'D:/one',
        config: { version: 1, enabled: false, mode: 'full' },
      })
    );
    expect(screen.getByRole('button', { name: key('start') })).toBeDisabled();
  });
  it('retains unsaved edits and reports a failed save', async () => {
    api.save.mockRejectedValue(new Error('Permission denied'));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await waitFor(() => expect(screen.getByRole('switch')).not.toBeDisabled());
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    expect(await screen.findByText('Permission denied')).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeChecked();
    expect(screen.getByRole('button', { name: key('start') })).toBeDisabled();
  });
  it('accepts a saved configuration while retaining an earlier index failure', async () => {
    api.save.mockImplementation(async ({ repoPath, config }) =>
      status(repoPath, { config, phase: 'failed', error: 'Previous index failed' })
    );
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await waitFor(() => expect(screen.getByRole('switch')).not.toBeDisabled());
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByRole('combobox', { name: key('mode') }));
    fireEvent.click(await screen.findByText(key('modes.full')));
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await screen.findByText('Previous index failed');
    expect(screen.getByRole('switch')).toBeChecked();
    expect(screen.getByRole('combobox', { name: key('mode') })).toHaveTextContent(key('modes.full'));
    expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
  });
  it('marks a chosen mode as unsaved', async () => {
    api.get.mockResolvedValue(status('D:/one', { config: { version: 1, enabled: true, mode: 'fast' } }));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    const select = await screen.findByRole('combobox', { name: key('mode') });
    await waitFor(() => expect(select).not.toHaveAttribute('aria-disabled', 'true'));
    fireEvent.click(select.querySelector('.arco-select-view-value') as Element);
    fireEvent.click(await screen.findByText(key('modes.moderate')));
    expect(select).toHaveTextContent(key('modes.moderate'));
    expect(screen.getByRole('button', { name: 'common.save' })).not.toBeDisabled();
  });
  it('explains an index that only saw encrypted content instead of showing the raw error', async () => {
    api.get.mockResolvedValue(
      status('D:/one', {
        config: { version: 1, enabled: true, mode: 'fast' },
        phase: 'failed',
        reason: 'unreadable',
        launcher: 'powershell',
        error: 'The indexer received encrypted content',
      })
    );
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText(key('unreadable'))).toBeInTheDocument();
    expect(screen.queryByText('The indexer received encrypted content')).toBeNull();
    expect(screen.getByText(key('phase.failed'))).toBeInTheDocument();
    expect(screen.queryByText(key('noPowerShell'))).toBeNull();
  });
  it('explains a refused run and indexes anyway only on request', async () => {
    const refused = status('D:/one', {
      config: { version: 1, enabled: true, mode: 'fast' },
      phase: 'failed',
      reason: 'unreadable',
      launcher: 'powershell',
      precheckRefused: true,
      conclusion: 'encrypted-for-app',
      error: 'This folder is encrypted for Woody',
      diagnostics: 'Woody codebase-memory diagnostics',
    });
    api.get.mockResolvedValue(refused);
    api.start.mockResolvedValue(refused);
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText(key('precheckRefused'))).toBeInTheDocument();
    expect(screen.queryByText('This folder is encrypted for Woody')).toBeNull();
    // The refusal already names the cause; the cause line would only repeat it.
    expect(screen.queryByText(key('causes.encryptedForApp'))).toBeNull();
    const anyway = screen.getByRole('button', { name: key('indexAnyway') });
    await waitFor(() => expect(anyway).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: key('start') }));
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledExactlyOnceWith({
        repoPath: 'D:/one',
        bypassPrecheck: false,
        language: 'zh-CN',
      })
    );
    api.start.mockClear();
    await waitFor(() => expect(screen.getByRole('button', { name: key('indexAnyway') })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: key('indexAnyway') }));
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledExactlyOnceWith({ repoPath: 'D:/one', bypassPrecheck: true, language: 'zh-CN' })
    );
  });
  it('offers no way around the pre-check after other failures', async () => {
    api.get.mockResolvedValue(
      status('D:/one', {
        config: { version: 1, enabled: true, mode: 'fast' },
        phase: 'failed',
        reason: 'unreadable',
        conclusion: 'encrypted-for-app',
        error: 'The indexer received encrypted content',
      })
    );
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText(key('unreadable'))).toBeInTheDocument();
    expect(screen.getByText(key('causes.encryptedForApp'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: key('indexAnyway') })).toBeNull();
  });
  it('warns only when an index ran without PowerShell 7', async () => {
    api.get.mockResolvedValue(status('D:/one', { phase: 'succeeded', launcher: 'direct' }));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText(key('noPowerShell'))).toBeInTheDocument();
    cleanup();
    api.get.mockResolvedValue(status('D:/one', { phase: 'succeeded', launcher: 'powershell' }));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText(key('phase.succeeded'));
    expect(screen.queryByText(key('noPowerShell'))).toBeNull();
  });
  it('uses the folder chosen in the multi-root selector', async () => {
    api.get.mockImplementation(async ({ repoPath }) => status(repoPath, { log: `${repoPath} output` }));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one', two: 'D:/two' }} />);
    fireEvent.click(await screen.findByRole('button', { name: key('output') }));
    await screen.findByText('D:/one output');
    fireEvent.click(screen.getByRole('combobox', { name: key('folder') }));
    fireEvent.click(await screen.findByText('D:/two'));
    fireEvent.click(await screen.findByRole('button', { name: key('output') }));
    expect(await screen.findByText('D:/two output')).toBeInTheDocument();
    expect(screen.queryByText('D:/one output')).not.toBeVisible();
  });
  it('does not let a stale poll overwrite a newer start response', async () => {
    vi.useFakeTimers();
    const old = deferred<CodebaseMemoryStatus>();
    api.get
      .mockResolvedValueOnce(status('D:/one', { config: { version: 1, enabled: true, mode: 'fast' } }))
      .mockReturnValueOnce(old.promise);
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await act(async () => {});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    fireEvent.click(screen.getByRole('button', { name: key('start') }));
    await act(async () => {});
    await act(async () => old.resolve(status('D:/one', { phase: 'idle' })));
    expect(screen.getByText(key('phase.running'))).toBeInTheDocument();
  });
  it('loads a hidden panel during React effect replay without getting stuck', async () => {
    render(
      <React.StrictMode>
        <CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} visible={false} />
      </React.StrictMode>
    );
    expect(await screen.findByText(key('phase.idle'))).toBeInTheDocument();
  });
  it('does not show previous success when a later update fails', async () => {
    api.get.mockResolvedValue(
      status('D:/one', {
        phase: 'succeeded',
        summary: 'Old successful index',
        config: { version: 1, enabled: true, mode: 'fast' },
      })
    );
    api.start.mockRejectedValue(new Error('Update failed'));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText(key('phase.succeeded'));
    fireEvent.click(screen.getByRole('button', { name: key('start') }));
    await screen.findByText('Update failed');
    expect(screen.queryByText(key('phase.succeeded'))).not.toBeInTheDocument();
    expect(screen.queryByText('Old successful index')).not.toBeInTheDocument();
  });
  it('hides previous success when starting resolves with an error', async () => {
    const previous = status('D:/one', {
      phase: 'succeeded',
      summary: 'Previous index summary',
      config: { version: 1, enabled: true, mode: 'fast' },
    });
    api.get.mockResolvedValue(previous);
    api.start.mockResolvedValue({ ...previous, error: 'Index lock is busy' });
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText(key('phase.succeeded'));
    fireEvent.click(screen.getByRole('button', { name: key('start') }));
    await screen.findByText('Index lock is busy');
    expect(screen.queryByText(key('phase.succeeded'))).not.toBeInTheDocument();
    expect(screen.queryByText('Previous index summary')).not.toBeInTheDocument();
  });
  it('hides success and summary when a polled status contains an error', async () => {
    api.get.mockResolvedValue(
      status('D:/one', { phase: 'succeeded', error: 'Indexer unavailable', summary: 'Obsolete summary' })
    );
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText('Indexer unavailable');
    expect(screen.queryByText(key('phase.succeeded'))).not.toBeInTheDocument();
    expect(screen.queryByText('Obsolete summary')).not.toBeInTheDocument();
  });
  it('continues polling a running folder after another folder is selected', async () => {
    vi.useFakeTimers();
    api.get.mockImplementation(async ({ repoPath }) =>
      status(repoPath, { phase: repoPath === 'D:/one' ? 'running' : 'idle' })
    );
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one', two: 'D:/two' }} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('combobox', { name: key('folder') }));
    fireEvent.click(screen.getByText('D:/two'));
    await act(async () => {});
    const previous = api.get.mock.calls.filter(([arg]) => arg.repoPath === 'D:/one').length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(api.get.mock.calls.filter(([arg]) => arg.repoPath === 'D:/one').length).toBeGreaterThan(previous);
  });
});

describe('modules and experts in the architecture panel', () => {
  const config = { version: 1, enabled: true, mode: 'full' } as const;
  const modules = [
    {
      id: 'sensor',
      files: ['app/sensor.c', 'app/sensor.h'],
      tables: ['secondList'],
      functions: ['SENSOR_Second'],
      experts: [],
    },
    { id: 'filter', files: ['app/filter.c'], tables: ['initList'], functions: ['FILTER_Init'], experts: [] },
    { id: 'ui', files: ['app/ui.c'], tables: ['secondList'], functions: ['UI_Second'], experts: ['ui'] },
  ];
  const uiExpert = { id: 'ui', name: 'UI expert', summary: 'Shows values.', paths: ['app/ui.c'] };
  beforeEach(() => {
    api.get.mockResolvedValue(
      status('D:/one', { phase: 'succeeded', config, updatedAt: 1, architecture: { generatedAt: 1, modules } })
    );
    api.experts.mockResolvedValue({
      file: 'D:/one/.woody/experts.json',
      saved: { version: 1, experts: [uiExpert], shared: ['app/task.c'] },
      cards: [],
    });
    api.moduleCards.mockResolvedValue({
      modules,
      experts: [{ id: 'ui', card: '.woody/features/ui.md', state: 'stale' }],
    });
    api.saveExperts.mockImplementation(async ({ file }) => ({
      file: 'D:/one/.woody/experts.json',
      saved: file,
      cards: [],
    }));
  });

  it('lists the detected modules and the state of each expert card', async () => {
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    const list = await screen.findByTestId('codebase-modules');
    expect(list).toHaveTextContent('app/sensor.c, app/sensor.h');
    expect(await screen.findByText(key('modules.states.stale'))).toBeInTheDocument();
    expect(screen.getAllByText(key('modules.noExpert'))).toHaveLength(2);
    expect(api.moduleCards).toHaveBeenCalledWith({ repoPath: 'D:/one' });
  });

  it('makes one new expert from the chosen modules and writes its card', async () => {
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText(key('modules.states.stale'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'sensor' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'filter' }));
    fireEvent.click(screen.getByRole('button', { name: key('modules.newExpert') }));
    const draft = screen.getByTestId('codebase-module-draft');
    const [name, id] = draft.querySelectorAll('input');
    expect(id).toHaveValue('sensor-filter');
    fireEvent.change(name, { target: { value: 'Sensor expert' } });
    fireEvent.click(within(screen.getByTestId('codebase-module-draft')).getByRole('button', { name: 'common.save' }));
    await waitFor(() =>
      expect(api.saveExperts).toHaveBeenCalledExactlyOnceWith({
        repoPath: 'D:/one',
        file: {
          version: 1,
          experts: [
            uiExpert,
            {
              id: 'sensor-filter',
              name: 'Sensor expert',
              summary: key('modules.summaryDraft'),
              paths: ['app/sensor.c', 'app/sensor.h', 'app/filter.c'],
            },
          ],
          shared: ['app/task.c'],
        },
      })
    );
    await waitFor(() =>
      expect(api.moduleCards).toHaveBeenCalledWith({
        repoPath: 'D:/one',
        refresh: true,
        ids: ['sensor-filter'],
        language: 'zh-CN',
      })
    );
    await waitFor(() => expect(screen.queryByTestId('codebase-module-draft')).toBeNull());
  });

  it('refuses an expert whose name is taken, and keeps the draft when saving fails', async () => {
    api.saveExperts.mockRejectedValue(new Error('disk full'));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText(key('modules.states.stale'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'sensor' }));
    fireEvent.click(screen.getByRole('button', { name: key('modules.newExpert') }));
    const [name] = screen.getByTestId('codebase-module-draft').querySelectorAll('input');
    fireEvent.change(name, { target: { value: 'UI expert' } });
    expect(screen.getByText('team.experts.issues.nameTaken')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('codebase-module-draft')).getByRole('button', { name: 'common.save' })
    ).toBeDisabled();
    fireEvent.change(name, { target: { value: 'Sensor expert' } });
    fireEvent.click(within(screen.getByTestId('codebase-module-draft')).getByRole('button', { name: 'common.save' }));
    expect(await screen.findByText('disk full')).toBeInTheDocument();
    expect(screen.getByTestId('codebase-module-draft')).toBeInTheDocument();
    expect(api.moduleCards).not.toHaveBeenCalledWith(expect.objectContaining({ refresh: true }));
  });

  it('shows updated module ownership immediately after creating an expert', async () => {
    api.moduleCards
      .mockResolvedValueOnce({ modules, experts: [{ id: 'ui', card: '.woody/features/ui.md', state: 'stale' }] })
      .mockResolvedValueOnce({
        modules: modules.map((item) => (item.id === 'sensor' ? { ...item, experts: ['sensor'] } : item)),
        experts: [
          { id: 'ui', card: '.woody/features/ui.md', state: 'stale' },
          { id: 'sensor', card: '.woody/features/sensor.md', state: 'missing' },
        ],
      });
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText(key('modules.states.stale'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'sensor' }));
    fireEvent.click(screen.getByRole('button', { name: key('modules.newExpert') }));
    const [name] = screen.getByTestId('codebase-module-draft').querySelectorAll('input');
    fireEvent.change(name, { target: { value: 'Sensor expert' } });
    fireEvent.click(within(screen.getByTestId('codebase-module-draft')).getByRole('button', { name: 'common.save' }));
    await waitFor(() => expect(screen.getAllByText(key('modules.noExpert'))).toHaveLength(1));
  });

  it('closes the draft and reports the refresh error when saving succeeds but card refresh fails', async () => {
    api.moduleCards
      .mockResolvedValueOnce({ modules, experts: [{ id: 'ui', card: '.woody/features/ui.md', state: 'stale' }] })
      .mockRejectedValueOnce(new Error('Index lock busy'));
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText(key('modules.states.stale'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'sensor' }));
    fireEvent.click(screen.getByRole('button', { name: key('modules.newExpert') }));
    const [name] = screen.getByTestId('codebase-module-draft').querySelectorAll('input');
    fireEvent.change(name, { target: { value: 'Sensor expert' } });
    fireEvent.click(within(screen.getByTestId('codebase-module-draft')).getByRole('button', { name: 'common.save' }));
    await waitFor(() => expect(screen.queryByTestId('codebase-module-draft')).toBeNull());
    expect(await screen.findByText('Index lock busy')).toBeInTheDocument();
  });

  it('warns, hides stale expert labels, and offers repair/open/reset recovery when experts.json cannot be read', async () => {
    api.experts.mockRejectedValue(new Error('Unsupported version; expected 1'));
    api.moduleCards.mockRejectedValue(new Error('Unsupported version; expected 1'));
    api.openExpertsFile.mockResolvedValue(undefined);
    api.repairExperts.mockResolvedValue({
      file: 'D:/one/.woody/experts.json',
      saved: { version: 1, experts: [uiExpert], shared: ['app/task.c'] },
      cards: [],
    });
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText(key('modules.expertsUnreadable'))).toBeInTheDocument();
    expect(screen.getByText(key('modules.expertsUnreadableHint'))).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'sensor' })).toBeDisabled();
    // Must not show contradictory cached expert names while experts.json is unreadable (only the module id `ui` appears).
    expect(screen.getAllByText(key('modules.noExpert'))).toHaveLength(3);
    expect(screen.getAllByText('ui')).toHaveLength(1);

    fireEvent.click(screen.getByTestId('codebase-experts-open'));
    await waitFor(() => expect(api.openExpertsFile).toHaveBeenCalledExactlyOnceWith({ repoPath: 'D:/one' }));

    api.moduleCards.mockResolvedValueOnce({
      modules,
      experts: [{ id: 'ui', card: '.woody/features/ui.md', state: 'stale' }],
    });
    fireEvent.click(screen.getByTestId('codebase-experts-repair'));
    await waitFor(() => expect(api.repairExperts).toHaveBeenCalledExactlyOnceWith({ repoPath: 'D:/one' }));
    await waitFor(() => expect(screen.queryByText(key('modules.expertsUnreadable'))).toBeNull());
    expect(screen.getByRole('checkbox', { name: 'sensor' })).not.toBeDisabled();
  });

  it('resets an unreadable experts.json after confirmation', async () => {
    api.experts.mockRejectedValue(new Error('not valid JSON'));
    api.moduleCards.mockRejectedValue(new Error('not valid JSON'));
    api.resetExperts.mockResolvedValue({
      file: 'D:/one/.woody/experts.json',
      saved: null,
      cards: [],
    });
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    expect(await screen.findByText(key('modules.expertsUnreadable'))).toBeInTheDocument();

    api.moduleCards.mockResolvedValueOnce({
      modules: modules.map((item) => ({ ...item, experts: [] })),
      experts: [],
    });
    fireEvent.click(screen.getByTestId('codebase-experts-reset'));
    const confirmBtn = await screen.findByRole('button', { name: 'common.confirm' });
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(api.resetExperts).toHaveBeenCalledExactlyOnceWith({ repoPath: 'D:/one' }));
    await waitFor(() => expect(screen.queryByText(key('modules.expertsUnreadable'))).toBeNull());
    expect(screen.getByRole('checkbox', { name: 'sensor' })).not.toBeDisabled();
  });

  it('saves wildcard display_*.c paths when creating the display expert from a split display module', async () => {
    const splitModules = [
      ...modules,
      {
        id: 'display',
        files: [
          'app/routine/display_data.c',
          'app/routine/display_icon.c',
          'app/routine/display_task.c',
          'app/routine/display.h',
        ],
        split: { dir: 'app/routine', base: 'display' },
        tables: ['initList', 'secondList'],
        functions: ['DISP_Init', 'DISP_SecondProc'],
        experts: [],
      },
    ];
    api.moduleCards.mockResolvedValue({
      modules: splitModules,
      experts: [{ id: 'ui', card: '.woody/features/ui.md', state: 'stale' }],
    });
    render(<CodebaseMemoryPanel repoPaths={{ one: 'D:/one' }} />);
    await screen.findByText(key('modules.states.stale'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'display' }));
    fireEvent.click(screen.getByRole('button', { name: key('modules.newExpert') }));
    const [name, id] = screen.getByTestId('codebase-module-draft').querySelectorAll('input');
    expect(id).toHaveValue('display');
    fireEvent.change(name, { target: { value: '显示专家' } });
    fireEvent.click(within(screen.getByTestId('codebase-module-draft')).getByRole('button', { name: 'common.save' }));
    await waitFor(() =>
      expect(api.saveExperts).toHaveBeenCalledExactlyOnceWith({
        repoPath: 'D:/one',
        file: {
          version: 1,
          experts: [
            uiExpert,
            {
              id: 'display',
              name: '显示专家',
              summary: key('modules.summaryDraft'),
              paths: ['app/routine/display_*.c', 'app/routine/display.h'],
            },
          ],
          shared: ['app/task.c'],
        },
      })
    );
  });
});
