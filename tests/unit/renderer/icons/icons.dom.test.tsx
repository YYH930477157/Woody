/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { cleanup, fireEvent, render } from '@testing-library/react';
import { Bot as LucideBot, Star as LucideStar } from 'lucide-react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Icons from '@renderer/components/icons';
import { createIcon } from '@renderer/components/icons/createIcon';

const EXPECTED_ICON_NAMES = [
  'Add',
  'AddUser',
  'AlarmClock',
  'AllApplication',
  'Announcement',
  'Archive',
  'ArrowCircleLeft',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowRightUp',
  'ArrowUp',
  'Attention',
  'BookOpen',
  'Brain',
  'BranchTwo',
  'Browser',
  'Bug',
  'Calendar',
  'CalendarThirty',
  'Cat',
  'Caution',
  'ChartSpline',
  'Check',
  'CheckCorrect',
  'CheckOne',
  'Checklist',
  'Clear',
  'Close',
  'CloseOne',
  'CloseSmall',
  'Command',
  'Comment',
  'Communication',
  'Computer',
  'Config',
  'Connection',
  'Copy',
  'CornerDownRight',
  'Crown',
  'Dashboard',
  'Delete',
  'DeleteFour',
  'DeleteOne',
  'DocDetail',
  'DocSearch',
  'Down',
  'Download',
  'Drag',
  'Earth',
  'Edit',
  'EditOne',
  'EditTwo',
  'ExpandDownOne',
  'ExpandLeft',
  'ExpandRight',
  'Export',
  'FileCode',
  'FileDiff',
  'FileText',
  'Filter',
  'Fire',
  'FoldUpOne',
  'FolderClose',
  'FolderCode',
  'FolderCodeOne',
  'FolderOpen',
  'FolderPlus',
  'FolderUpload',
  'FullScreen',
  'Ghost',
  'GitCommit',
  'GitMerge',
  'Github',
  'HammerAndAnvil',
  'Heartbeat',
  'Help',
  'History',
  'Hourglass',
  'Inbox',
  'Info',
  'Key',
  'Keyboard',
  'Left',
  'Lightning',
  'Link',
  'LinkCloud',
  'LinkOut',
  'ListCheckbox',
  'ListView',
  'Loading',
  'LoadingOne',
  'LoadingTwo',
  'Lock',
  'Login',
  'Magic',
  'MagicHat',
  'Mail',
  'MessageOne',
  'Minus',
  'Moon',
  'MoreOne',
  'Mosaic',
  'Notes',
  'OffScreen',
  'Paperclip',
  'Pause',
  'PauseOne',
  'PeopleMinus',
  'Peoples',
  'Play',
  'PlayOne',
  'Plug',
  'Plus',
  'Power',
  'PreviewClose',
  'PreviewOpen',
  'Pushpin',
  'Puzzle',
  'Quote',
  'Redo',
  'Refresh',
  'Right',
  'RightBar',
  'RightBranchOne',
  'Robot',
  'Save',
  'Search',
  'Send',
  'SendOne',
  'SettingOne',
  'SettingTwo',
  'Shield',
  'ShieldCheck',
  'SlidersVertical',
  'SortTwo',
  'Speed',
  'Square',
  'Star',
  'SunOne',
  'Switch',
  'System',
  'TagIcon',
  'Terminal',
  'TestTube',
  'Time',
  'Timer',
  'Tool',
  'Toolkit',
  'TreeList',
  'Undo',
  'Up',
  'Upload',
  'UploadOne',
  'Usb',
  'User',
  'ViewGridList',
  'ViewList',
  'Workbench',
  'Write',
  'ZoomIn',
  'ZoomOut',
] as const;

afterEach(() => {
  cleanup();
});

describe('createIcon', () => {
  const OutlineIcon = createIcon('SampleBot', LucideBot);
  const FillableIcon = createIcon('SampleStar', LucideStar, { fillable: true });

  it('renders span.i-icon.i-icon-<kebab> wrapping an accessible hidden svg with defaults', () => {
    const { container } = render(<OutlineIcon />);

    const span = container.querySelector('span.i-icon.i-icon-sample-bot');
    expect(span).not.toBeNull();

    const svg = span?.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('width', '1em');
    expect(svg).toHaveAttribute('height', '1em');
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('stroke-width', '2');
    expect(svg).toHaveAttribute('fill', 'none');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
  });

  it('maps size to svg width and height for both numbers and strings', () => {
    const { container, rerender } = render(<OutlineIcon size={18} />);
    let svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('width', '18');
    expect(svg).toHaveAttribute('height', '18');

    rerender(<OutlineIcon size='24px' />);
    svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('width', '24px');
    expect(svg).toHaveAttribute('height', '24px');
  });

  it('maps fill (string or array first entry) to svg stroke color and falls back to currentColor', () => {
    const { container, rerender } = render(<OutlineIcon fill='var(--brand)' />);
    expect(container.querySelector('svg')).toHaveAttribute('stroke', 'var(--brand)');

    rerender(<OutlineIcon fill={['var(--warning)', 'var(--danger)']} />);
    expect(container.querySelector('svg')).toHaveAttribute('stroke', 'var(--warning)');

    rerender(<OutlineIcon fill={[]} />);
    expect(container.querySelector('svg')).toHaveAttribute('stroke', 'currentColor');

    rerender(<OutlineIcon fill='' />);
    expect(container.querySelector('svg')).toHaveAttribute('stroke', 'currentColor');
  });

  it('scales strokeWidth from icon-park 48-unit scale to Lucide 24-unit scale', () => {
    const { container } = render(<OutlineIcon strokeWidth={3} />);
    expect(container.querySelector('svg')).toHaveAttribute('stroke-width', '1.5');
  });

  it('adds i-icon-spin class only when spin is true', () => {
    const { container, rerender } = render(<OutlineIcon />);
    expect(container.querySelector('span.i-icon')).not.toHaveClass('i-icon-spin');

    rerender(<OutlineIcon spin />);
    expect(container.querySelector('span.i-icon')).toHaveClass('i-icon-spin');
  });

  it('forwards className, onClick, data-testid, and other span props while ignoring legacy svg props', () => {
    const handleClick = vi.fn();
    const { getByTestId } = render(
      <OutlineIcon
        className='custom-icon'
        onClick={handleClick}
        data-testid='icon-trigger'
        title='Trigger'
        strokeLinecap='square'
        strokeLinejoin='bevel'
        rtl
      />
    );

    const span = getByTestId('icon-trigger');
    expect(span.tagName).toBe('SPAN');
    expect(span).toHaveClass('i-icon', 'i-icon-sample-bot', 'custom-icon');
    expect(span).toHaveAttribute('title', 'Trigger');
    expect(span).not.toHaveAttribute('rtl');
    expect(span).not.toHaveAttribute('strokeLinecap');
    expect(span).not.toHaveAttribute('strokeLinejoin');

    fireEvent.click(span);
    expect(handleClick).toHaveBeenCalledTimes(1);
  });

  it('forwards ref to the wrapping span element', () => {
    const ref = React.createRef<HTMLSpanElement>();
    const { container } = render(<OutlineIcon ref={ref} />);

    expect(ref.current).toBe(container.querySelector('span.i-icon'));
    expect(ref.current?.tagName).toBe('SPAN');
  });

  it('applies filled svg fill only for fillable icons when theme is filled', () => {
    const { container: fillableFilled } = render(<FillableIcon theme='filled' fill='var(--warning)' />);
    expect(fillableFilled.querySelector('svg')).toHaveAttribute('fill', 'var(--warning)');
    expect(fillableFilled.querySelector('svg')).toHaveAttribute('stroke', 'var(--warning)');

    const { container: fillableOutline } = render(<FillableIcon theme='outline' fill='var(--warning)' />);
    expect(fillableOutline.querySelector('svg')).toHaveAttribute('fill', 'none');

    const { container: fillableTwoTone } = render(<FillableIcon theme='two-tone' fill='var(--warning)' />);
    expect(fillableTwoTone.querySelector('svg')).toHaveAttribute('fill', 'none');

    const { container: nonFillableFilled } = render(<OutlineIcon theme='filled' fill='var(--warning)' />);
    expect(nonFillableFilled.querySelector('svg')).toHaveAttribute('fill', 'none');
    expect(nonFillableFilled.querySelector('svg')).toHaveAttribute('stroke', 'var(--warning)');
  });
});

describe('@renderer/components/icons exports', () => {
  it('exports the exact 162 icon names', () => {
    const exportedNames = Object.keys(Icons).toSorted();
    expect(exportedNames).toEqual([...EXPECTED_ICON_NAMES].toSorted());
    expect(exportedNames).toHaveLength(162);
  });

  it('keeps Crown visibly distinct between filled and outline while keeping non-fillable icons outline', () => {
    const { container: leader } = render(<Icons.Crown theme='filled' fill='var(--warning)' />);
    const { container: member } = render(<Icons.Crown theme='outline' fill='currentColor' />);
    const { container: robotFilled } = render(<Icons.Robot theme='filled' fill='var(--brand)' />);

    expect(leader.querySelector('svg')).toHaveAttribute('fill', 'var(--warning)');
    expect(member.querySelector('svg')).toHaveAttribute('fill', 'none');
    expect(robotFilled.querySelector('svg')).toHaveAttribute('fill', 'none');
  });

  it('renders every exported icon as a span.i-icon containing an svg without throwing', () => {
    for (const [name, IconComponent] of Object.entries(Icons)) {
      const { container, unmount } = render(<IconComponent size={16} strokeWidth={3} />);
      const span = container.querySelector('span.i-icon');
      const svg = span?.querySelector('svg');

      expect(span, `Expected ${name} to render span.i-icon`).not.toBeNull();
      expect(svg, `Expected ${name} to render an svg`).not.toBeNull();
      expect(svg).toHaveAttribute('width', '16');
      expect(svg).toHaveAttribute('height', '16');
      expect(svg).toHaveAttribute('stroke-width', '1.5');
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg).toHaveAttribute('focusable', 'false');

      unmount();
    }
  });
});
