import { describe, expect, it } from 'vitest';
import { boardCode, movesFromString, studyKey, wallsToString } from '@renju/core';
import { canonicalPositionKey, transformPoint } from '../src/engine/symmetry.ts';

const moves = movesFromString('h8i9j10');
const walls = movesFromString('c3d4');

describe('复盘里的禁点', () => {
  it('禁点的串和放的先后无关，局面代码带上禁点', () => {
    expect(wallsToString([...walls].reverse())).toBe(wallsToString(walls));
    expect(boardCode(moves, [])).toBe('h8i9j10');
    expect(boardCode(moves, walls)).toBe('h8i9j10 禁点d4c3');
  });

  it('禁点不同就是不同的局面，分析结果不会串', () => {
    expect(studyKey('renju', 'h8i9', 'c3')).not.toBe(studyKey('renju', 'h8i9'));
    expect(canonicalPositionKey('renju', moves, walls).key).not.toBe(canonicalPositionKey('renju', moves).key);
  });

  it('连禁点一起旋转、镜像后是同一个局面；只有天元一子时靠禁点定方向', () => {
    for (const line of [moves, movesFromString('h8')]) {
      const key = canonicalPositionKey('renju', line, walls).key;
      for (let t = 0; t < 8; t++) {
        const turn = (ps: typeof line) => ps.map((p) => transformPoint(p, t));
        expect(canonicalPositionKey('renju', turn(line), turn(walls)).key).toBe(key);
      }
    }
  });
});
