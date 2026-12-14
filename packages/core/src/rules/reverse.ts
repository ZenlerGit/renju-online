import { DIRECTIONS, lineLength } from '../board.ts';
import type { RuleSet } from './types.ts';

/**
 * 反向五子棋（趣味规则，基础版）：谁先连成五子（含长连）谁输。没有禁手。
 * “用活三、冲四逼对方连五”的细则等设计定下来再补。
 */
export const reverse: RuleSet = {
  id: 'reverse',
  name: '反向五子棋',
  available: true,
  strongEngine: false,
  forbidden: () => null,
  isWin: () => false,
  loses(board, x, y, stone) {
    return DIRECTIONS.some(([dx, dy]) => lineLength(board, x, y, dx, dy, stone) >= 5);
  },
};
