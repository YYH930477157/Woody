/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

type BeforeQuitEvent = {
  preventDefault: () => void;
};

type QuitCleanupDeps = {
  confirmQuit?: () => Promise<boolean>;
  /** Electron's `app.relaunch()`, called only once a quit asked for by `quitAndRelaunch` is confirmed. */
  relaunchApp?: () => void;
  onBeforeQuit: (handler: (event: BeforeQuitEvent) => void) => void;
  quitApp: () => void;
  setIsQuitting: (value: boolean) => void;
  markExplicitQuit: () => void;
  destroyTray: () => void;
  disposeCronResumeListener: () => void;
  flushPendingWrites?: () => Promise<void>;
  stopBackend: () => Promise<void>;
  destroyPetWindow: () => Promise<void> | void;
  logInfo: (message: string) => void;
  logWarn: (message: string) => void;
  logError: (message: string, error: unknown) => void;
  timeoutMs?: number;
};

const DEFAULT_QUIT_CLEANUP_TIMEOUT_MS = 10_000;

const confirmedQuitTasks = new Set<() => Promise<void>>();
let relaunchOnConfirmedQuit = false;

/**
 * Quit and start the app again, once the quit is confirmed. Arming Electron's
 * `app.relaunch()` up front would leave it set when the user cancels the quit at the
 * workspace save prompt, and the app would then restart after a later ordinary exit.
 */
export function quitAndRelaunch(app: { quit: () => void }): void {
  relaunchOnConfirmedQuit = true;
  app.quit();
}

/**
 * Run `task` once a quit is confirmed, before the backend stops. A `before-quit` listener runs too early for teardown:
 * the user can still cancel the quit, which would leave the service dead until the next launch.
 */
export function onConfirmedQuit(task: () => Promise<void>): void {
  confirmedQuitTasks.add(task);
}

async function runWithTimeout(
  work: Promise<void>,
  timeoutMs: number,
  logWarn: (message: string) => void
): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeout = new Promise<void>((resolve) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      logWarn('[AionUi] Cleanup timed out after 10s, forcing quit');
      resolve();
    }, timeoutMs);
  });

  await Promise.race([work, timeout]);
  if (!timedOut && timeoutId) {
    clearTimeout(timeoutId);
  }
}

async function runQuitCleanup(deps: QuitCleanupDeps): Promise<void> {
  deps.logInfo('[AionUi] before-quit');
  deps.setIsQuitting(true);
  deps.markExplicitQuit();
  deps.destroyTray();

  const cleanup = async () => {
    deps.disposeCronResumeListener();

    // Destroy the pet windows IMMEDIATELY — the user has quit, so the pet
    // must vanish from screen right away while confirmed quit tasks and
    // backend shutdown run in parallel.
    const petDestroyed = Promise.resolve()
      .then(() => deps.destroyPetWindow())
      .catch(() => {
        /* pet not initialized */
      });

    await Promise.all([
      petDestroyed,
      Promise.allSettled([...confirmedQuitTasks].map((task) => task()))
        // The pending writes can use the backend; stopping it first loses them.
        .then(() => deps.flushPendingWrites?.())
        .then(() => deps.stopBackend().catch((err) => deps.logError('[App] Failed to stop backend:', err))),
    ]);
  };

  await runWithTimeout(cleanup(), deps.timeoutMs ?? DEFAULT_QUIT_CLEANUP_TIMEOUT_MS, deps.logWarn);
}

export function installQuitCleanup(deps: QuitCleanupDeps): void {
  let cleanupStarted = false;
  let cleanupCompleted = false;

  deps.onBeforeQuit((event) => {
    if (cleanupCompleted) {
      return;
    }

    event.preventDefault();
    if (cleanupStarted) {
      return;
    }

    cleanupStarted = true;
    const cancel = (): void => {
      cleanupStarted = false;
      relaunchOnConfirmedQuit = false;
      deps.setIsQuitting(false);
    };
    const finish = (): void => {
      if (relaunchOnConfirmedQuit) {
        relaunchOnConfirmedQuit = false;
        deps.relaunchApp?.();
      }
      void runQuitCleanup(deps).finally(() => {
        cleanupCompleted = true;
        deps.quitApp();
      });
    };
    if (deps.confirmQuit) {
      void deps
        .confirmQuit()
        .then((confirmed) => {
          if (confirmed) finish();
          else cancel();
        })
        .catch((error) => {
          // A rejection cancels the quit on purpose: an unanswered teardown must not discard unsaved work.
          cancel();
          deps.logError('[Workspace] Quit confirmation failed', error);
        });
    } else finish();
  });
}
