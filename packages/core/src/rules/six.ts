import { DIRECTIONS, lineLength } from '../board.ts';
import type { RuleSet } from './types.ts';

/** 连六（趣味规则）：连成六子或更多才获胜，五子不算。没有禁手。 */
export const six: RuleSet = {
  id: 'six',
  name: '连六',
  available: true,
  strongEngine: false,
  forbidden: () => null,
  isWin(board, x, y, stone) {
    return DIRECTIONS.some(([dx, dy]) => lineLength(board, x, y, dx, dy, stone) >= 6);
  },
};
