import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_CONFIG, normalizeSiteConfig } from '@renju/core';
import { deviceBansOn, toggleDeviceBans } from '../src/studyBans.ts';

describe('复盘推演的禁点开关', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
  });

  it('后台默认关，旧配置里没有这一项也是关', () => {
    expect(DEFAULT_SITE_CONFIG.web.features.studyBans).toBe(false);
    expect(normalizeSiteConfig({ web: { features: { study: true } } }).web.features.studyBans).toBe(false);
  });

  it('设备默认关，输一次暗号开、再输一次关', () => {
    expect(deviceBansOn()).toBe(false);
    expect(toggleDeviceBans()).toBe(true);
    expect(deviceBansOn()).toBe(true);
    expect(toggleDeviceBans()).toBe(false);
    expect(deviceBansOn()).toBe(false);
  });
});
