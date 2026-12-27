import { describe, expect, it } from 'vitest';
import { boardCode, movesFromString, movesToString, packAnalysis, parseBoardCode, parseCoord, positionToBoard, resizeShift, studyKey, toCoord, unpackAnalysis } from '../src/index.ts';

describe('不是 15 路的棋盘', () => {
  it('坐标按棋盘大小算，最大 22 路；15 路不认 O 右边的列', () => {
    expect(toCoord({ x: 0, y: 5 }, 6)).toBe('A1');
    expect(parseCoord('V22', 22)).toEqual({ x: 21, y: 0 });
    expect(parseCoord('G1', 6)).toBeNull();
    expect(parseCoord('P1')).toBeNull();
    const all = [{ x: 21, y: 21 }, { x: 0, y: 0 }, { x: 15, y: 20 }];
    expect(movesFromString(movesToString(all, 22), 22)).toEqual(all);
  });

  it('局面代码：15 路不写大小，别的写在开头，能原样读回来', () => {
    const moves = movesFromString('c4d4', 6);
    const walls = movesFromString('a1', 6);
    expect(boardCode(moves, walls, 6)).toBe('6x6;c4d4 禁点a1');
    expect(parseBoardCode('6x6;c4d4 禁点a1')).toEqual({ size: 6, moves, walls });
    expect(parseBoardCode('h8 i9, j10')).toEqual({ size: 15, moves: movesFromString('h8i9j10'), walls: [] });
    expect(parseBoardCode('9x9')).toEqual({ size: 9, moves: [], walls: [] });
    for (const bad of ['6x7;a1', '4x4;a1', '23x23;a1', '6x6;g1', '6x6;a7', 'h8h8', 'h8 禁点h8', '你好', '，']) expect(typeof parseBoardCode(bad), bad).toBe('string');
  });

  it('换大小：中心对中心，来回换不走位；出界往回推，放不下就换不了', () => {
    const center = [{ x: 7, y: 7 }];
    expect(resizeShift(center, 15, 6)).toEqual({ x: -5, y: -5 });
    expect(resizeShift([{ x: 2, y: 2 }], 6, 15)).toEqual({ x: 5, y: 5 });
    let at = 7;
    let size = 15;
    for (const to of [14, 13, 12, 11, 12, 13, 14, 15]) {
      at += resizeShift([{ x: at, y: at }], size, to)!.x;
      size = to;
    }
    expect(at).toBe(7);
    expect(resizeShift([{ x: 0, y: 14 }], 15, 6)).toEqual({ x: 0, y: -9 });
    expect(resizeShift([{ x: 3, y: 3 }, { x: 9, y: 3 }], 15, 6)).toBeNull();
    expect(resizeShift([{ x: 3, y: 3 }, { x: 8, y: 3 }], 15, 6)).toEqual({ x: -3, y: -3 });
  });

  it('局面、分析结果和棋谱编号都带上大小', () => {
    expect(positionToBoard({ rule: 'renju', stones: [], toMove: 'black', size: 6 }).size).toBe(6);
    expect(studyKey('renju', 'c4', '', 15)).toBe(studyKey('renju', 'c4'));
    expect(studyKey('renju', 'c4', '', 6)).not.toBe(studyKey('renju', 'c4'));
    const moves = [{ x: 18, y: 18 }];
    const a = { nodes: 100, scan: [{ x: 9, y: 9, w: 0.5 }, { x: 17, y: 17, w: 0.5 }], lines: { 0: [{ x: 16, y: 18 }] } };
    const raw = JSON.parse(JSON.stringify(packAnalysis(a, 19)));
    expect(unpackAnalysis('freestyle', moves, raw, 19)).toEqual(a);
  });
});
