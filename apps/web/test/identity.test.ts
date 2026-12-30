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
    // 只注册一次
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/account/register')).toHaveLength(1);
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
    expect(body).toEqual({ userId: 'old-user-12345', key: expect.stringMatching(/^[\w-]{32,128}$/) });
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

  it('注册没收到回信，下次带着同样的编号和钥匙再来', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('断网'));
    vi.stubGlobal('fetch', fetchMock);
    const { ensureAccount } = await import('../src/identity.ts');
    expect(await ensureAccount()).toBeNull();
    expect(await ensureAccount()).toBeNull();
    const [a, b] = fetchMock.mock.calls.map((c) => String(c[1].body));
    expect(JSON.parse(a!).userId).toBeTruthy();
    expect(b).toBe(a);
  });

  /** 本机存着 local，服务器说名字是 server */
  const check = async (local: string, server: unknown, during?: (set: (n: string) => void) => void) => {
    store.set('renju.userId', 'user-12345678');
    store.set('renju.deviceKey', 'key-1234567890');
    if (local) store.set('renju.nickname', local);
    const { checkAccount, getNickname, setNickname } = await import('../src/identity.ts');
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => (during?.(setNickname), server)));
    const changed = vi.fn();
    vi.stubGlobal('dispatchEvent', changed);
    await checkAccount();
    return { name: getNickname(), changed: changed.mock.calls.length };
  };
  const says = (nickname: string) => ({ ok: true, json: async () => ({ nickname }) });

  it('名字以服务器上的为准：有就拿回来，没有就是还没起过名', async () => {
    expect(await check('', says('老张'))).toEqual({ name: '老张', changed: 1 });
    vi.resetModules();
    expect(await check('老张', says('老张'))).toEqual({ name: '老张', changed: 0 });
    vi.resetModules();
    expect(await check('老张', says(''))).toEqual({ name: '', changed: 1 });
  });

  it('服务器没答上来、等回信时自己刚起了名，都不动', async () => {
    expect(await check('老张', { ok: false })).toEqual({ name: '老张', changed: 0 });
    vi.resetModules();
    expect(await check('', says(''), (set) => set('小李'))).toEqual({ name: '小李', changed: 0 });
  });

  it('第一次注册时本机已有名字，先存到服务器再核对', async () => {
    store.set('renju.nickname', '老张');
    let saved = '';
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: { body: string }) => {
      if (url.endsWith('/register')) return { ok: true, json: async () => ({ userId: 'user-12345678', key: 'key-1234567890', nickname: '' }) };
      if (url.endsWith('/profile')) saved = (JSON.parse(init!.body) as { nickname: string }).nickname;
      return says(saved);
    });
    vi.stubGlobal('fetch', fetchMock);
    const { checkAccount, getNickname } = await import('../src/identity.ts');
    await checkAccount();
    expect(getNickname()).toBe('老张');
    expect(saved).toBe('老张');
  });
});
