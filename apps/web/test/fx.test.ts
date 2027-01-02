import { describe, expect, it } from 'vitest';
import { parseRecipe, parseColor } from '../src/fx/recipe.ts';
import { Sim, sample, FLOATS } from '../src/fx/sim.ts';
import firework from '../src/fx/recipes/firework.json';
import sakura from '../src/fx/recipes/sakura.json';

const seeded = () => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };

describe('配方解析', () => {
  it('自带两份配方能解析', () => {
    expect(parseRecipe(firework).emitters).toHaveLength(2);
    expect(parseRecipe(sakura).blend).toBe('alpha');
  });
  it('数值夹紧、范围自动排序、未知贴图退回圆点', () => {
    const r = parseRecipe({ texture: 'javascript:alert(1)', emitters: [{ count: 99999, life: [5, 1], size: -3 }] });
    expect(r.texture).toBe('dot');
    expect(r.emitters[0]!.count).toBe(400);
    expect(r.emitters[0]!.life).toEqual([1, 5]);
    expect(r.emitters[0]!.size[0]).toBe(0.5);
  });
  it('拒绝坏配方和向前指的 onDeath', () => {
    expect(() => parseRecipe(null)).toThrow();
    expect(() => parseRecipe({ emitters: [] })).toThrow();
    expect(() => parseRecipe({ emitters: [{ onDeath: 0 }] })).toThrow();
  });
  it('颜色解析', () => {
    expect(parseColor('#f00')).toEqual([1, 0, 0]);
    expect(parseColor('red')).toEqual([1, 1, 1]);
  });
  it('曲线插值', () => {
    expect(sample([0, 1, 0], 0.25)).toBeCloseTo(0.5);
    expect(sample([3], 0.9)).toBe(3);
  });
});

describe('粒子更新', () => {
  it('烟花：火箭升到点击处后爆开，最后全部消失', () => {
    const sim = new Sim(parseRecipe(firework), 100, 200, 400, 800, 1, 1000, seeded());
    sim.step(0.01);
    expect(sim.n).toBe(1);
    for (let i = 0; i < 100 && sim.n === 1; i++) sim.step(0.01);
    expect(sim.n).toBe(90);
    const buf = new Float32Array(1000 * FLOATS);
    sim.fill(buf);
    expect(Math.abs(buf[0]! - 100)).toBeLessThan(120);
    for (let i = 0; i < 400; i++) sim.step(0.01);
    expect(sim.n).toBe(0);
    expect(sim.done).toBe(true);
  });
  it('质量档位减少粒子数，容量封顶', () => {
    const a = new Sim(parseRecipe(firework), 0, 0, 100, 100, 0.5, 1000, seeded());
    const b = new Sim(parseRecipe(firework), 0, 0, 100, 100, 1, 30, seeded());
    for (let i = 0; i < 120; i++) { a.step(0.01); b.step(0.01); }
    expect(a.n).toBeLessThan(90);
    expect(b.n).toBeLessThanOrEqual(30);
  });
  it('樱花：持续发射期内粒子增加，期满后落完结束', () => {
    const sim = new Sim(parseRecipe(sakura), 0, 0, 400, 800, 1, 1000, seeded());
    for (let i = 0; i < 100; i++) sim.step(0.05);
    expect(sim.n).toBeGreaterThan(20);
    expect(sim.done).toBe(false);
    for (let i = 0; i < 400; i++) sim.step(0.05);
    expect(sim.done).toBe(true);
  });
});

describe('节日配方', () => {
  it('雪花和彩带能解析，彩带每种颜色一个发射器', async () => {
    const snow = parseRecipe((await import('../src/fx/recipes/snow.json')).default);
    const confetti = parseRecipe((await import('../src/fx/recipes/confetti.json')).default);
    expect(snow.emitters[0]!.origin).toBe('top');
    expect(confetti.texture).toBe('strip');
    expect(confetti.emitters).toHaveLength(5);
    const sim = new Sim(confetti, 100, 300, 400, 800, 1, 1000, seeded());
    sim.step(0.01);
    expect(sim.n).toBe(130);
  });
});
