import { describe, expect, it } from 'vitest';
import { twoFingerTap } from '../src/twoFingerTap.ts';

const at = (pointerId: number, timeStamp: number, clientX = pointerId * 60, clientY = 100, pointerType = 'touch') => ({ pointerId, timeStamp, clientX, clientY, pointerType, isPrimary: pointerId === 1 });

describe('双指点一下', () => {
  it('两指按下很快松开算一次，连着点每次都算', () => {
    const t = twoFingerTap();
    for (const s of [0, 1000]) {
      t.down(at(1, s));
      t.down(at(2, s + 30));
      t.move(at(1, s + 60, 65, 104));
      expect(t.up(at(1, s + 120))).toBe(false);
      expect(t.up(at(2, s + 140))).toBe(true);
    }
  });
  it('一指点、三指点、按太久、挪动了、被浏览器拿去滚动、鼠标，都不算', () => {
    const run = (n: number, end: number, mid?: (t: ReturnType<typeof twoFingerTap>) => void, type = 'touch') => {
      const t = twoFingerTap();
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      for (const i of ids) t.down(at(i, 0, i * 60, 100, type));
      mid?.(t);
      return ids.map((i) => t.up(at(i, end, i * 60, 100, type))).some(Boolean);
    };
    expect(run(2, 100)).toBe(true);
    expect(run(1, 100)).toBe(false);
    expect(run(3, 100)).toBe(false);
    expect(run(2, 600)).toBe(false);
    expect(run(2, 100, (t) => t.move(at(2, 50, 160)))).toBe(false);
    expect(run(2, 100, (t) => t.cancel())).toBe(false);
    expect(run(2, 100, undefined, 'mouse')).toBe(false);
  });
  it('上一次漏了松开，下一次照样认', () => {
    const t = twoFingerTap();
    t.down(at(1, 0));
    t.down(at(2, 10));
    t.up(at(1, 50));
    t.down(at(1, 900));
    t.down(at(3, 910));
    t.up(at(3, 990));
    expect(t.up(at(1, 1000))).toBe(true);
  });
});
