import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SiderAssistantEntry,
  SiderEmailScanEntry,
  SiderScheduledEntry,
  SiderTerminalEntry,
  SiderTodoEntry,
  SiderToolbar,
} from '@/renderer/components/layout/Sider/SiderNav';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@arco-design/web-react', async (importOriginal) => {
  const ReactModule = await vi.importActual<typeof import('react')>('react');
  return {
    ...(await importOriginal<typeof import('@arco-design/web-react')>()),
    Tooltip: ({ children }: { children?: React.ReactNode }) =>
      ReactModule.createElement(ReactModule.Fragment, null, children),
  };
});

vi.mock('@renderer/components/icons', async () => {
  const ReactModule = await vi.importActual<typeof import('react')>('react');
  const icon = (name: string) =>
    function MockIcon(props: Record<string, unknown>) {
      return ReactModule.createElement('span', { ...props, 'data-mock-icon': name });
    };

  return {
    AlarmClock: icon('AlarmClock'),
    Calendar: icon('Calendar'),
    Ghost: icon('Ghost'),
    ListCheckbox: icon('ListCheckbox'),
    Mail: icon('Mail'),
    Plus: icon('Plus'),
    Terminal: icon('Terminal'),
  };
});

const tooltipProps = {
  className: 'sider-tooltip-popup',
  trigger: 'hover' as const,
  disabled: true,
  unmountOnExit: true,
  popupHoverStay: false,
  popupVisible: false,
  getPopupContainer: () => document.body,
};

const NAV_ENTRIES = [
  ['assistant', SiderAssistantEntry, 'settings.assistants', 'Ghost'],
  ['scheduled', SiderScheduledEntry, 'cron.scheduledTasks', 'AlarmClock'],
  ['todo', SiderTodoEntry, 'todo.title', 'Calendar'],
  ['emailScan', SiderEmailScanEntry, 'todo.emailScan.title', 'Mail'],
  ['terminal', SiderTerminalEntry, 'tools.terminal.title', 'Terminal'],
] as const;

describe('SiderNav compact rows', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it.each(NAV_ENTRIES)(
    'renders compact 32px inactive and active styles for %s across desktop, mobile, and collapsed modes',
    (_name, Entry, labelKey, iconName) => {
      const onClick = vi.fn();
      const { rerender } = render(
        <Entry isMobile={false} isActive={false} collapsed={false} siderTooltipProps={tooltipProps} onClick={onClick} />
      );

      const inactiveRow = screen.getByRole('link', { name: labelKey });
      expect(inactiveRow.className).toContain('h-32px');
      expect(inactiveRow.className).toContain('rd-6px');
      expect(inactiveRow.className).toContain('hover:bg-fill-2');
      expect(inactiveRow.className).toContain('text-t-secondary');
      expect(inactiveRow.querySelector(`[data-mock-icon="${iconName}"]`)).toHaveAttribute('size', '16');

      fireEvent.click(inactiveRow);
      expect(onClick).toHaveBeenCalledTimes(1);

      rerender(
        <Entry isMobile={true} isActive={true} collapsed={false} siderTooltipProps={tooltipProps} onClick={onClick} />
      );
      const mobileActiveRow = screen.getByRole('link', { name: labelKey });
      expect(mobileActiveRow.className).toContain('h-32px');
      expect(mobileActiveRow.className).toContain('bg-active');
      expect(mobileActiveRow.className).toContain('text-t-primary');
      expect(mobileActiveRow.className).toContain('font-500');
      expect(mobileActiveRow.className).not.toContain('sider-action-btn-mobile');

      rerender(
        <Entry isMobile={false} isActive={true} collapsed={true} siderTooltipProps={tooltipProps} onClick={onClick} />
      );
      const collapsedRow = screen.getByRole('link', { name: labelKey });
      expect(collapsedRow.className).toContain('h-32px');
      expect(collapsedRow.className).toContain('bg-active');
      expect(collapsedRow.querySelector(`[data-mock-icon="${iconName}"]`)).toHaveAttribute('size', '16');
      expect(screen.queryByText(labelKey)).not.toBeInTheDocument();
    }
  );

  it('renders the compact new-chat row in expanded, mobile, and collapsed modes', () => {
    const onNewChat = vi.fn();
    const onToggleBatchMode = vi.fn();
    const { rerender } = render(
      <SiderToolbar
        isMobile={true}
        isActive={false}
        isBatchMode={false}
        collapsed={false}
        siderTooltipProps={tooltipProps}
        onNewChat={onNewChat}
        onToggleBatchMode={onToggleBatchMode}
      />
    );

    const row = screen.getByRole('button', { name: 'conversation.welcome.newConversation' });
    expect(row.className).toContain('h-32px');
    expect(row.className).toContain('rd-6px');
    expect(row.className).toContain('hover:bg-fill-2');
    expect(row.className).not.toContain('sider-action-btn-mobile');
    expect(row.querySelector('[data-mock-icon="Plus"]')).toHaveAttribute('size', '16');

    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onNewChat).toHaveBeenCalledTimes(1);

    rerender(
      <SiderToolbar
        isMobile={false}
        isActive={true}
        isBatchMode={true}
        collapsed={true}
        siderTooltipProps={tooltipProps}
        onNewChat={onNewChat}
        onToggleBatchMode={onToggleBatchMode}
      />
    );
    const collapsedRow = screen.getByRole('button', { name: 'conversation.welcome.newConversation' });
    expect(collapsedRow.className).toContain('h-32px');
    expect(collapsedRow.className).toContain('bg-active');
    expect(collapsedRow.className).toContain('text-t-primary');
    expect(collapsedRow.querySelector('[data-mock-icon="Plus"]')).toHaveAttribute('size', '16');
  });
});
