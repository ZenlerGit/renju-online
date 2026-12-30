import { useId } from 'preact/hooks';
import { customEmoteOf, type ShopItem } from '@renju/core';
import { AvatarCircle, useProfile } from '../components/Profile.tsx';
import { useSite } from '../site.ts';

const LINES = [0, 1, 2, 3, 4];
const STONES = [[2, 2, 'b'], [3, 2, 'w'], [3, 1, 'b'], [1, 3, 'w'], [2, 3, 'b']] as const;

/** 一件外观的样子：棋盘和棋子画一小块棋盘，头像框套在自己头像上，表情画脸 */
export function Look({ item, size }: { item: ShopItem; size: number }) {
  const id = useId();
  const me = useProfile();
  const site = useSite();
  const l = item.look;
  if (item.slot === 'frame') return <span class="shop-face" style={{ height: `${size}px` }}><AvatarCircle avatar={me.avatar} name={me.name || '我'} size={Math.round(size * 0.86)} frame={item.id} /></span>;
  if (item.slot === 'emote') {
    const svg = customEmoteOf(site.packs, l.emote!)?.svg;
    return <span class="shop-face" style={{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.6}px` }}>{svg ? <img src={`data:image/svg+xml,${encodeURIComponent(svg)}`} alt="" width={size} height={size} /> : '🙂'}</span>;
  }
  const board = item.slot === 'board';
  const paint = board ? [l.hi, l.fill, l.line, '#5a5650', '#141311', '#ffffff', '#dad5cb'] : ['var(--board-hi)', 'var(--board-fill)', 'var(--board-line)', l.blackHi, l.black, l.whiteHi, l.white];
  const at = (i: number) => 10 + i * 20;
  return (
    <svg class="shop-look" viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}p`} x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color={paint[0]} /><stop offset="100%" stop-color={paint[1]} /></linearGradient>
        <radialGradient id={`${id}b`} cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color={paint[3]} /><stop offset="100%" stop-color={paint[4]} /></radialGradient>
        <radialGradient id={`${id}w`} cx="35%" cy="30%" r="70%"><stop offset="0%" stop-color={paint[5]} /><stop offset="100%" stop-color={paint[6]} /></radialGradient>
      </defs>
      <rect width="100" height="100" rx="8" fill={`url(#${id}p)`} />
      {LINES.map((i) => <path key={i} d={`M0 ${at(i)}H100M${at(i)} 0V100`} stroke={paint[2]} stroke-width="1" />)}
      {STONES.map(([x, y, s]) => <circle key={`${x}${y}`} cx={at(x)} cy={at(y)} r="8.8" fill={`url(#${id}${s})`} stroke={s === 'w' ? '#8f887b' : 'none'} stroke-width="0.7" />)}
    </svg>
  );
}
