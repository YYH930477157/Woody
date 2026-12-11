/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const layoutState = vi.hoisted(() => ({ isMobile: false }));

vi.mock('@/renderer/hooks/context/LayoutContext', () => ({
  useLayoutContext: () => layoutState,
}));

vi.mock('@/renderer/hooks/ui/useResizableSplit', () => ({
  useResizableSplit: () => ({
    splitRatio: 260,
    setSplitRatio: vi.fn(),
    createDragHandle: () => null,
  }),
}));

vi.mock('@/renderer/pages/conversation/hooks/useTitleRename', () => ({
  useTitleRename: () => ({
    editingTitle: false,
    setEditingTitle: vi.fn(),
    titleDraft: '',
    setTitleDraft: vi.fn(),
    renameLoading: false,
    canRenameTitle: false,
    submitTitleRename: vi.fn(async () => undefined),
  }),
}));

vi.mock('@/renderer/pages/conversation/hooks/useWorkspaceCollapse', () => ({
  useWorkspaceCollapse: () => ({
    rightSiderCollapsed: true,
    setRightSiderCollapsed: vi.fn(),
  }),
}));

vi.mock('@/renderer/pages/conversation/Preview', () => ({
  PreviewPanel: () => null,
  usePreviewContext: () => ({ isOpen: false, isMaximized: false }),
}));

vi.mock('@/renderer/components/agent/AgentBadge', () => ({
  AgentLogoIcon: () => <span data-testid='mock-agent-logo' />,
}));

vi.mock('@/renderer/pages/conversation/components/ChatTitleEditor', () => ({
  default: ({ title }: { title?: React.ReactNode }) => <div data-testid='mock-chat-title'>{title}</div>,
}));

vi.mock('@/renderer/pages/terminal/TerminalButton', () => ({
  default: () => <button type='button' data-testid='mock-terminal-btn' />,
}));

vi.mock('@/renderer/pages/cmake/CmakeButton', () => ({
  default: () => <button type='button' data-testid='mock-cmake-btn' />,
}));

vi.mock('@/renderer/pages/conversation/components/ChatLayout/MobileWorkspaceOverlay', () => ({
  default: () => null,
}));

vi.mock('@/renderer/pages/conversation/components/ChatLayout/WorkspacePanelHeader', () => ({
  default: () => null,
}));

import ChatLayout from '@/renderer/pages/conversation/components/ChatLayout';

describe('ChatLayout headerActionsTarget', () => {
  beforeEach(() => {
    layoutState.isMobile = false;
  });

  afterEach(() => {
    cleanup();
    document.getElementById('app-titlebar-actions-slot')?.remove();
    vi.clearAllMocks();
  });

  it('portals terminal, cmake, and headerExtra into headerActionsTarget without desktopHeader', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);

    try {
      const { container } = render(
        <ChatLayout
          title='Project Alpha'
          sider={<div />}
          workspaceEnabled={false}
          headerActionsTarget={target}
          headerExtra={<div data-testid='custom-header-extra'>extra</div>}
        >
          <div data-testid='chat-body'>body</div>
        </ChatLayout>
      );

      expect(container.querySelector('.chat-layout-header')).toBeNull();
      expect(screen.queryByTestId('mock-chat-title')).not.toBeInTheDocument();

      const wrapper = target.firstElementChild as HTMLElement | null;
      expect(wrapper).not.toBeNull();
      expect(wrapper).toHaveClass('flex', 'items-center', 'gap-4px', 'flex-nowrap', 'shrink-0');

      const childTestIds = Array.from(wrapper!.children).map((node) => node.getAttribute('data-testid'));
      expect(childTestIds).toEqual(['mock-terminal-btn', 'mock-cmake-btn', 'custom-header-extra']);
    } finally {
      target.remove();
    }
  });

  it('renders nothing for the desktop header while headerActionsTarget is null', () => {
    const { container } = render(
      <ChatLayout
        title='Project Alpha'
        sider={<div />}
        workspaceEnabled={false}
        headerActionsTarget={null}
        headerExtra={<div data-testid='custom-header-extra'>extra</div>}
      >
        <div data-testid='chat-body'>body</div>
      </ChatLayout>
    );

    expect(container.querySelector('.chat-layout-header')).toBeNull();
    expect(screen.queryByTestId('mock-chat-title')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-terminal-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('custom-header-extra')).not.toBeInTheDocument();
  });

  it('keeps the default desktop header unchanged when headerActionsTarget is omitted', () => {
    const { container } = render(
      <ChatLayout
        title='Ordinary Chat'
        sider={<div />}
        workspaceEnabled={false}
        headerExtra={<div data-testid='custom-header-extra'>extra</div>}
      >
        <div data-testid='chat-body'>body</div>
      </ChatLayout>
    );

    const header = container.querySelector('.chat-layout-header') as HTMLElement | null;
    expect(header).not.toBeNull();
    expect(within(header!).getByTestId('mock-chat-title')).toHaveTextContent('Ordinary Chat');
    expect(within(header!).getByTestId('mock-terminal-btn')).toBeInTheDocument();
    expect(within(header!).getByTestId('mock-cmake-btn')).toBeInTheDocument();
    expect(within(header!).getByTestId('custom-header-extra')).toBeInTheDocument();
  });

  it('keeps the mobileActionsSlot portal path unchanged on mobile even when headerActionsTarget is passed', () => {
    layoutState.isMobile = true;
    const mobileSlot = document.createElement('div');
    mobileSlot.id = 'app-titlebar-actions-slot';
    document.body.appendChild(mobileSlot);
    const desktopTarget = document.createElement('div');
    document.body.appendChild(desktopTarget);

    try {
      const { container } = render(
        <ChatLayout
          title='Mobile Team'
          sider={<div />}
          workspaceEnabled={false}
          headerActionsTarget={desktopTarget}
          headerExtra={<div data-testid='mobile-header-extra'>extra</div>}
        >
          <div data-testid='chat-body'>body</div>
        </ChatLayout>
      );

      expect(container.querySelector('.chat-layout-header')).toBeNull();
      expect(desktopTarget).toBeEmptyDOMElement();
      expect(within(mobileSlot).getByTestId('mobile-header-extra')).toBeInTheDocument();
    } finally {
      desktopTarget.remove();
    }
  });
});
