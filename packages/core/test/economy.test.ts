import { describe, expect, it } from 'vitest';
import { DEFAULT_ECONOMY_CONFIG, energyAt, normalizeEconomy, packCoins, rechargeBlock } from '../src/index.ts';

const MIN = 60_000;

describe('体力恢复', () => {
  const c = { max: 20, minutes: 10 };
  it('每 10 分钟回 1 点，零头留着，满了停', () => {
    const a = energyAt({ value: 5, at: 0 }, 25 * MIN, c);
    expect(a).toEqual({ value: 7, at: 20 * MIN });
    expect(energyAt(a, 30 * MIN, c).value).toBe(8);
    expect(energyAt({ value: 5, at: 0 }, 1e9, c)).toEqual({ value: 20, at: 1e9 });
  });
  it('买来的超过上限留着，不再恢复；时钟倒退不扣', () => {
    expect(energyAt({ value: 30, at: 0 }, 1e9, c).value).toBe(30);
    expect(energyAt({ value: 3, at: 50 * MIN }, 0, c)).toEqual({ value: 3, at: 50 * MIN });
  });
});

describe('配置', () => {
  it('缺的用默认，不合法的不要', () => {
    expect(normalizeEconomy(undefined)).toEqual(DEFAULT_ECONOMY_CONFIG);
    expect(normalizeEconomy(JSON.parse(JSON.stringify(DEFAULT_ECONOMY_CONFIG)))).toEqual(DEFAULT_ECONOMY_CONFIG);
    const c = normalizeEconomy({ energy: { max: -1, plays: { rank: { cost: 2, back: 9 } } }, shop: [{ id: 'a', slot: 'hat' }, { id: 'b', slot: 'frame', colors: ['red'] }, { id: 'b', slot: 'frame' }], tasks: [{ kind: 'no' }] });
    expect(c.energy.max).toBe(20);
    expect(c.energy.plays.rank).toEqual({ cost: 2, back: 2, coins: 10 });
    expect(c.shop).toMatchObject([{ id: 'b', colors: ['#888888', '#888888'] }]);
    expect(c.tasks).toEqual([]);
  });
  it('比例和未成年人限额', () => {
    expect(packCoins({ id: 'x', yuan: 6, bonus: 60, on: true }, 100)).toBe(660);
    const m = { ...DEFAULT_ECONOMY_CONFIG.minors, on: true };
    expect(rechargeBlock({ ...m, on: false }, null, 648, 0)).toBeNull();
    expect(rechargeBlock(m, null, 1, 0)).toBe('要先完成实名认证');
    expect(rechargeBlock(m, 'child', 1, 0)).toBe('不满 8 岁不能充值');
    expect(rechargeBlock(m, 'young', 50, 150)).toBeNull();
    expect(rechargeBlock(m, 'young', 51, 0)).toContain('50');
    expect(rechargeBlock(m, 'young', 1, 200)).toContain('200');
    expect(rechargeBlock(m, 'adult', 648, 9999)).toBeNull();
  });
});
