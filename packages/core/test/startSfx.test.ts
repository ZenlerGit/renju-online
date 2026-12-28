import { describe, expect, it } from 'vitest';
import { DEFAULT_START_SFX, START_SFX_SETS, fixStartSfx } from '../src/site.ts';

describe('开局音效配置', () => {
  it('没写或写错的回到默认：开着、木鱼', () => {
    expect(fixStartSfx(undefined)).toEqual(DEFAULT_START_SFX);
    expect(fixStartSfx({ on: 'yes', set: 'boom' })).toEqual(DEFAULT_START_SFX);
  });
  it('可以关掉，可以换成任一套', () => {
    expect(fixStartSfx({ on: false, set: 'bell' })).toEqual({ on: false, set: 'bell' });
    for (const k of Object.keys(START_SFX_SETS)) expect(fixStartSfx({ on: true, set: k }).set).toBe(k);
  });
  it('至少四套，每套有名字', () => {
    expect(Object.keys(START_SFX_SETS).length).toBeGreaterThanOrEqual(4);
    for (const v of Object.values(START_SFX_SETS)) expect(v.length).toBeGreaterThan(0);
  });
});
