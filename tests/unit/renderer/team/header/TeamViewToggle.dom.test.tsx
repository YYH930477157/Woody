/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const translations: Record<string, string> = {
  'team.view.label': 'View',
  'team.view.overview': 'Overview',
  'team.view.single': 'Member chat',
  'team.view.board': 'Messages',
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => translations[key] ?? options?.defaultValue ?? key,
  }),
}));

import TeamViewToggle from '@/renderer/pages/team/components/TeamViewToggle';
import type { TeamViewMode } from '@/renderer/pages/team/hooks/useTeamViewMode';

describe('TeamViewToggle', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders icon buttons without a visible View text label', () => {
    render(<TeamViewToggle value='overview' onChange={vi.fn()} />);

    const toggle = screen.getByTestId('team-view-toggle');
    expect(toggle).toHaveTextContent('');
    expect(screen.queryByText('View')).not.toBeInTheDocument();
    expect(screen.queryByText('视图')).not.toBeInTheDocument();
  });

  it.each<[TeamViewMode, string]>([
    ['overview', 'Overview'],
    ['single', 'Member chat'],
    ['board', 'Messages'],
  ])('shows a tooltip with the mode label when hovering the %s button', async (mode, label) => {
    const user = userEvent.setup();
    render(<TeamViewToggle value='overview' onChange={vi.fn()} />);

    const button = screen.getByTestId(`team-view-toggle-${mode}`);
    expect(button).toHaveAttribute('aria-label', label);

    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(label);
  });

  it('marks the active mode as pressed and reports mode changes on click', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<TeamViewToggle value='single' onChange={onChange} />);

    expect(screen.getByTestId('team-view-toggle-single')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('team-view-toggle-overview')).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByTestId('team-view-toggle-board'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('board');
  });
});
