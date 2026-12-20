import { describe, expect, it } from 'vitest';
import { forcedBlock } from '@renju/engine/browser';
import { isStudyKey, shouldUploadAnalysis } from '../src/engine/gameAnalysis.ts';

describe('forcedBlock', () => {
  it('returns single block point when opponent has a four', () => {
    // 白方在 (7,7)(7,8)(7,9)(7,10) 四连，一头被黑子 (7,6) 挡住，唯一挡点是 (7,11)
    const fb = forcedBlock({
      rule: 'freestyle',
      toMove: 'black',
      stones: [
        { x: 7, y: 6, stone: 'black' },
        { x: 7, y: 7, stone: 'white' },
        { x: 7, y: 8, stone: 'white' },
        { x: 7, y: 9, stone: 'white' },
        { x: 7, y: 10, stone: 'white' },
      ],
    });
    expect(fb).toEqual({ kind: 'block', move: { x: 7, y: 11 } });
  });

  it('returns lose when black is forced into a forbidden point (overline)', () => {
    // 黑棋在 (7,11) 挡白四连时会连成六子（长连禁手）
    const fb = forcedBlock({
      rule: 'renju',
      toMove: 'black',
      stones: [
        { x: 7, y: 6, stone: 'black' },
        { x: 7, y: 7, stone: 'white' },
        { x: 7, y: 8, stone: 'white' },
        { x: 7, y: 9, stone: 'white' },
        { x: 7, y: 10, stone: 'white' },
        // 横向 (5,11)(6,11)(8,11)(9,11)(10,11) 若落 (7,11) 即成 6 连
        { x: 5, y: 11, stone: 'black' },
        { x: 6, y: 11, stone: 'black' },
        { x: 8, y: 11, stone: 'black' },
        { x: 9, y: 11, stone: 'black' },
        { x: 10, y: 11, stone: 'black' },
      ],
    });
    expect(fb).toEqual({ kind: 'lose', move: { x: 7, y: 11 } });
  });

  it('returns null when opponent has open three (no immediate five)', () => {
    const fb = forcedBlock({
      rule: 'freestyle',
      toMove: 'black',
      stones: [
        { x: 7, y: 7, stone: 'white' },
        { x: 7, y: 8, stone: 'white' },
        { x: 7, y: 9, stone: 'white' },
      ],
    });
    expect(fb).toBeNull();
  });

  it('returns null when current player already has an immediate winning move', () => {
    const fb = forcedBlock({
      rule: 'freestyle',
      toMove: 'black',
      stones: [
        { x: 7, y: 6, stone: 'black' },
        { x: 7, y: 7, stone: 'white' },
        { x: 7, y: 8, stone: 'white' },
        { x: 7, y: 9, stone: 'white' },
        { x: 7, y: 10, stone: 'white' },
        { x: 2, y: 2, stone: 'black' },
        { x: 3, y: 2, stone: 'black' },
        { x: 4, y: 2, stone: 'black' },
        { x: 5, y: 2, stone: 'black' },
      ],
    });
    expect(fb).toBeNull();
  });

  it('returns null when opponent has open four (two winning points)', () => {
    const fb = forcedBlock({
      rule: 'freestyle',
      toMove: 'black',
      stones: [
        { x: 7, y: 7, stone: 'white' },
        { x: 7, y: 8, stone: 'white' },
        { x: 7, y: 9, stone: 'white' },
        { x: 7, y: 10, stone: 'white' },
      ],
    });
    expect(fb).toBeNull();
  });
});

describe('study analysis upload guard', () => {
  it('never uploads study: keys to server', () => {
    expect(isStudyKey('study:1234abcd')).toBe(true);
    expect(shouldUploadAnalysis('study:1234abcd')).toBe(false);
    expect(isStudyKey('game-123')).toBe(false);
    expect(shouldUploadAnalysis('game-123')).toBe(true);
  });
});
