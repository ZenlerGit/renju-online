import { describe, expect, it } from 'vitest';
import { checkPuzzleMoves, checkPuzzlePosition, movesFromString, parsePositionCode, positionCode, positionKey } from '../src/index.ts';

const pos = (code: string) => parsePositionCode(code)!;

describe('残局局面代码', () => {
  it('黑白分开写的代码能来回转，黑白子数可以不等', () => {
    const code = 'b:h8i9j10;w:k7';
    expect(positionCode(pos(code))).toBe(code);
    expect(pos(' B:H8 I9 J10；W：K7 ').black).toHaveLength(3);
    expect(pos('b:;w:h8')).toEqual({ black: [], white: [{ x: 7, y: 7 }] });
  });
  it('也认按手顺连写的代码，黑白交替', () => {
    expect(positionCode(pos('h8i9j10'))).toBe('b:h8j10;w:i9');
  });
  it('写错、出界、重复都返回 null', () => {
    for (const t of ['b:h8', 'h8z9', 'h16', 'h8h8', 'b:h8;w:h8', '你好']) expect(parsePositionCode(t)).toBeNull();
  });
});

describe('出题和作答的校验', () => {
  it('空局面、已有连五不能发布；黑长连也算已有连五', () => {
    expect(checkPuzzlePosition(pos(''))).toBeTruthy();
    expect(checkPuzzlePosition(pos('b:a1b1c1d1e1;w:h8'))).toContain('连五');
    expect(checkPuzzlePosition(pos('b:h8;w:a1b1c1d1e1f1'))).toContain('连五');
    expect(checkPuzzlePosition(pos('b:a1b1c1d1;w:h8'))).toBeNull();
  });
  it('答案不能落在已有的子上、不能重复、不能超手数', () => {
    const p = pos('b:h8;w:i9');
    expect(checkPuzzleMoves(p, movesFromString('a1b2'), 3)).toBeNull();
    expect(checkPuzzleMoves(p, movesFromString('a1i9'), 3)).toBeTruthy();
    expect(checkPuzzleMoves(p, movesFromString('a1a1'), 3)).toBeTruthy();
    expect(checkPuzzleMoves(p, movesFromString('a1b2c3d4'), 3)).toBeTruthy();
  });
  it('旋转、镜像后一样的局面查重键相同，先手方不同就不同', () => {
    const key = positionKey('black', ['H8', 'I9'], ['J8']);
    expect(positionKey('black', ['H8', 'I7'], ['J8'])).toBe(key); // 上下镜像
    expect(positionKey('black', ['H8', 'I7'], ['H6'])).toBe(key); // 转 90 度
    expect(positionKey('white', ['H8', 'I9'], ['J8'])).not.toBe(key);
    expect(positionKey('black', ['H8', 'I9'], ['K8'])).not.toBe(key);
  });
});
