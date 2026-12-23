import { describe, expect, it } from 'vitest';
import { DEFAULT_PICK_PRESETS, fixPickPresets } from '../src/site.ts';

describe('新玩家选游玩方式的两套预设', () => {
  it('没配过用出厂值：安静关掉特效并屏蔽观众聊天，热闹全开', () => {
    expect(fixPickPresets(undefined)).toEqual(DEFAULT_PICK_PRESETS);
    expect(DEFAULT_PICK_PRESETS.quiet.fxMove).toBe(false);
    expect(DEFAULT_PICK_PRESETS.quiet.hideSpecChat).toBe(true);
    expect(DEFAULT_PICK_PRESETS.lively.fxProp).toBe(true);
    expect(DEFAULT_PICK_PRESETS.lively.hideSpecChat).toBe(false);
  });

  it('后台存的开关照存的，没写的项用出厂值，乱的值忽略', () => {
    const out = fixPickPresets({ quiet: { fxMove: true, voice: 'x' }, lively: { danmaku: false } });
    expect(out.quiet.fxMove).toBe(true);
    expect(out.quiet.voice).toBe(false);
    expect(out.lively.danmaku).toBe(false);
    expect(out.lively.fxMove).toBe(true);
  });
});
