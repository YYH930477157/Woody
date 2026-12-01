/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { installQuitCleanup, onConfirmedQuit } from '@/process/startup/quitCleanup';

type BeforeQuitEvent = {
  preventDefault: () => void;
};

const flushMicrotasks = async () => {
  await new Promise<void>((resolve) => setImmediate(resolve));
};

describe('installQuitCleanup', () => {
  it('finishes pending writes before stopping the backend they use', async () => {
    let beforeQuitHandler: ((event: BeforeQuitEvent) => void) | undefined;
    let finishWrite: (() => void) | undefined;
    const pendingWrite = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });
    const stopBackend = vi.fn().mockResolvedValue(undefined);
    const quitApp = vi.fn();
    installQuitCleanup({
      onBeforeQuit: (handler) => {
        beforeQuitHandler = handler;
      },
      quitApp,
      setIsQuitting: vi.fn(),
      markExplicitQuit: vi.fn(),
      destroyTray: vi.fn(),
      disposeCronResumeListener: vi.fn(),
      flushPendingWrites: () => pendingWrite,
      stopBackend,
      destroyPetWindow: vi.fn(),
      logInfo: vi.fn(),
      logWarn: vi.fn(),
      logError: vi.fn(),
    });
    beforeQuitHandler?.({ preventDefault: vi.fn() });
    await flushMicrotasks();
    expect(stopBackend).not.toHaveBeenCalled();
    finishWrite?.();
    await flushMicrotasks();
    expect(stopBackend).toHaveBeenCalledTimes(1);
    expect(quitApp).toHaveBeenCalledTimes(1);
  });
  it('keeps the backend and window alive when workspace save confirmation is cancelled', async () => {
    let handler: ((event: BeforeQuitEvent) => void) | undefined;
    const stopBackend = vi.fn(async () => {});
    const quitApp = vi.fn();
    const setIsQuitting = vi.fn();
    installQuitCleanup({
      onBeforeQuit: (value) => {
        handler = value;
      },
      confirmQuit: async () => false,
      stopBackend,
      quitApp,
      setIsQuitting,
      markExplicitQuit: vi.fn(),
      destroyTray: vi.fn(),
      disposeCronResumeListener: vi.fn(),
      destroyPetWindow: vi.fn(),
      logInfo: vi.fn(),
      logWarn: vi.fn(),
      logError: vi.fn(),
    });
    handler?.({ preventDefault: vi.fn() });
    await flushMicrotasks();
    expect(stopBackend).not.toHaveBeenCalled();
    expect(quitApp).not.toHaveBeenCalled();
    expect(setIsQuitting).toHaveBeenCalledWith(false);
  });
  it('prevents the first quit until cleanup finishes, then requests quit again', async () => {
    const calls: string[] = [];
    let beforeQuitHandler: ((event: BeforeQuitEvent) => void) | undefined;
    let resolveStopBackend: (() => void) | undefined;

    const quitApp = vi.fn(() => calls.push('quit-app'));
    const stopBackend = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          calls.push('stop-backend-start');
          resolveStopBackend = resolve;
        })
    );

    installQuitCleanup({
      onBeforeQuit: (handler) => {
        beforeQuitHandler = handler;
      },
      quitApp,
      setIsQuitting: (value) => calls.push(`set-quitting:${value}`),
      markExplicitQuit: () => calls.push('mark-explicit-quit'),
      destroyTray: () => calls.push('destroy-tray'),
      disposeCronResumeListener: () => calls.push('dispose-cron'),
      stopBackend,
      destroyPetWindow: () => calls.push('destroy-pet'),
      logInfo: vi.fn(),
      logWarn: vi.fn(),
      logError: vi.fn(),
    });

    const preventDefault = vi.fn();
    beforeQuitHandler?.({ preventDefault });
    await flushMicrotasks();

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(quitApp).not.toHaveBeenCalled();
    // The pet windows are destroyed in the same microtask batch the backend
    // shutdown STARTS — critically before it finishes (see the regression
    // test below), which is what keeps the pet from lingering on screen.
    expect(calls).toEqual([
      'set-quitting:true',
      'mark-explicit-quit',
      'destroy-tray',
      'dispose-cron',
      'destroy-pet',
      'stop-backend-start',
    ]);

    resolveStopBackend?.();
    await flushMicrotasks();

    expect(quitApp).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      'set-quitting:true',
      'mark-explicit-quit',
      'destroy-tray',
      'dispose-cron',
      'destroy-pet',
      'stop-backend-start',
      'quit-app',
    ]);
  });

  const installForTask = (confirmQuit: () => Promise<boolean>) => {
    let beforeQuitHandler: ((event: BeforeQuitEvent) => void) | undefined;
    installQuitCleanup({
      onBeforeQuit: (handler) => {
        beforeQuitHandler = handler;
      },
      confirmQuit,
      quitApp: vi.fn(),
      setIsQuitting: vi.fn(),
      markExplicitQuit: vi.fn(),
      destroyTray: vi.fn(),
      disposeCronResumeListener: vi.fn(),
      stopBackend: vi.fn(async () => {}),
      destroyPetWindow: vi.fn(),
      logInfo: vi.fn(),
      logWarn: vi.fn(),
      logError: vi.fn(),
    });
    return () => beforeQuitHandler?.({ preventDefault: vi.fn() });
  };

  it('leaves services running when the user cancels the quit', async () => {
    const task = vi.fn(async () => {});
    onConfirmedQuit(task);

    installForTask(async () => false)();
    await flushMicrotasks();

    expect(task).not.toHaveBeenCalled();
  });

  it('stops services once the quit is confirmed', async () => {
    const task = vi.fn(async () => {});
    onConfirmedQuit(task);

    installForTask(async () => true)();
    await flushMicrotasks();

    expect(task).toHaveBeenCalledOnce();
  });

  it('destroys the pet windows without waiting for the backend shutdown to finish', async () => {
    // Regression guard: the pet used to stay on screen for the whole backend
    // teardown (up to seconds of graceful SIGTERM) because destroyPetWindow
    // was awaited AFTER stopBackend. They must now run in parallel.
    let beforeQuitHandler: ((event: BeforeQuitEvent) => void) | undefined;
    const destroyPetWindow = vi.fn();
    // Backend shutdown that never resolves — cleanup only completes via the
    // overall timeout, yet the pet must already be gone.
    const stopBackend = vi.fn(() => new Promise<void>(() => {}));

    installQuitCleanup({
      onBeforeQuit: (handler) => {
        beforeQuitHandler = handler;
      },
      quitApp: vi.fn(),
      setIsQuitting: vi.fn(),
      markExplicitQuit: vi.fn(),
      destroyTray: vi.fn(),
      disposeCronResumeListener: vi.fn(),
      stopBackend,
      destroyPetWindow,
      logInfo: vi.fn(),
      logWarn: vi.fn(),
      logError: vi.fn(),
      timeoutMs: 50,
    });

    beforeQuitHandler?.({ preventDefault: vi.fn() });
    await flushMicrotasks();

    expect(destroyPetWindow).toHaveBeenCalledTimes(1);
  });

  it('allows the second before-quit after cleanup has completed', async () => {
    let beforeQuitHandler: ((event: BeforeQuitEvent) => void) | undefined;

    installQuitCleanup({
      onBeforeQuit: (handler) => {
        beforeQuitHandler = handler;
      },
      quitApp: vi.fn(),
      setIsQuitting: vi.fn(),
      markExplicitQuit: vi.fn(),
      destroyTray: vi.fn(),
      disposeCronResumeListener: vi.fn(),
      stopBackend: async () => {},
      destroyPetWindow: vi.fn(),
      logInfo: vi.fn(),
      logWarn: vi.fn(),
      logError: vi.fn(),
    });

    beforeQuitHandler?.({ preventDefault: vi.fn() });
    await flushMicrotasks();

    const preventDefault = vi.fn();
    beforeQuitHandler?.({ preventDefault });

    expect(preventDefault).not.toHaveBeenCalled();
  });

  it('still quits when the backend shutdown fails', async () => {
    // A rejected stopBackend must be logged, not propagated: the quit flow
    // has to finish regardless, or the app would refuse to exit.
    let beforeQuitHandler: ((event: BeforeQuitEvent) => void) | undefined;
    const logError = vi.fn();
    const quitApp = vi.fn();
    const failure = new Error('backend already dead');

    installQuitCleanup({
      onBeforeQuit: (handler) => {
        beforeQuitHandler = handler;
      },
      quitApp,
      setIsQuitting: vi.fn(),
      markExplicitQuit: vi.fn(),
      destroyTray: vi.fn(),
      disposeCronResumeListener: vi.fn(),
      stopBackend: () => Promise.reject(failure),
      destroyPetWindow: vi.fn(),
      logInfo: vi.fn(),
      logWarn: vi.fn(),
      logError,
    });

    beforeQuitHandler?.({ preventDefault: vi.fn() });
    await flushMicrotasks();

    expect(logError).toHaveBeenCalledWith('[App] Failed to stop backend:', failure);
    expect(quitApp).toHaveBeenCalledTimes(1);
  });

  it('still quits when the pet window was never initialized', async () => {
    // destroyPetWindow rejects when the pet never started (no window to
    // destroy). That must not block the quit flow.
    let beforeQuitHandler: ((event: BeforeQuitEvent) => void) | undefined;
    const quitApp = vi.fn();

    installQuitCleanup({
      onBeforeQuit: (handler) => {
        beforeQuitHandler = handler;
      },
      quitApp,
      setIsQuitting: vi.fn(),
      markExplicitQuit: vi.fn(),
      destroyTray: vi.fn(),
      disposeCronResumeListener: vi.fn(),
      stopBackend: async () => {},
      destroyPetWindow: () => Promise.reject(new Error('pet not initialized')),
      logInfo: vi.fn(),
      logWarn: vi.fn(),
      logError: vi.fn(),
    });

    beforeQuitHandler?.({ preventDefault: vi.fn() });
    await flushMicrotasks();

    expect(quitApp).toHaveBeenCalledTimes(1);
  });
});
