import { describe, expect, it } from 'vitest';
import { BAR_STATES, DEFAULT_ROOM_BAR, DEFAULT_SITE_CONFIG, DEFAULT_VIEW_DEFAULTS, fixRoomBar, fixViewDefaults, normalizeSiteConfig } from '../src/index.ts';

describe('房间底栏顺序', () => {
  it('旧配置没有就用出厂顺序', () => {
    expect(normalizeSiteConfig({}).roomBar).toEqual(DEFAULT_ROOM_BAR);
  });
  it('只调顺序：不认识的、这个状态用不了的、重复的去掉，漏掉的补在后面', () => {
    const r = fixRoomBar({ play: ['draw', 'chat', 'draw', 'view', 'nope'], watch: 'x' });
    expect(r.play).toEqual(['draw', 'chat', 'undo', 'resign', 'emote', 'voice', 'hist', 'auto']);
    expect(r.watch).toEqual(DEFAULT_ROOM_BAR.watch);
    for (const st of Object.keys(BAR_STATES) as (keyof typeof BAR_STATES)[]) expect([...r[st]].sort()).toEqual([...DEFAULT_ROOM_BAR[st]].sort());
  });
});

describe('个人设置默认值', () => {
  it('旧配置没有就用出厂值', () => {
    expect(normalizeSiteConfig({ defaults: { ...DEFAULT_SITE_CONFIG.defaults, view: undefined } }).defaults.view).toEqual(DEFAULT_VIEW_DEFAULTS);
  });
  it('只认识的字段、类型对的才留下', () => {
    const v = fixViewDefaults({ skin: 'jade', oneTap: true, danmaku: 'no', extra: 1 });
    expect(v).toEqual({ ...DEFAULT_VIEW_DEFAULTS, skin: 'jade', oneTap: true });
    expect(fixViewDefaults({ skin: 'nope' }).skin).toBe('pine');
  });
});
