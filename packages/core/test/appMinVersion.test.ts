import { describe, expect, it } from 'vitest';
import { normalizeSiteConfig } from '../src/index.ts';

describe('安卓 App 最低版本号', () => {
  it('默认不强制（0）；填了就读出来；负数和小数不认', () => {
    expect(normalizeSiteConfig({}).app.minVersion).toBe(0);
    expect(normalizeSiteConfig({ app: { minVersion: 6 } }).app.minVersion).toBe(6);
    expect(normalizeSiteConfig({ app: { minVersion: -1 } }).app.minVersion).toBe(0);
    expect(normalizeSiteConfig({ app: { minVersion: 6.7 } }).app.minVersion).toBe(6);
  });
});
