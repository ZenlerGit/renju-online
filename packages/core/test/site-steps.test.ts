import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONFIG, normalizeSiteConfig } from '../src/index.ts';

const reverseOf = (c: ReturnType<typeof normalizeSiteConfig>) => c.rules.find((r) => r.key === 'reverse')!;

describe('规则图解的出厂版本', () => {
  it('后台存的旧图解（没有版本号）读入时换成新的出厂图解和说明', () => {
    const rules = DEFAULT_SITE_CONFIG.rules.map((r) => (r.key === 'reverse' ? (({ stepsVersion: _, ...rest }) => ({ ...rest, desc: '旧说明', steps: [{ title: '旧', text: '旧' }] }))(r) : r));
    const c = normalizeSiteConfig({ ...DEFAULT_SITE_CONFIG, rules });
    expect(reverseOf(c).steps[0]!.title).toBe('谁先连成五子谁输');
    expect(reverseOf(c).desc).not.toBe('旧说明');
  });

  it('后台在新版本上改过的图解照常保留', () => {
    const rules = DEFAULT_SITE_CONFIG.rules.map((r) => (r.key === 'reverse' ? { ...r, steps: [{ title: '自定义', text: 'x' }] } : r));
    const c = normalizeSiteConfig({ ...DEFAULT_SITE_CONFIG, rules });
    expect(reverseOf(c).steps[0]!.title).toBe('自定义');
  });
});
