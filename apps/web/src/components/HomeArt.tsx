import { homeImageUrl, type HomeArtName, type HomePicture } from '@renju/core';
import { HomeBoard } from './HomeBoard.tsx';

/** 大师：戴王冠的机器人隔着棋盘坐在对面，手里捏着一颗琥珀子 */
function Master() {
  const row = (t: number) => 70 + 27 * t;
  const half = (t: number) => 25 + 21 * t;
  const ts = [0.06, 0.32, 0.61, 0.94];
  const cols = [-1, -0.6, -0.2, 0.2, 0.6, 1];
  const stone = (c: number, t: number, fill: string) => <ellipse key={`${c}${t}`} cx={50 + c * 0.94 * half(t)} cy={row(t) - 1} rx={3.4 + 1.8 * t} ry={2 + 1.2 * t} fill={fill} stroke="#1c1b19" stroke-width="0.6" />;
  return (
    <>
      <defs>
        <radialGradient id="ha-glow" cx="50%" cy="42%" r="55%">
          <stop offset="0" stop-color="#8a5a24" />
          <stop offset="1" stop-color="#1c1b19" />
        </radialGradient>
      </defs>
      <rect width="100" height="100" rx="12" fill="url(#ha-glow)" />
      <path d="M22 78c0-13 11-18 28-18s28 5 28 18z" fill="#34312c" stroke="#c9a46a" stroke-width="1.2" />
      <path d="M43 60l7 9 7-9z" fill="#f2b84b" />
      <rect x="25.5" y="37" width="6" height="13" rx="3" fill="#c9a46a" />
      <rect x="68.5" y="37" width="6" height="13" rx="3" fill="#c9a46a" />
      <rect x="29" y="27" width="42" height="33" rx="12" fill="#fbf8f1" />
      <rect x="34" y="36" width="32" height="15" rx="7.5" fill="#1c1b19" />
      <path d="M38.5 40.5l8 3.2c-.6 3-6.6 3.4-8-3.2zM61.5 40.5l-8 3.2c.6 3 6.6 3.4 8-3.2z" fill="#ff6b4f" />
      <path d="M45 55.5h10" stroke="#1c1b19" stroke-width="1.6" stroke-linecap="round" />
      <path d="M33 27L30 10l11 8 9-12 9 12 11-8-3 17z" fill="#f2b84b" stroke="#1c1b19" stroke-width="0.8" stroke-linejoin="round" />
      <circle cx="50" cy="20.5" r="2.4" fill="#ff6b4f" />
      <path d="M25 70h50l21 27H4z" fill="#5c3a1e" stroke="#c9a46a" stroke-width="1" stroke-linejoin="round" />
      <path d={[...ts.map((t) => `M${50 - half(t) * 0.94} ${row(t)}H${50 + half(t) * 0.94}`), ...cols.map((c) => `M${50 + c * 0.94 * half(ts[0]!)} ${row(ts[0]!)}L${50 + c * 0.94 * half(ts[3]!)} ${row(ts[3]!)}`)].join('')} stroke="#c9a46a" stroke-width="0.7" fill="none" />
      {[stone(-0.2, 0.32, '#f2b84b'), stone(0.2, 0.32, '#fbf8f1'), stone(-0.2, 0.61, '#fbf8f1'), stone(0.2, 0.61, '#f2b84b'), stone(-0.6, 0.61, '#f2b84b')]}
      <path d="M79 64c6 0 9 4 8 9l-9 5-6-6z" fill="#fbf8f1" stroke="#1c1b19" stroke-width="0.6" />
      <ellipse cx="74" cy="76" rx="4.6" ry="3" fill="#f2b84b" stroke="#1c1b19" stroke-width="0.6" />
    </>
  );
}

const ART: Record<HomeArtName, () => preact.JSX.Element> = { master: Master };

/** 首页条目的配图：局面小棋盘、站内插画或上传的图片 */
export function HomePictureView({ picture, size }: { picture: HomePicture; size: number }) {
  if (picture.kind === 'board') return <HomeBoard code={picture.code} size={size} />;
  if (picture.kind === 'image') return <img src={homeImageUrl(picture.file)} alt="" />;
  const Art = ART[picture.name];
  return <svg class="home-board" viewBox="0 0 100 100" width={size} height={size} aria-hidden="true"><Art /></svg>;
}
