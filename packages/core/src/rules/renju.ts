import { DIRECTIONS, lineLength } from '../board.ts';
import type { RuleSet } from './types.ts';

/**
 * 有禁手（国际连珠规则）。
 *
 * 当前只实现了胜负判定（黑棋恰好五连、白棋五连及以上）和长连禁手；
 * 三三、四四的递归判定在第 5 阶段接入禁手引擎后补全，之前 available 为 false，房间里不可选。
 */
export const renju: RuleSet = {
  id: 'renju',
  name: '有禁手',
  available: false,
  forbidden(board, x, y, stone) {
    if (stone !== 'black') return null;
    const probe = board.clone();
    probe.place(x, y, stone);
    if (renju.isWin(probe, x, y, stone)) return null; // 成五优先
    if (DIRECTIONS.some(([dx, dy]) => lineLength(probe, x, y, dx, dy, stone) > 5)) return 'overline';
    return null;
  },
  isWin(board, x, y, stone) {
    return DIRECTIONS.some(([dx, dy]) => {
      const n = lineLength(board, x, y, dx, dy, stone);
      return stone === 'black' ? n === 5 : n >= 5;
    });
  },
};
