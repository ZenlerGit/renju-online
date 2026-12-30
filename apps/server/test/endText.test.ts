import { describe, expect, it } from 'vitest';
import type { GameResult, TeamId } from '@renju/core';
import { endLine } from '../src/endText.ts';

// 队伍 0 执黑、队伍 1 执白
const side = (t: TeamId) => (t === 0 ? '黑方' : '白方');

describe('结束的系统消息', () => {
  it('认输：原因写输的一方，不写「对方」', () => {
    const r = { kind: 'win', winner: 0, reason: 'resign' } as unknown as GameResult;
    expect(endLine(1, r, side)).toBe('第 1 局结束：黑方获胜（白方认输）');
  });
  it('赢家是白方认输时，原因写黑方', () => {
    const r = { kind: 'win', winner: 1, reason: 'resign' } as unknown as GameResult;
    expect(endLine(2, r, side)).toBe('第 2 局结束：白方获胜（黑方认输）');
  });
  it('超时同样写输的一方', () => {
    const r = { kind: 'win', winner: 1, reason: 'timeout' } as unknown as GameResult;
    expect(endLine(3, r, side)).toBe('第 3 局结束：白方获胜（黑方超时）');
  });
  it('连五写赢家一方，和棋不带胜负', () => {
    expect(endLine(4, { kind: 'win', winner: 0, reason: 'five' } as unknown as GameResult, side)).toBe('第 4 局结束：黑方获胜（连成五子）');
    expect(endLine(5, { kind: 'draw', reason: 'agreed' } as unknown as GameResult, side)).toBe('第 5 局结束：双方同意和棋');
  });
});
