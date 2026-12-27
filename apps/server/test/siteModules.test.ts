import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONFIG, type SiteConfig } from '@renju/core';
import { validateSiteConfig } from '../src/site.ts';
import { SITE_MODULES, applySiteModules, diffSiteModules, exportSiteModules, parseSiteModules } from '../src/siteModules.ts';

const base = (): SiteConfig => structuredClone(DEFAULT_SITE_CONFIG);

describe('站点配置按模块导出导入', () => {
  it('每个顶层字段都属于且只属于一个模块', () => {
    const all = SITE_MODULES.flatMap((m) => m.keys);
    expect(new Set(all).size).toBe(all.length);
    for (const k of Object.keys(DEFAULT_SITE_CONFIG)) expect(all).toContain(k);
  });

  it('导出只含所选模块，再解析能通过', () => {
    const file = exportSiteModules(base(), ['duo', 'chat']);
    expect(Object.keys(file.modules)).toEqual(['duo', 'chat']);
    expect(file.modules.duo).toHaveProperty('duo');
    const parsed = parseSiteModules(JSON.parse(JSON.stringify(file)));
    expect(parsed.ok).toBe(true);
  });

  it('拒绝错误格式、未知模块和越界字段', () => {
    expect(parseSiteModules({ format: 'x' }).ok).toBe(false);
    expect(parseSiteModules({ format: 'renju-site-modules', formatVersion: 1, modules: { nope: {} } }).ok).toBe(false);
    expect(parseSiteModules({ format: 'renju-site-modules', formatVersion: 1, modules: { chat: { duo: {} } } }).ok).toBe(false);
  });

  it('差异只标出真的不同的字段', () => {
    const src = base();
    src.duo = { ...src.duo, minutes: src.duo.minutes + 1 } as SiteConfig["duo"];
    const file = exportSiteModules(src, ['duo', 'chat']);
    const diffs = diffSiteModules(base(), file.modules);
    const duo = diffs.find((d) => d.id === 'duo')!;
    const chat = diffs.find((d) => d.id === 'chat')!;
    expect(duo.fields.find((f) => f.key === 'duo')!.changed).toBe(true);
    expect(chat.fields.every((f) => !f.changed)).toBe(true);
  });

  it('只换入勾选的字段，其余保持当前值，结果能通过校验', () => {
    const src = base();
    src.chat = { ...src.chat, voiceGapSeconds: src.chat.voiceGapSeconds + 1 };
    src.duo = { ...src.duo, minutes: src.duo.minutes + 1 } as SiteConfig["duo"];
    const parsed = parseSiteModules(exportSiteModules(src, ['duo', 'chat']));
    if (!parsed.ok) throw new Error(parsed.error);
    const candidate = applySiteModules(base(), parsed.modules, { chat: ['chat'] });
    expect(candidate.chat).toEqual(src.chat);
    expect(candidate.duo).toEqual(base().duo);
    expect(validateSiteConfig(candidate).ok).toBe(true);
  });
});
