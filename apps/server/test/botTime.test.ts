import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONFIG } from '@renju/core';
import { validateSiteConfig } from '../src/site.ts';

describe('困难、大师的一盘总时间', () => {
  it('以前存的配置没有这一项时用默认：困难 3 分钟、大师 15 分钟', () => {
    const c = structuredClone(DEFAULT_SITE_CONFIG) as unknown as { bots: { strength: Record<string, Record<string, unknown>> } };
    delete c.bots.strength[4]!.matchSeconds;
    delete c.bots.strength[5]!.matchSeconds;
    const r = validateSiteConfig(c);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.bots.strength[4].matchSeconds).toBe(180);
      expect(r.config.bots.strength[5].matchSeconds).toBe(900);
    }
  });

  it('0 表示不限；负数或超过 2 小时被拒', () => {
    const ok = structuredClone(DEFAULT_SITE_CONFIG);
    ok.bots.strength[5].matchSeconds = 0;
    expect(validateSiteConfig(ok).ok).toBe(true);
    const bad = structuredClone(DEFAULT_SITE_CONFIG);
    bad.bots.strength[4].matchSeconds = -1;
    expect(validateSiteConfig(bad).ok).toBe(false);
    bad.bots.strength[4].matchSeconds = 7201;
    expect(validateSiteConfig(bad).ok).toBe(false);
  });
});
