import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('electron', () => ({ webContents: { fromId: vi.fn() } }));

import { startCdpBridge, type CdpBridgeHandle } from '@process/resources/builtinMcp/cdpBridge';
import {
  createSavedLoginProxy,
  describeSavedLogin,
  describeSavedSites,
  MAX_AGENT_SITES,
  requestSavedLogin,
  SAVED_LOGIN_TOOLS,
  sitesForAgent,
} from '@process/resources/builtinMcp/savedLoginTools';
import type { WebsiteAccount } from '@/common/types/websitePasswords';

const site = 'https://login.test';
type Call = Parameters<typeof createSavedLoginProxy>[0]['call'];

describe('saved-login tools in the browser MCP stream', () => {
  const setup = (
    call: Mock<Call> = vi.fn<Call>(async () => ({
      site,
      account: 'saved' as const,
      result: 'password-submitted' as const,
    }))
  ) => {
    const toClient = vi.fn();
    const toServer = vi.fn();
    return { call, toClient, toServer, proxy: createSavedLoginProxy({ call, toClient, toServer }) };
  };

  it('appends its tools to the first tool list page and passes everything else through unchanged', () => {
    const { proxy, toClient, toServer } = setup();
    const request = '{"jsonrpc":"2.0","id":7,"method":"tools/list","params":{}}';
    proxy.fromClient(request);
    expect(toServer).toHaveBeenCalledWith(request);
    proxy.fromServer('{"jsonrpc":"2.0","id":7,"result":{"tools":[{"name":"navigate_page"}]}}');
    const listed = JSON.parse(toClient.mock.calls[0][0]) as { result: { tools: { name: string }[] } };
    expect(listed.result.tools.map((tool) => tool.name)).toEqual([
      'navigate_page',
      ...SAVED_LOGIN_TOOLS.map((tool) => tool.name),
    ]);
    // Other responses, server requests, notifications and broken lines are untouched.
    for (const line of [
      '{"jsonrpc":"2.0","id":8,"result":{"content":[]}}',
      '{"jsonrpc":"2.0","id":7,"method":"roots/list"}',
      '{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}',
      'not json',
    ])
      proxy.fromServer(line);
    expect(toClient.mock.calls.slice(1).map(([line]) => line)).toEqual([
      '{"jsonrpc":"2.0","id":8,"result":{"content":[]}}',
      '{"jsonrpc":"2.0","id":7,"method":"roots/list"}',
      '{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}',
      'not json',
    ]);
    const paged = '{"jsonrpc":"2.0","id":9,"method":"tools/list","params":{"cursor":"2"}}';
    proxy.fromClient(paged);
    proxy.fromServer('{"jsonrpc":"2.0","id":9,"result":{"tools":[]}}');
    expect(toClient).toHaveBeenLastCalledWith('{"jsonrpc":"2.0","id":9,"result":{"tools":[]}}');
  });

  it('answers its own tool calls and forwards the browser tools', async () => {
    const { proxy, call, toClient, toServer } = setup();
    proxy.fromClient('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"click","arguments":{}}}');
    expect(toServer).toHaveBeenCalledOnce();
    proxy.fromClient('{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"login_with_saved_account"}}');
    await vi.waitFor(() => expect(toClient).toHaveBeenCalledOnce());
    expect(call).toHaveBeenCalledWith('login');
    expect(toServer).toHaveBeenCalledOnce();
    const reply = JSON.parse(toClient.mock.calls[0][0]) as { id: number; result: { content: { text: string }[] } };
    expect(reply.id).toBe(4);
    expect(reply.result.content[0].text).toContain('submitted the login form');
  });

  it('lists the saved sites through the same call', async () => {
    const { proxy, call, toClient, toServer } = setup(
      vi.fn<Call>(async () => ({
        account: 'saved' as const,
        sites: [{ name: '项目任务平台', address: 'https://tasks.example.test' }],
      }))
    );
    proxy.fromClient('{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"list_saved_sites"}}');
    await vi.waitFor(() => expect(toClient).toHaveBeenCalledOnce());
    expect(call).toHaveBeenCalledWith('sites');
    expect(toServer).not.toHaveBeenCalled();
    const text = (JSON.parse(toClient.mock.calls[0][0]) as { result: { content: { text: string }[] } }).result
      .content[0].text;
    expect(text).toContain('- 项目任务平台 — https://tasks.example.test');
    expect(text).toContain('navigate_page');
  });

  it('reports an unreachable Woody as a tool error', async () => {
    const { proxy, toClient } = setup(vi.fn<Call>(async () => Promise.reject(new Error('offline'))));
    proxy.fromClient('{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"saved_login_status"}}');
    await vi.waitFor(() => expect(toClient).toHaveBeenCalledOnce());
    expect(JSON.parse(toClient.mock.calls[0][0])).toMatchObject({ id: 5, result: { isError: true } });
  });

  it('tells the agent what happened and what to do, without any account detail', () => {
    expect(describeSavedLogin('status', { site: null, account: 'none' })).toContain('No page is open');
    expect(describeSavedLogin('login', { site, account: 'none' })).toContain('No account is saved');
    expect(describeSavedLogin('login', { site, account: 'disabled' })).toContain('turned off');
    expect(
      describeSavedLogin('login', { site, account: 'saved', result: 'skipped', reason: 'verification' })
    ).toContain('captcha');
    expect(describeSavedLogin('status', { site, account: 'saved' })).toContain('call login_with_saved_account');
    expect(describeSavedLogin('login', { site, account: 'saved', result: 'username-submitted' })).toContain('username');
  });

  it('groups accounts by site and never shows a username, even inside an imported name', () => {
    const account = (overrides: Partial<WebsiteAccount>): WebsiteAccount => ({
      id: overrides.username ?? 'a',
      name: '',
      origin: 'https://oa.example.test',
      username: 'zhang.san',
      isDefault: false,
      ...overrides,
    });
    const result = sitesForAgent({
      available: true,
      enabled: true,
      accounts: [
        account({ name: 'OA 办公', username: 'zhang.san' }),
        account({ name: 'OA 办公', username: 'li.si' }),
        account({ name: 'tasks.example.test (Zhang.San)', origin: 'https://tasks.example.test' }),
        account({ name: '', origin: 'http://10.0.0.8:8080', username: 'tester' }),
      ],
    });
    expect(result).toEqual({
      account: 'saved',
      sites: [
        { name: '10.0.0.8', address: 'http://10.0.0.8:8080' },
        { name: 'OA 办公', address: 'https://oa.example.test' },
        { name: 'tasks.example.test', address: 'https://tasks.example.test' },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/zhang|li\.si|tester/i);
    expect(sitesForAgent({ available: false, enabled: false, accounts: [] })).toEqual({
      account: 'unavailable',
      sites: [],
    });
    expect(sitesForAgent({ available: true, enabled: true, accounts: [] }).account).toBe('none');
    expect(sitesForAgent({ available: true, enabled: false, accounts: [account({})] }).account).toBe('disabled');
  });

  it('tells the agent how to use the saved sites', () => {
    const sites = [{ name: 'OA', address: 'https://oa.example.test' }];
    expect(describeSavedSites({ account: 'saved', sites })).toContain('login_with_saved_account');
    expect(describeSavedSites({ account: 'disabled', sites })).toContain('ask the user to sign in');
    expect(describeSavedSites({ account: 'none', sites: [] })).toContain('Settings → Website accounts');
    expect(describeSavedSites({ account: 'unavailable', sites: [] })).toContain('locked');
    const many = Array.from({ length: MAX_AGENT_SITES + 3 }, (_, index) => ({
      name: `site ${index}`,
      address: `https://s${index}.example.test`,
    }));
    const text = describeSavedSites({ account: 'saved', sites: many });
    expect(text).toContain('(3 more not shown)');
    expect(text.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(MAX_AGENT_SITES);
  });

  it('asks the bridge with the token in a header', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ site, account: 'none' })));
    expect(await requestSavedLogin('http://127.0.0.1:9', 'secret', 'status', fetchImpl)).toEqual({
      site,
      account: 'none',
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('http://127.0.0.1:9/woody/saved-login');
    expect(init.headers).toMatchObject({ authorization: 'Bearer secret' });
    await expect(
      requestSavedLogin('http://127.0.0.1:9', 'secret', 'login', async () => new Response('', { status: 403 }))
    ).rejects.toThrow('403');
  });
});

describe('saved-login route on the CDP bridge', () => {
  let bridge: CdpBridgeHandle | undefined;
  afterEach(async () => {
    await bridge?.close();
    bridge = undefined;
  });

  it('requires the token and a known action, and returns only the handler result', async () => {
    const savedLogin = vi.fn(async (action: string) => ({ site, account: 'saved', action }));
    bridge = await startCdpBridge({ savedLogin });
    const url = `http://127.0.0.1:${bridge.port}/woody/saved-login`;
    const post = (body: unknown, token = bridge!.token) =>
      fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    expect((await post({ action: 'login' }, 'wrong')).status).toBe(403);
    expect((await fetch(url)).status).toBe(403);
    expect((await post({ action: 'steal' })).status).toBe(400);
    expect(savedLogin).not.toHaveBeenCalled();
    const response = await post({ action: 'status' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ site, account: 'saved', action: 'status' });
    expect(await (await post({ action: 'sites' })).json()).toMatchObject({ action: 'sites' });
  });

  it('is absent when no handler was given', async () => {
    bridge = await startCdpBridge();
    expect((await fetch(`http://127.0.0.1:${bridge.port}/woody/saved-login`, { method: 'POST' })).status).toBe(404);
  });
});
