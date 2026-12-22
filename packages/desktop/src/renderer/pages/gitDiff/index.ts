/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export { GitDiffWorkbench, type GitDiffWorkbenchProps } from './GitDiffWorkbench';
export { CompactGitPanel, type CompactGitPanelProps } from './shared';
export {
  consumeGitDiffNavigation,
  getWorkbenchExplorerHost,
  requestGitDiffNavigation,
  resetGitDiffNavStoreForTest,
  setWorkbenchExplorerHost,
  useGitDiffNav,
  useGitDiffRepo,
  type GitDiffNavRequest,
  type GitDiffViewKind,
  type WorkbenchExplorerHostState,
} from './store';
