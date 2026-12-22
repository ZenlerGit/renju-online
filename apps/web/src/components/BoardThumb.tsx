import { BOARD_SIZE } from '@renju/core';
import type { BoardStone } from './Board.tsx';

/** 列表里的小棋盘：只画线和子，几十个一起画也不卡 */
export function BoardThumb({ stones }: { stones: readonly BoardStone[] }) {
  const n = BOARD_SIZE - 1;
  let grid = '';
  for (let i = 0; i <= n; i++) grid += `M0 ${i}H${n}M${i} 0V${n}`;
  return (
    <svg class="board-thumb" viewBox="-0.8 -0.8 15.6 15.6" aria-hidden="true">
      <rect x="-0.8" y="-0.8" width="15.6" height="15.6" fill="var(--board-hi, #f1d29c)" />
      <path d={grid} stroke="rgba(60,40,20,0.45)" stroke-width="0.05" fill="none" />
      {stones.map((s) => (
        <circle key={`${s.x},${s.y}`} cx={s.x} cy={s.y} r="0.46" fill={s.stone === 'black' ? '#1d1d1d' : '#fbfbf8'} stroke={s.stone === 'black' ? 'none' : '#555'} stroke-width="0.06" />
      ))}
    </svg>
  );
}
