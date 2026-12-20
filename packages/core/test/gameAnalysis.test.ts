import { describe, expect, it } from 'vitest';
import { gradeGame, packAnalysis, unpackAnalysis, type GameAnalysis, type ScanPoint } from '../src/index.ts';

const cfg = { mistake: 0.2, dubious: 0.1, goodGap: 0.15, keyMoves: 5 };
// 一盘 6 手的棋（坐标随便取，互不重复）
const moves = [
  { x: 7, y: 7 },
  { x: 8, y: 8 },
  { x: 6, y: 6 },
  { x: 9, y: 9 },
  { x: 5, y: 5 },
  { x: 10, y: 10 },
];
const at = (x: number, y: number, w: number, extra: Partial<ScanPoint> = {}): ScanPoint => ({ x, y, w, ...extra });

describe('整盘分析打分', () => {
  it('损失按同一方算：最好能有多少减去下完以后剩多少；胜率曲线换成黑方的', () => {
    const scan = [at(7, 7, 0.5), at(8, 8, 0.5), at(0, 0, 0.55), at(9, 9, 0.2), at(5, 5, 0.5), at(10, 10, 0.5), at(1, 1, 0.5)];
    const r = gradeGame(moves, scan, 0, cfg);
    // 第 3 手黑没走最佳点，但下完白只剩 0.2、黑剩 0.8，比之前还好（快扫有误差），不算失误
    expect(r.keys.map((k) => k.i)).toEqual([]);
    expect(r.curve.map((v) => Math.round(v * 100))).toEqual([50, 50, 55, 80, 50, 50, 50]);
  });

  it('失误、疑问手、好手按门槛分；只评 skip 之后的手；关键手按手数排', () => {
    const scan = [
      at(7, 7, 0.5),
      at(8, 8, 0.5),
      at(0, 0, 0.6), // 第 3 手黑走 g9，下完白 0.75 → 黑剩 0.25：损失 0.35 失误
      at(9, 9, 0.75, { w2: 0.4 }), // 第 4 手白走了最佳，次优差 0.35：好手
      at(1, 1, 0.3), // 第 5 手黑没走最佳：下完白 0.82 → 黑 0.18，损失 0.12 疑问手
      at(10, 10, 0.82),
      at(2, 2, 0.2),
    ];
    const r = gradeGame(moves, scan, 0, cfg);
    expect(r.keys.map((k) => [k.i, k.kind])).toEqual([
      [2, 'mistake'],
      [3, 'good'],
      [4, 'dubious'],
    ]);
    expect(r.keys[0]).toMatchObject({ side: 0, best: { x: 0, y: 0 } });
    expect(gradeGame(moves, scan, 3, cfg).keys.map((k) => k.i)).toEqual([3, 4]);
    expect(gradeGame(moves, scan, 0, { ...cfg, keyMoves: 1 }).keys.map((k) => k.i)).toEqual([2]);
  });

  it('错过必胜、走成被杀算大失误；已经赢定或输定后不评', () => {
    const missed = [at(7, 7, 0.5), at(8, 8, 0.5), at(0, 0, 0.9, { mate: 5 }), at(9, 9, 0.5), at(1, 1, 0.5), at(10, 10, 0.5), at(2, 2, 0.5)];
    expect(gradeGame(moves, missed, 0, cfg).keys.map((k) => [k.i, k.kind])).toEqual([[2, 'blunder']]);
    const intoLoss = [at(7, 7, 0.5), at(8, 8, 0.5), at(0, 0, 0.5), at(9, 9, 0.99, { mate: 7 }), at(5, 5, 0.01), at(10, 10, 0.99), null];
    // 第 3 手走成被杀；之后黑已输定、白已赢定，不再评
    expect(gradeGame(moves, intoLoss, 0, cfg).keys.map((k) => [k.i, k.kind])).toEqual([[2, 'blunder']]);
  });

  it('连五结束的终局记成 null，曲线终点是赢的一方', () => {
    const scan = [at(7, 7, 0.5), at(8, 8, 0.5), at(6, 6, 0.5), at(9, 9, 0.5), at(5, 5, 0.5), at(10, 10, 0.99, { mate: 1 }), null];
    expect(gradeGame(moves, scan, 0, cfg).curve[6]).toBe(0);
  });

  it('没算完的局面画成 NaN，也不评', () => {
    const r = gradeGame(moves, [at(7, 7, 0.5), at(0, 0, 0.9)], 0, cfg);
    expect(r.curve.slice(2).every((v) => Number.isNaN(v))).toBe(true);
    expect(r.keys).toEqual([]);
  });
});

describe('整盘分析的存储格式', () => {
  const a: GameAnalysis = {
    nodes: 100000,
    scan: [at(7, 7, 0.512), at(8, 8, 0.5, { w2: 0.3 }), at(6, 6, 0.4, { mate: -9 }), at(9, 9, 0.6), at(5, 5, 0.5), at(10, 10, 0.5), null],
    lines: { 2: [{ x: 6, y: 6 }, { x: 0, y: 0 }] },
  };

  it('打包再解开不变，体积小', () => {
    const packed = packAnalysis(a);
    expect(unpackAnalysis('freestyle', moves, JSON.parse(JSON.stringify(packed)))).toEqual(a);
    expect(JSON.stringify(packed).length).toBeLessThan(200);
  });

  it('局面数对不上、点下在已有子上、变化第一手不能下，都不收', () => {
    const packed = packAnalysis(a);
    expect(unpackAnalysis('freestyle', moves.slice(0, 5), packed)).toBeNull();
    const taken = JSON.parse(JSON.stringify(packed));
    taken.s[3] = [7, 7, 500, 0, -1];
    expect(unpackAnalysis('freestyle', moves, taken)).toBeNull();
    const badLine = JSON.parse(JSON.stringify(packed));
    badLine.l = [[2, 'h8']];
    expect(unpackAnalysis('freestyle', moves, badLine)).toBeNull();
    const nullInMiddle = JSON.parse(JSON.stringify(packed));
    nullInMiddle.s[2] = 0;
    expect(unpackAnalysis('freestyle', moves, nullInMiddle)).toBeNull();
  });
});
