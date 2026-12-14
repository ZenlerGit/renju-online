import { DIRECTIONS, lineLength } from '../board.ts';
import { blackForbidden } from './forbidden.ts';
import type { RuleSet } from './types.ts';

/**
 * 有禁手（国际连珠规则 RIF）：黑棋恰好五连获胜，长连、四四、三三为禁手，下出即判负；
 * 白棋没有禁手，五连及以上都算赢。禁手判定见 forbidden.ts。
 */
export const renju: RuleSet = {
  id: 'renju',
  name: '有禁手',
  available: true,
  strongEngine: true,
  forbidden(board, x, y, stone) {
    return stone === 'black' ? blackForbidden(board, x, y) : null;
  },
  isWin(board, x, y, stone) {
    return DIRECTIONS.some(([dx, dy]) => {
      const n = lineLength(board, x, y, dx, dy, stone);
      return stone === 'black' ? n === 5 : n >= 5;
    });
  },
};
