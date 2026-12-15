import { describe, expect, it } from 'vitest';
import { RULE_CHOICES } from '../src/config.ts';
import { RULE_STEPS } from '../src/ruleSteps.ts';
import { DEFAULT_SITE_CONFIG } from '../src/site.ts';
import { Board, BOARD_SIZE } from '../src/board.ts';
import { blackForbidden } from '../src/rules/forbidden.ts';

const inRange = (v: number) => Number.isInteger(v) && v >= -4 && v <= 4;

describe('RULE_STEPS 出厂图解', () => {
  it('每个规则选项都有 2–6 步（反向五子棋是完整玩法介绍，最多 12 步）', () => {
    for (const c of RULE_CHOICES) {
      const steps = RULE_STEPS[c.key];
      expect(steps, c.key).toBeDefined();
      expect(steps!.length, c.key).toBeGreaterThanOrEqual(2);
      expect(steps!.length, c.key).toBeLessThanOrEqual(c.key === 'reverse' ? 12 : 6);
    }
    expect(Object.keys(RULE_STEPS).sort()).toEqual(RULE_CHOICES.map((c) => c.key).sort());
  });

  it('DEFAULT_SITE_CONFIG 用的是这些步骤', () => {
    for (const r of DEFAULT_SITE_CONFIG.rules) expect(r.steps).toBe(RULE_STEPS[r.key]);
  });

  for (const [key, steps] of Object.entries(RULE_STEPS)) {
    it(`${key}：坐标在 -4..4，棋子和打点不重叠`, () => {
      steps.forEach((s, i) => {
        const where = `${key} 第 ${i + 1} 步`;
        expect(s.title.trim(), where).not.toBe('');
        expect(s.text.trim(), where).not.toBe('');
        expect((s.text.match(/\*\*/g) ?? []).length % 2, `${where} 加粗星号成对`).toBe(0);
        const b = s.board;
        if (!b) return;
        const seen = new Set<string>();
        const points: [number, number][] = [...(b.stones ?? []), ...(b.ghosts ?? [])].map((p) => [p[0], p[1]]);
        for (const [x, y] of [...points, ...(b.crosses ?? [])]) {
          expect(inRange(x) && inRange(y), `${where} (${x},${y}) 超出范围`).toBe(true);
        }
        for (const [x, y] of points) {
          const k = `${x},${y}`;
          expect(seen.has(k), `${where} (${k}) 重叠`).toBe(false);
          seen.add(k);
        }
        for (const z of b.zones ?? []) expect(z >= 1 && z <= 4, `${where} 范围框 ${z}`).toBe(true);
        for (const st of b.stones ?? []) expect(st[2] === 'b' || st[2] === 'w', where).toBe(true);
      });
    });
  }

  it('有禁手说明里的红叉确实是黑棋禁手', () => {
    const c = (BOARD_SIZE - 1) / 2;
    for (const [key, steps] of Object.entries(RULE_STEPS)) {
      for (const s of steps) {
        if (!s.board?.crosses?.length) continue;
        const b = new Board();
        for (const [x, y, color] of s.board.stones ?? []) b.place(c + x, c + y, color === 'b' ? 'black' : 'white');
        for (const [x, y] of s.board.crosses) expect(blackForbidden(b, c + x, c + y), `${key}「${s.title}」(${x},${y})`).not.toBeNull();
      }
    }
  });
});
