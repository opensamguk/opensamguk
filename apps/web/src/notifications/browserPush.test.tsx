// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PushSettings } from './BrowserPush';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  setEvents: vi.fn(),
  setDate: vi.fn(),
}));
const push = {
  subscribe: { mutate: api.subscribe },
  unsubscribe: { mutate: api.unsubscribe },
  setEvents: { mutate: api.setEvents },
  setDate: { mutate: api.setDate },
};
const client = { notification: { push } };
const get = { queryOptions: () => ({ queryKey: ['push'], queryFn: api.get }), queryKey: () => ['push'] };
const trpc = { notification: { push: { get } } };
vi.mock('../trpc', () => ({ useTRPC: () => trpc, useTRPCClient: () => client }));
const { BrowserPush } = await import('./BrowserPush');

const ENDPOINT = 'https://push.example/secret';
const HASH = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ENDPOINT))).toString('hex');
const settings = (extra: Partial<PushSettings> = {}): PushSettings => ({
  publicKey: 'AQID',
  events: ['turn.failed'],
  eventOptions: [
    { key: 'turn.failed', name: '예턴 실패' },
    { key: 'troops.lost', name: '병력 전멸' },
  ],
  browsers: [],
  worlds: [],
  ...extra,
});
const mine = { id: 'b1', hash: HASH, createdAt: '2026-12-01T00:00:00Z' };

/** 알림을 받을 수 있는 브라우저를 흉내 낸다. */
function browser(permission: NotificationPermission = 'granted', held = false, key = [1, 2, 3]) {
  const subscription = {
    endpoint: ENDPOINT,
    options: { applicationServerKey: new Uint8Array(key).buffer },
    unsubscribe: vi.fn().mockResolvedValue(true),
    toJSON: () => ({ endpoint: ENDPOINT, expirationTime: null, keys: { p256dh: 'P', auth: 'A' } }),
  };
  const manager = {
    getSubscription: vi.fn().mockResolvedValue(held ? subscription : null),
    subscribe: vi.fn().mockResolvedValue(subscription),
  };
  const registration = { pushManager: manager };
  const register = vi.fn().mockResolvedValue(registration);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', { requestPermission: vi.fn().mockResolvedValue(permission) });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      register,
      ready: Promise.resolve(registration),
      getRegistration: async () => (held ? registration : undefined),
    },
  });
  return { subscription, manager, register };
}
const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BrowserPush />
    </QueryClientProvider>,
  );
beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('브라우저 알림 (AC-INT-32-6)', () => {
  it('서버 열쇠가 없으면 준비 중이라고 보이고 등록 단추를 감춘다', async () => {
    browser();
    api.get.mockResolvedValue(settings({ publicKey: null }));
    show();
    expect(await screen.findByText(/^준비 중입니다/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이 브라우저에서 받기' })).toBeNull();
  });
  it('허락을 받아 등록하고, 종류와 연월을 저장한다', async () => {
    const { manager, register } = browser();
    const after = settings({ browsers: [mine], worlds: [{ id: 'w1', name: '천하', date: null }] });
    api.get.mockResolvedValue(settings());
    for (const save of [api.subscribe, api.setEvents, api.setDate]) save.mockResolvedValue(after);
    show();
    const button = await screen.findByRole('button', { name: '이 브라우저에서 받기' });
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    fireEvent.click(button);
    expect(await screen.findByText('이 브라우저에서 알림을 받습니다.')).toBeTruthy();
    expect(register).toHaveBeenCalledWith('/push-sw.js', { scope: '/' });
    expect(manager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: new Uint8Array([1, 2, 3]),
    });
    expect(api.subscribe).toHaveBeenCalledWith({ endpoint: ENDPOINT, p256dh: 'P', auth: 'A', expiresAt: null });
    expect(document.body.textContent).not.toContain(ENDPOINT);

    fireEvent.click(screen.getByLabelText('병력 전멸'));
    await waitFor(() => expect(api.setEvents).toHaveBeenCalledWith({ events: ['turn.failed', 'troops.lost'] }));
    await screen.findByText('받을 알림을 저장했습니다.');
    fireEvent.change(screen.getByLabelText('년'), { target: { value: '200' } });
    fireEvent.change(screen.getByLabelText('월'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: '이때 알리기' }));
    await waitFor(() => expect(api.setDate).toHaveBeenCalledWith({ worldId: 'w1', date: { year: 200, month: 7 } }));
  });
  it('허락하지 않으면 여는 법을 알리고 서버에 보내지 않는다', async () => {
    browser('denied');
    api.get.mockResolvedValue(settings());
    show();
    const button = await screen.findByRole('button', { name: '이 브라우저에서 받기' });
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    fireEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toContain('허락하지 않았습니다');
    expect(api.subscribe).not.toHaveBeenCalled();
  });
  it('이 브라우저를 끄면 구독도 함께 끊는다', async () => {
    const { subscription } = browser('granted', true);
    api.get.mockResolvedValue(settings({ browsers: [mine] }));
    api.unsubscribe.mockResolvedValue(settings());
    show();
    fireEvent.click(await screen.findByRole('button', { name: '이 브라우저에서 끄기' }));
    await waitFor(() => expect(api.unsubscribe).toHaveBeenCalledWith({ id: 'b1' }));
    expect(subscription.unsubscribe).toHaveBeenCalled();
  });
});

describe('바뀐 서버 열쇠', () => {
  it('옛 열쇠로 등록된 브라우저는 받는다고 하지 않고 새 열쇠로 다시 등록한다', async () => {
    const { subscription, manager } = browser('granted', true, [9, 9, 9]);
    api.get.mockResolvedValue(settings({ browsers: [mine] }));
    api.subscribe.mockResolvedValue(settings({ browsers: [mine] }));
    show();
    const button = await screen.findByRole('button', { name: '이 브라우저에서 받기' });
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    expect(screen.queryByRole('button', { name: '이 브라우저에서 끄기' })).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(api.subscribe).toHaveBeenCalled());
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(manager.subscribe).toHaveBeenCalled();
  });
});

describe('알림 서비스 워커 (AC-INT-32-6)', () => {
  type Handler = (event: object) => void;
  function worker() {
    const handlers: Record<string, Handler> = {};
    const showNotification = vi.fn().mockResolvedValue(undefined);
    const openWindow = vi.fn().mockResolvedValue(null);
    const self = {
      location: { origin: 'https://game.example' },
      addEventListener: (name: string, handler: Handler) => (handlers[name] = handler),
      registration: { showNotification },
      clients: { matchAll: async () => [], openWindow },
    };
    runInNewContext(readFileSync('apps/web/public/push-sw.js', 'utf8'), { self, URL });
    const fire = async (name: string, event: object) => {
      const waits: Promise<unknown>[] = [];
      handlers[name]!({ ...event, waitUntil: (work: Promise<unknown>) => waits.push(work) });
      await Promise.all(waits);
    };
    return { handlers, showNotification, openWindow, fire };
  }
  it('받은 알림을 보이고, 깨진 알림은 제목만 보인다', async () => {
    const { handlers, showNotification, fire } = worker();
    expect(Object.keys(handlers).sort()).toEqual(['notificationclick', 'push']);
    await fire('push', { data: { json: () => ({ title: '천하 공격받음', body: '본문', tag: 't', url: '/w/1' }) } });
    expect(showNotification).toHaveBeenLastCalledWith('천하 공격받음', {
      body: '본문',
      tag: 't',
      data: { url: '/w/1' },
    });
    await fire('push', { data: { json: () => JSON.parse('{') } });
    expect(showNotification.mock.lastCall![0]).toBe('오픈삼국');
  });
  it('누르면 우리 사이트의 주소만 연다', async () => {
    const { openWindow, fire } = worker();
    const click = (url: string) => fire('notificationclick', { notification: { close: () => {}, data: { url } } });
    await click('https://game.example/w/1');
    expect(openWindow).toHaveBeenLastCalledWith('https://game.example/w/1');
    for (const bad of ['https://evil.example/', 'javascript:alert(1)', '']) {
      await click(bad);
      expect(openWindow).toHaveBeenLastCalledWith('https://game.example/lobby');
    }
  });
});
