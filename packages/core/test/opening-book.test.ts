import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyOpening, autoOpeningAction, createOpening, hasSymmetricPair, openingDone, openingStep, type OpeningState } from '../src/opening.ts';
import { bookCodeOf, bookOpeningAction, countPoints, countsText, lookupOpeningBook, parseOpeningBook, pointText, type BookOpening, type BookVariant } from '../src/opening-book.ts';
import { matchOpeningLabel, STANDARD_OPENING_LABELS } from '../src/openings-label.ts';
import { normalizeSiteConfig } from '../src/site.ts';
import type { Point, Stone } from '../src/board.ts';
import type { TeamId } from '../src/config.ts';

const book = parseOpeningBook(JSON.parse(readFileSync(new URL('../../../apps/web/public/opening-book/sxg-v1.json', import.meta.url), 'utf8')));

const T8: ((x: number, y: number) => [number, number])[] = [
  (x, y) => [x, y], (x, y) => [-y, x], (x, y) => [-x, -y], (x, y) => [y, -x],
  (x, y) => [-x, y], (x, y) => [x, -y], (x, y) => [y, x], (x, y) => [-y, -x],
];
/** 书里的子（相对黑 1）按第 t 种变换摆到 (ox, oy) */
const place = (stones: [number, number][], t: number, ox = 7, oy = 7) => stones.map(([x, y], i) => {
  const [tx, ty] = T8[t]!(x, y);
  return { x: ox + tx, y: oy + ty, stone: (i % 2 === 0 ? 'black' : 'white') as Stone };
});
const four = (o: BookOpening, v: BookVariant): [number, number][] => [...o.stones, v.w4];
/** 机器人：开局阶段按书走，书帮不上用原来的自动操作 */
const botAction = (s: OpeningState, strict = true, rand: () => number = () => 0.3) => bookOpeningAction(s, 'renju', { book, strict, rand }) ?? autoOpeningAction(s, rand)!;
const step = (s: OpeningState) => openingStep(s)!;
const blackScore = (s: OpeningState): number | undefined => {
  const hit = lookupOpeningBook(book, s.moves.map((m, i) => ({ ...m, stone: i % 2 === 0 ? 'black' : 'white' })));
  return hit?.point ? { win: 1, balance: 0.5, lose: 0, unknown: 0.5 }[hit.point.verdict] : undefined;
};

describe('开局知识库', () => {
  it('26 开局、249 变例、2418 打点', () => {
    expect(book.openings).toHaveLength(26);
    expect(book.openings.reduce((n, o) => n + o.variants.length, 0)).toBe(249);
    expect(book.openings.reduce((n, o) => n + o.variants.reduce((m, v) => m + v.points.length, 0), 0)).toBe(2418);
  });

  it('26 种标准开局名和书里的开局一一对应', () => {
    for (const o of book.openings) {
      const label = matchOpeningLabel(place(o.stones, 0), STANDARD_OPENING_LABELS);
      expect(label && bookCodeOf(label.id)).toBe(o.code);
    }
  });

  it('每个变例、每个打点在 8 种旋转镜像（再平移）下都查得回来', () => {
    let checks = 0;
    for (const o of book.openings) {
      for (const v of o.variants) {
        for (let t = 0; t < 8; t++) {
          const ox = 5 + (t % 3), oy = 6 + (t % 2);
          const moves = place(four(o, v), t, ox, oy);
          expect(lookupOpeningBook(book, moves.slice(0, 3))?.opening.code).toBe(o.code);
          const hit4 = lookupOpeningBook(book, moves);
          expect(hit4?.variant?.name).toBe(v.name);
          for (const p of v.points) {
            const q = place([[0, 0], [p.x, p.y]], t, ox, oy)[1]!;
            const hit = lookupOpeningBook(book, [...moves, { x: q.x, y: q.y, stone: 'black' }]);
            expect(hit?.point?.verdict).toBe(p.verdict);
            checks++;
          }
        }
      }
    }
    expect(checks).toBe(2418 * 8);
  });

  it('不是标准开局、第 5 手不在书里', () => {
    expect(lookupOpeningBook(book, [{ x: 7, y: 7, stone: 'black' }, { x: 7, y: 6, stone: 'white' }, { x: 12, y: 12, stone: 'black' }])).toBeNull();
    const o = book.openings[0]!, v = o.variants[0]!;
    const hit = lookupOpeningBook(book, [...place(four(o, v), 0), { x: 0, y: 0, stone: 'black' }]);
    expect(hit?.variant?.name).toBe(v.name);
    expect(hit?.offBook).toBe(true);
  });

  it('统计和文字', () => {
    const v = book.openings.find((o) => o.name === '寒星')!.variants.find((x) => x.name === '寒期')!;
    const c = countPoints(v.points);
    expect([c.total, c.win, c.balance, c.lose]).toEqual([16, 7, 1, 8]);
    expect(countsText(c)).toBe('黑胜 7 · 平衡 1 · 黑败 8');
    expect(pointText({ x: 0, y: 0, rank: 3, verdict: 'lose', uncertain: true, prime: true })).toBe('第 3′ 打 · 黑败（存疑）');
  });
});

describe('后台「显示知识库」', () => {
  it('旧配置升级后标准开局默认打开，已经关掉的不再打开', () => {
    const old = STANDARD_OPENING_LABELS.map(({ book: _b, ...x }) => x);
    expect(normalizeSiteConfig({ openingLabels: old, openingLabelsVersion: 3 }).openingLabels.every((l) => l.book)).toBe(true);
    expect(normalizeSiteConfig({ openingLabels: old, openingLabelsVersion: 4 }).openingLabels.some((l) => l.book)).toBe(false);
  });
});

describe('机器人按书走开局', () => {
  const firstTeam: TeamId = 0;

  it('RIF：打两个书里最好的点，白方挑对黑最差的', () => {
    let s = createOpening('rif', firstTeam);
    s = applyOpening(s, step(s).team, botAction(s));
    expect(lookupOpeningBook(book, s.moves.map((m, i) => ({ ...m, stone: i % 2 === 0 ? 'black' : 'white' })))).not.toBeNull();
    while (step(s).kind !== 'offer') s = applyOpening(s, step(s).team, botAction(s));
    const offer = botAction(s);
    expect(offer.type).toBe('offer');
    const pts = (offer as { points: Point[] }).points;
    expect(pts).toHaveLength(2);
    expect(hasSymmetricPair(s.moves, pts)).toBe(false);
    s = applyOpening(s, step(s).team, offer);
    const scores = pts.map((p) => blackScore({ ...s, moves: [...s.moves, p] }) ?? 0.5);
    const pick = botAction(s);
    s = applyOpening(s, step(s).team, pick);
    expect(openingDone(s)).toBe(true);
    expect(blackScore(s) ?? 0.5).toBe(Math.min(...scores));
  });

  it('交换：执黑占优就选黑，吃亏就换成白', () => {
    // 花月 d4：RIF 下黑方很强，选色的一方应该拿黑
    const huayue = book.openings.find((o) => o.code === 'd4')!;
    const rif: OpeningState = { ...createOpening('rif', 0), moves: place(huayue.stones, 0).map(({ x, y }) => ({ x, y })), stage: 'color', decider: 1, afterColor: 'place4' };
    expect(botAction(rif)).toEqual({ type: 'color', stone: 'black' });
    // 游星 d13：黑方差，选色的一方应该拿白
    const youxing = book.openings.find((o) => o.code === 'd13')!;
    const bad: OpeningState = { ...rif, moves: place(youxing.stones, 0).map(({ x, y }) => ({ x, y })) };
    expect(botAction(bad)).toEqual({ type: 'color', stone: 'white' });
  });

  it('山口：摆开局同时声明打点数，整局能走完', () => {
    for (const id of ['yamaguchi', 'soosorv8', 'rif', 'taraguchi10'] as const) {
      for (const strict of [true, false]) {
        let s = createOpening(id, 0);
        let seed = 1;
        const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
        for (let i = 0; i < 20 && !openingDone(s); i++) s = applyOpening(s, step(s).team, botAction(s, strict, rand));
        expect(openingDone(s)).toBe(true);
      }
    }
  });

  it('无禁手不用书', () => {
    const s = createOpening('rif', 0);
    expect(bookOpeningAction(s, 'freestyle', { book, strict: true })).toBeNull();
  });

  it('塔拉山口 10：白 4 后 9×9 无平衡点且 10 打内全黑优时先让白交给对方下黑 5，对方下完黑 5 再换回', () => {
    // 疏星 → 疏遇（14 个打点全部黑胜，无平衡点）
    const shuxing = book.openings.find((o) => o.code === 'd3')!;
    const shuyu = shuxing.variants.find((v) => v.name === '疏遇')!;
    const moves4 = place(four(shuxing, shuyu), 0).map(({ x, y }) => ({ x, y }));
    const beforeM5: OpeningState = {
      ...createOpening('taraguchi10', 0),
      blackTeam: 0,
      moves: moves4,
      stage: 'color',
      decider: 1,
      afterColor: 'tara',
    };
    expect(botAction(beforeM5, true)).toEqual({ type: 'color', stone: 'white' });

    // 对方被迫下出疏遇里的一个黑胜第 5 手后，轮到我方选色：应换回执黑保住优势
    const m5 = place([[0, 0], [shuyu.points[0]!.x, shuyu.points[0]!.y]], 0)[1]!;
    const afterM5: OpeningState = {
      ...beforeM5,
      moves: [...moves4, { x: m5.x, y: m5.y }],
      decider: 0,
      afterColor: 'done',
    };
    expect(botAction(afterM5, true)).toEqual({ type: 'color', stone: 'black' });
  });

  it('预留扩展口子 overrides 优先于默认打点查表', () => {
    const s = createOpening('rif', 0);
    const custom: Point[] = [{ x: 7, y: 7 }, { x: 7, y: 6 }, { x: 6, y: 5 }];
    const action = bookOpeningAction(s, 'renju', {
      book,
      strict: true,
      overrides: [
        {
          openingId: 'rif',
          resolve: () => ({ type: 'place', points: custom }),
        },
      ],
    });
    expect(action).toEqual({ type: 'place', points: custom });
  });
});
