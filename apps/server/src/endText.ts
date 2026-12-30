import { FORBIDDEN_NAMES, type GameResult, type TeamId } from '@renju/core';

/**
 * 一局结束的系统消息。原因从输的一方写：「白方认输」「黑方超时」，不写「对方」，
 * 看的人不会以为是对手认输。side 给出队伍的执子颜色（黑方 / 白方）。
 */
export function endLine(number: number, r: GameResult, side: (t: TeamId) => string): string {
  if (r.kind === 'draw') {
    const why = r.reason === 'agreed' ? '双方同意和棋' : '棋盘下满，和棋';
    return `第 ${number} 局结束：${why}`;
  }
  const lose = side(r.winner === 0 ? 1 : 0);
  const why = {
    five: '连成五子',
    resign: `${lose}认输`,
    forbidden: `${lose}禁手${r.forbidden ? `（${FORBIDDEN_NAMES[r.forbidden]}）` : ''}`,
    timeout: `${lose}超时`,
    'gave-five': `${lose}连成五子（反向五子棋）`,
    away: `${lose}掉线超时`,
  }[r.reason];
  return `第 ${number} 局结束：${side(r.winner)}获胜（${why}）`;
}
