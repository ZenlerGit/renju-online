import { describe, expect, it } from 'vitest';
import { DEFAULT_CREATE_PRESETS, DEFAULT_SITE_CONFIG, normalizeSiteConfig } from '@renju/core';
import { validateSiteConfig } from '../src/site.ts';

describe('建房预设', () => {
  it('旧配置没有预设：补上出厂的；出厂配置能保存', () => {
    const old = structuredClone(DEFAULT_SITE_CONFIG) as unknown as { defaults: Record<string, unknown> };
    delete old.defaults.presets;
    expect(normalizeSiteConfig(old as never).defaults.presets).toEqual(DEFAULT_CREATE_PRESETS);
    const ok = validateSiteConfig(old);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.config.defaults.presets).toEqual(DEFAULT_CREATE_PRESETS);
  });

  it('按后台的顺序保存；一套都不留也能保存', () => {
    const c = structuredClone(DEFAULT_SITE_CONFIG);
    c.defaults.presets = [{ name: ' 慢 ', ruleKey: 'renju', minutes: 30, moveSeconds: 0, incrementSeconds: 0 }, ...c.defaults.presets];
    const ok = validateSiteConfig(c);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.config.defaults.presets.map((p) => p.name)).toEqual(['慢', '无禁快棋', '有禁快棋', '有禁慢棋']);
    c.defaults.presets = [];
    const empty = validateSiteConfig(c);
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.config.defaults.presets).toEqual([]);
  });

  it('规则没启用、名字为空、步时不对的不让保存', () => {
    const bad = (f: (c: typeof DEFAULT_SITE_CONFIG) => void) => {
      const c = structuredClone(DEFAULT_SITE_CONFIG);
      f(c);
      return validateSiteConfig(c);
    };
    expect(bad((c) => (c.rules.find((r) => r.key === 'renju')!.enabled = false)).ok).toBe(false);
    expect(bad((c) => (c.defaults.presets[0]!.name = '  ')).ok).toBe(false);
    expect(bad((c) => (c.defaults.presets[0]!.moveSeconds = 3)).ok).toBe(false);
    expect(bad((c) => (c.defaults.presets[0]!.ruleKey = 'nope')).ok).toBe(false);
  });
});
