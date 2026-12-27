import { BOARD_SIZE, movesToString, wallsToString, type Point, type RuleId } from '@renju/core';

/** 复盘推演的网址：棋谱、停在第几手、规则、禁点（ban）、棋盘大小（size，15 路不写） */
export function studyUrl(line: readonly Point[], at: number, rule: RuleId, walls: readonly Point[] = [], size = BOARD_SIZE): string {
  const q = [
    ...(line.length ? [`code=${movesToString(line, size)}`] : []),
    `rule=${rule}`,
    ...(line.length ? [`at=${at}`] : []),
    ...(walls.length ? [`ban=${wallsToString(walls, size)}`] : []),
    ...(size === BOARD_SIZE ? [] : [`size=${size}`]),
  ];
  return `/study?${q.join('&')}`;
}
