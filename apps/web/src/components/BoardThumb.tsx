import { BOARD_SIZE, type BoardSize } from '@renju/core';
import type { BoardStone } from './Board.tsx';

/** 列表里的小棋盘：只画线和子，几十个一起画也不卡；mark 是要指出的一个点，画成带颜色的圈 */
export function BoardThumb({ stones, size = { w: BOARD_SIZE, h: BOARD_SIZE }, mark }: { stones: readonly BoardStone[]; size?: BoardSize; mark?: { x: number; y: number; color: string } }) {
  const { w, h } = size;
  let grid = '';
  for (let i = 0; i < h; i++) grid += `M0 ${i}H${w - 1}`;
  for (let i = 0; i < w; i++) grid += `M${i} 0V${h - 1}`;
  return (
    <svg class="board-thumb" viewBox={`-0.8 -0.8 ${w + 0.6} ${h + 0.6}`} aria-hidden="true">
      <rect x="-0.8" y="-0.8" width={w + 0.6} height={h + 0.6} fill="var(--board-hi, #f1d29c)" />
      <path d={grid} stroke="rgba(60,40,20,0.45)" stroke-width="0.05" fill="none" />
      {stones.map((s) => (
        <circle key={`${s.x},${s.y}`} cx={s.x} cy={s.y} r="0.46" fill={s.stone === 'black' ? '#1d1d1d' : '#fbfbf8'} stroke={s.stone === 'black' ? 'none' : '#555'} stroke-width="0.06" />
      ))}
      {mark ? <circle cx={mark.x} cy={mark.y} r="0.42" fill={mark.color} stroke="#fff" stroke-width="0.1" /> : null}
    </svg>
  );
}
