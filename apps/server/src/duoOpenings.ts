import type { BalancedOpening } from '@renju/core';

/** 搅局用的无禁手平衡开局：前 5 手（黑先，x,y）和黑方胜率。Rapfi 每个算 4 秒挑出来的 */
const SEEDS: [string, number][] = [
  ['9,6 9,8 11,10 11,8 10,9', 0.483],
  ['8,5 7,4 6,2 9,5 9,3', 0.510],
  ['6,6 5,4 3,3 5,5 6,4', 0.491],
  ['6,5 5,6 8,3 7,7 8,5', 0.478],
  ['8,8 6,7 4,7 5,8 5,9', 0.522],
  ['7,5 9,3 9,1 10,3 8,2', 0.499],
  ['5,7 4,9 3,10 5,10 3,9', 0.474],
  ['6,7 4,9 2,7 2,9 4,10', 0.535],
  ['8,8 7,7 7,10 9,8 6,10', 0.500],
];

/** 每个开局旋转、镜像成 8 个 */
export const DUO_OPENINGS: BalancedOpening[] = SEEDS.flatMap(([moves, blackWinrate], i) =>
  Array.from({ length: 8 }, (_, k): BalancedOpening => ({
    id: `duo-${i}-${k}`,
    name: '平衡开局',
    stones: moves.split(' ').map((s, n) => {
      const [a, b] = s.split(',').map(Number) as [number, number];
      const [x, y] = k & 4 ? [b, a] : [a, b];
      return { x: k & 1 ? 14 - x : x, y: k & 2 ? 14 - y : y, stone: n % 2 ? 'white' : 'black' };
    }),
    blackWinrate,
    engine: 'rapfi',
    createdAt: 0,
  })),
);
