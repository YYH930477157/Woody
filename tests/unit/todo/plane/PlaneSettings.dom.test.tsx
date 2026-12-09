/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaneConfigView, PlaneConnectionView } from '@/common/types/todo/planeTypes';

const api = vi.hoisted(() => ({
  config: vi.fn(),
  save: vi.fn(),
  test: vi.fn(),
  remove: vi.fn(),
  sync: vi.fn(),
  navigate: vi.fn(),
  desktop: true,
}));

vi.mock('@/common/adapter/ipcBridge', () => ({
  plane: Object.fromEntries(
    (['config', 'save', 'test', 'remove', 'sync'] as const).map((name) => [name, { invoke: api[name] }])
  ),
}));
vi.mock('@/renderer/utils/platform', () => ({
  isElectronDesktop: () => api.desktop,
  resolveExtensionAssetUrl: (value: string) => value,
}));
vi.mock('react-router-dom', () => ({
  useNavigate: () => api.navigate,
  useLocation: () => ({ pathname: '/settings/plane' }),
}));
vi.mock('@/renderer/hooks/system/useExtensionSettingsTabs', () => ({ useExtensionSettingsTabs: () => [] }));
vi.mock('@/renderer/hooks/system/useExtI18n', () => ({
  useExtI18n: () => ({ resolveExtTabName: (tab: { name: string }) => tab.name }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
    i18n: { language: 'zh-CN' },
  }),
}));
vi.mock('@/renderer/pages/settings/components/SettingsPageWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import PlaneSettings from '@/renderer/pages/settings/ToolsSettings/PlaneSettings';
import SettingsSider from '@/renderer/pages/settings/components/SettingsSider';

const key = (suffix: string) => `settings.plane.${suffix}`;

const connection = (overrides: Partial<PlaneConnectionView> = {}): PlaneConnectionView => ({
  id: 'conn_1',
  name: '内网 Plane',
  url: 'https://plane.intranet.test/meter-team/',
  base_url: 'https://plane.intranet.test',
  workspace_slug: 'meter-team',
  has_token: true,
  active: true,
  user: { id: 'u-me', display_name: '测试用户' },
  last_sync_at: new Date(2026, 11, 6, 9, 30).getTime(),
  last_sync_error: null,
  last_sync_count: 4,
  ...overrides,
});

const intranet = connection();
const internet = connection({
  id: 'conn_2',
  name: '外网 Plane',
  url: 'https://plane.internet.test/field-team/',
  base_url: 'https://plane.internet.test',
  workspace_slug: 'field-team',
  active: false,
  last_sync_at: null,
  last_sync_count: null,
});
const view = (connections: PlaneConnectionView[]): PlaneConfigView => ({ connections, encryption_available: true });

const card = (id: string) => screen.getByTestId(`plane-connection-${id}`);

beforeEach(() => {
  vi.resetAllMocks();
  api.desktop = true;
  api.config.mockResolvedValue(view([intranet, internet]));
});
afterEach(cleanup);

describe('Plane settings', () => {
  it('sits in the Application group after website accounts', () => {
    const { container } = render(<SettingsSider />);
    const accounts = container.querySelector('[data-settings-id="website-passwords"]')!;
    const entry = container.querySelector('[data-settings-id="plane"]');
    expect(accounts.nextElementSibling).toBe(entry);
    fireEvent.click(entry!);
    expect(api.navigate).toHaveBeenCalledWith('/settings/plane', { replace: true });
  });

  it('is desktop only', async () => {
    api.desktop = false;
    const { container } = render(<SettingsSider />);
    expect(container.querySelector('[data-settings-id="plane"]')).toBeNull();
    const { getBuiltinSettingsNavItems } = await vi.importActual<
      typeof import('@/renderer/pages/settings/components/SettingsPageWrapper')
    >('@/renderer/pages/settings/components/SettingsPageWrapper');
    expect(getBuiltinSettingsNavItems(false, (value) => value).some((item) => item.id === 'plane')).toBe(false);
    const desktop = getBuiltinSettingsNavItems(true, (value) => value);
    const accounts = desktop.findIndex((item) => item.id === 'website-passwords');
    expect(desktop[accounts + 1]).toMatchObject({ id: 'plane', label: key('title'), path: 'plane' });
  });

  it('lists each connection with its own account, sync status and activation switch', async () => {
    render(<PlaneSettings />);
    await screen.findByText('内网 Plane');
    expect(within(card('conn_1')).getByText(key('activeTag'))).toBeInTheDocument();
    expect(within(card('conn_1')).getByText(/settings\.plane\.account .*测试用户/)).toBeInTheDocument();
    expect(within(card('conn_1')).getByRole('status')).toHaveTextContent(/settings\.plane\.lastSync .*"count":4/);
    expect(within(card('conn_2')).getByText(key('inactiveTag'))).toBeInTheDocument();
    expect(within(card('conn_2')).getByRole('status')).toHaveTextContent(key('inactive'));
    expect(within(card('conn_2')).getByRole('button', { name: key('syncNow') })).toBeDisabled();
  });

  it('activates a connection without touching its token, then syncs it with progress shown', async () => {
    let finishSync: (value: unknown) => void = () => {};
    api.save.mockResolvedValue({ config: view([intranet, { ...internet, active: true }]), id: 'conn_2' });
    api.sync.mockReturnValue(new Promise((resolve) => (finishSync = resolve)));
    render(<PlaneSettings />);
    await screen.findByText('外网 Plane');
    api.config.mockResolvedValue(
      view([intranet, { ...internet, active: true, last_sync_at: Date.now(), last_sync_count: 2 }])
    );
    fireEvent.click(within(card('conn_2')).getByRole('switch'));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        id: 'conn_2',
        name: '外网 Plane',
        url: 'https://plane.internet.test/field-team/',
        active: true,
      })
    );
    await waitFor(() => expect(within(card('conn_2')).getByText(key('activeTag'))).toBeInTheDocument());
    await waitFor(() => expect(api.sync).toHaveBeenCalledWith({ id: 'conn_2' }));
    expect(within(card('conn_2')).getByRole('status')).toHaveTextContent(key('syncing'));
    expect(within(card('conn_2')).getByRole('switch')).toBeDisabled();

    finishSync({ results: [{ id: 'conn_2', name: '外网 Plane', ok: true, count: 2, added: 2, removed: 0 }] });
    await waitFor(() =>
      expect(within(card('conn_2')).getByRole('status')).toHaveTextContent(/settings\.plane\.lastSync .*"count":2/)
    );
    expect(screen.getByText(/settings\.plane\.synced .*外网 Plane/)).toBeInTheDocument();
  });

  it('does not sync a connection that is switched off', async () => {
    api.save.mockResolvedValue({ config: view([{ ...intranet, active: false }, internet]), id: 'conn_1' });
    render(<PlaneSettings />);
    await screen.findByText('内网 Plane');
    fireEvent.click(within(card('conn_1')).getByRole('switch'));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'conn_1', active: false }))
    );
    await waitFor(() => expect(within(card('conn_1')).getByText(key('inactiveTag'))).toBeInTheDocument());
    expect(api.sync).not.toHaveBeenCalled();
  });

  it('adds a connection after testing it', async () => {
    api.config.mockResolvedValue(view([]));
    api.test.mockResolvedValue({
      ok: true,
      user: { id: 'u-me', display_name: '测试用户' },
      workspace_slug: 'meter-team',
      projects: 3,
    });
    api.save.mockResolvedValue({ config: view([intranet]), id: 'conn_1' });
    api.sync.mockResolvedValue({
      results: [{ id: 'conn_1', name: '内网 Plane', ok: true, count: 4, added: 4, removed: 0 }],
    });
    render(<PlaneSettings />);
    await screen.findByText(key('emptyTitle'));

    fireEvent.click(screen.getByRole('button', { name: key('add') }));
    fireEvent.change(await screen.findByLabelText(key('name')), { target: { value: '内网 Plane' } });
    fireEvent.change(screen.getByLabelText(key('url')), {
      target: { value: 'https://plane.intranet.test/meter-team/' },
    });
    const save = screen.getByRole('button', { name: key('save') });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText(key('token')), { target: { value: 'plane_api_secret' } });

    fireEvent.click(screen.getByRole('button', { name: key('test') }));
    expect(await screen.findByText(/settings\.plane\.testOk .*"count":3/)).toBeInTheDocument();
    expect(api.test).toHaveBeenCalledWith({
      url: 'https://plane.intranet.test/meter-team/',
      token: 'plane_api_secret',
    });

    api.config.mockResolvedValue(view([intranet]));
    fireEvent.click(screen.getByRole('button', { name: key('save') }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        name: '内网 Plane',
        url: 'https://plane.intranet.test/meter-team/',
        active: true,
        token: 'plane_api_secret',
      })
    );
    expect(card('conn_1')).toBeInTheDocument();
    await waitFor(() => expect(api.sync).toHaveBeenCalledWith({ id: 'conn_1' }));
    expect(await screen.findByText(/settings\.plane\.synced .*"count":4/)).toBeInTheDocument();
  });

  it('edits a connection with the saved token kept and never shown', async () => {
    api.save.mockResolvedValue({ config: view([{ ...intranet, name: '公司内网' }, internet]), id: 'conn_1' });
    api.sync.mockResolvedValue({ results: [] });
    render(<PlaneSettings />);
    await screen.findByText('内网 Plane');
    fireEvent.click(within(card('conn_1')).getByRole('button', { name: key('edit') }));
    const token = (await screen.findByLabelText(key('token'))) as HTMLInputElement;
    expect(token.value).toBe('');
    expect(token.placeholder).toBe(key('tokenSaved'));
    fireEvent.change(screen.getByLabelText(key('name')), { target: { value: '公司内网' } });
    fireEvent.click(screen.getByRole('button', { name: key('save') }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        id: 'conn_1',
        name: '公司内网',
        url: 'https://plane.intranet.test/meter-team/',
        active: true,
      })
    );
  });

  it('shows why a save failed', async () => {
    api.save.mockRejectedValue(new Error('PLANE_INVALID_URL'));
    render(<PlaneSettings />);
    await screen.findByText('内网 Plane');
    fireEvent.click(within(card('conn_1')).getByRole('button', { name: key('edit') }));
    fireEvent.click(await screen.findByRole('button', { name: key('save') }));
    expect(await screen.findByText('todo.plane.errors.INVALID_URL')).toBeInTheDocument();
  });

  it('syncs one connection and deletes another after confirming', async () => {
    api.sync.mockResolvedValue({
      results: [{ id: 'conn_1', name: '内网 Plane', ok: true, count: 5, added: 1, removed: 0 }],
    });
    api.remove.mockResolvedValue(view([intranet]));
    render(<PlaneSettings />);
    await screen.findByText('内网 Plane');

    fireEvent.click(within(card('conn_1')).getByRole('button', { name: key('syncNow') }));
    await waitFor(() => expect(api.sync).toHaveBeenCalledWith({ id: 'conn_1' }));
    expect(await screen.findByText(/settings\.plane\.synced .*"count":5/)).toBeInTheDocument();

    fireEvent.click(within(card('conn_2')).getByRole('button', { name: key('remove') }));
    const popup = (await screen.findByText(/settings\.plane\.removeTitle .*外网 Plane/)).closest(
      '.arco-popconfirm'
    ) as HTMLElement;
    expect(api.remove).not.toHaveBeenCalled();
    fireEvent.click(within(popup).getByRole('button', { name: key('remove') }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith({ id: 'conn_2' }));
    await waitFor(() => expect(screen.queryByTestId('plane-connection-conn_2')).toBeNull());
  });
});
