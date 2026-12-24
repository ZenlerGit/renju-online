import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const mockLocalStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
};

describe('identity account helpers', () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', mockLocalStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('ensureAccount registers once and persists userId and deviceKey', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ userId: 'u-server-12345', key: 'k-secret-12345678' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { ensureAccount, getDeviceKey, getUserId, authHeaders } = await import('../src/identity.ts');
    const key1 = await ensureAccount();
    const key2 = await ensureAccount();

    expect(key1).toBe('k-secret-12345678');
    expect(key2).toBe('k-secret-12345678');
    expect(getDeviceKey()).toBe('k-secret-12345678');
    expect(getUserId()).toBe('u-server-12345');
    expect(authHeaders()).toEqual({
      'x-user-id': 'u-server-12345',
      'x-device-key': 'k-secret-12345678',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ensureAccount(true) 带着本机编号重新注册，以服务端给的编号为准', async () => {
    store.set('renju.userId', 'old-user-12345');
    store.set('renju.deviceKey', 'old-key-12345678');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ userId: 'new-user-67890', key: 'new-key-87654321' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const { ensureAccount, getDeviceKey, getUserId } = await import('../src/identity.ts');
    const key = await ensureAccount(true);

    expect(key).toBe('new-key-87654321');
    expect(getUserId()).toBe('new-user-67890');
    expect(getDeviceKey()).toBe('new-key-87654321');
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({ userId: 'old-user-12345' });
  });

  it('syncProfile posts nickname and avatar when deviceKey exists', async () => {
    store.set('renju.userId', 'user-12345678');
    store.set('renju.deviceKey', 'key-1234567890');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);

    const { syncProfile } = await import('../src/identity.ts');
    await syncProfile('测试棋手', 'fox');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/account/profile');
    expect(init.headers['x-user-id']).toBe('user-12345678');
    expect(init.headers['x-device-key']).toBe('key-1234567890');
    expect(JSON.parse(String(init.body))).toEqual({ nickname: '测试棋手', avatar: 'fox' });
  });
});
