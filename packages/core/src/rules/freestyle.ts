import { DIRECTIONS, lineLength } from '../board.ts';
import type { RuleSet } from './types.ts';

/** 无禁手：任何一方连成五子或以上即获胜。 */
export const freestyle: RuleSet = {
  id: 'freestyle',
  name: '无禁手',
  available: true,
  strongEngine: true,
  forbidden: () => null,
  isWin(board, x, y, stone) {
    return DIRECTIONS.some(([dx, dy]) => lineLength(board, x, y, dx, dy, stone) >= 5);
  },
};
