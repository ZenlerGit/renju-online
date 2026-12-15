import { DIRECTIONS, lineLength } from '../board.ts';
import { forcedMoves } from './forced.ts';
import type { RuleSet } from './types.ts';

/**
 * 反向五子棋（趣味规则）：谁先连成五子（含长连）谁输。没有禁手。
 * 有强制着法（见 forced.ts）：能连五必须连五、对手冲四必须挡、自己活三必须走成活四、对手活三必须挡，
 * 所以可以用活三、冲四一步步逼对方连五。满盘没人连五算和棋。
 */
export const reverse: RuleSet = {
  id: 'reverse',
  name: '反向五子棋',
  available: true,
  strongEngine: false,
  forbidden: () => null,
  isWin: () => false,
  legalMoves: forcedMoves,
  loses(board, x, y, stone) {
    return DIRECTIONS.some(([dx, dy]) => lineLength(board, x, y, dx, dy, stone) >= 5);
  },
};
