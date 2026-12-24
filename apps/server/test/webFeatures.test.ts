import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONFIG, normalizeSiteConfig } from '@renju/core';
import { validateSiteConfig } from '../src/site.ts';

describe('网页功能开关', () => {
  it('旧配置没有这一项：全部按默认打开', () => {
    const { web, ...old } = structuredClone(DEFAULT_SITE_CONFIG);
    void web;
    const n = normalizeSiteConfig(old as never);
    expect(n.web.features).toEqual(DEFAULT_SITE_CONFIG.web.features);
  });
  it('存过已经去掉的开关：读的时候丢掉', () => {
    const c = structuredClone(DEFAULT_SITE_CONFIG) as unknown as { web: { features: Record<string, boolean> } };
    c.web.features.copyCode = false;
    const ok = validateSiteConfig(c);
    expect(ok.ok && 'copyCode' in ok.config.web.features).toBe(false);
  });
  it('后台关掉某个入口能保存；不是布尔值会被拒', () => {
    const c = structuredClone(DEFAULT_SITE_CONFIG);
    c.web.features.study = false;
    const ok = validateSiteConfig(c);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.config.web.features.study).toBe(false);
      expect(ok.config.web.features.learn).toBe(true);
    }
    const bad = structuredClone(DEFAULT_SITE_CONFIG) as unknown as { web: { features: Record<string, unknown> } };
    bad.web.features.study = 'yes';
    expect(validateSiteConfig(bad).ok).toBe(false);
  });
});
