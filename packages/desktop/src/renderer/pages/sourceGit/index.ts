/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

export { SourceGitWorkbench, type SourceGitWorkbenchProps } from './SourceGitWorkbench';
export { CompactGitPanel, type CompactGitPanelProps } from './shared';
export {
  consumeSourceGitNavigation,
  getWorkbenchExplorerHost,
  requestSourceGitNavigation,
  resetSourceGitNavStoreForTest,
  setWorkbenchExplorerHost,
  useSourceGitNav,
  type SourceGitNavRequest,
  type SourceGitViewKind,
  type WorkbenchExplorerHostState,
} from './store';
