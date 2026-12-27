import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const mockLocalStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
};

const reply = (body: unknown) => ({ ok: true, json: async () => body });

describe('名字：找回和默认名不覆盖', () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', mockLocalStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('本机没名字、有钥匙：从服务器取回真名，不生成默认名', async () => {
    store.set('renju.userId', 'u-real-12345');
    store.set('renju.deviceKey', 'k-real-12345678');
    const fetchMock = vi.fn().mockResolvedValue(reply({ nickname: '老张', avatar: '' }));
    vi.stubGlobal('fetch', fetchMock);

    const { restoreNickname, getNickname, isDefaultNickname } = await import('../src/identity.ts');
    await restoreNickname();

    expect(getNickname()).toBe('老张');
    expect(isDefaultNickname()).toBe(false);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/account/me');
  });

  it('本机只有默认名：服务器有真名就换回真名', async () => {
    store.set('renju.userId', 'u-real-12345');
    store.set('renju.deviceKey', 'k-real-12345678');
    const { getNickname } = await import('../src/identity.ts');
    store.clear();
    store.set('renju.userId', 'u-real-12345');
    store.set('renju.deviceKey', 'k-real-12345678');
    getNickname(); // 生成默认名，并标记为默认
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({ nickname: '老张' })));

    const { restoreNickname, isDefaultNickname, getNickname: read } = await import('../src/identity.ts');
    await restoreNickname();

    expect(read()).toBe('老张');
    expect(isDefaultNickname()).toBe(false);
  });

  it('服务器也只是占位名「棋手」：保留本机默认名', async () => {
    store.set('renju.userId', 'u-new-12345');
    store.set('renju.deviceKey', 'k-new-12345678');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({ nickname: '棋手' })));

    const { restoreNickname, getNickname, isDefaultNickname } = await import('../src/identity.ts');
    await restoreNickname();

    expect(getNickname()).not.toBe('棋手');
    expect(isDefaultNickname()).toBe(true);
  });

  it('默认名同步时带 keepIfNamed；用户自己改的名字不带', async () => {
    store.set('renju.userId', 'u-real-12345');
    store.set('renju.deviceKey', 'k-real-12345678');
    const fetchMock = vi.fn().mockResolvedValue(reply({}));
    vi.stubGlobal('fetch', fetchMock);

    const { getNickname, setNickname, syncProfile } = await import('../src/identity.ts');
    getNickname();
    await syncProfile(getNickname());
    const first = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(first.keepIfNamed).toBe(true);

    setNickname('小李');
    await syncProfile('小李');
    const second = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(second).toEqual({ nickname: '小李', keepIfNamed: false });
  });
});
