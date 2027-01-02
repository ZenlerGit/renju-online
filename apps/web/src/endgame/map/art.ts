/** 闯关地图的画：宝塔和山村小路，都是现画的 SVG。画面宽 375，按屏幕宽度整体缩放 */
export const ART_W = 375;

const random = (s: number) => () => (s = (s * 16807 + 11) % 2147483647) / 2147483647;
const at = (x: number, y: number, s: number, body: string) => `<g transform="translate(${x} ${y}) scale(${s})">${body}</g>`;
let uid = 0;

function peaks(y: number, h: number, seed: number, color: string, mist: string): string {
  const W = ART_W;
  const r = random(seed);
  const tops = [0, 1, 2].map((i) => [(W * (i + 0.2 + r() * 0.6)) / 3, h * (0.55 + r() * 0.45), 0.7 + r() * 0.6] as const);
  const pts: string[] = [];
  for (let x = -10; x <= W + 10; x += 5) {
    let v = 0;
    for (const [a, b, k] of tops) v = Math.max(v, b - Math.abs(x - a) * k * (1 - (0.25 * Math.abs(x - a)) / W));
    pts.push(`${x} ${(y - v - r() * 4 - Math.sin(x * 0.13 + seed) * 2.5).toFixed(1)}`);
  }
  const d = `M${pts.join('L')}V${y + h}H-10Z`;
  const id = `eg-pk-${uid++}`;
  const shade = tops
    .map(([a, b]) => {
      let q = `M${a} ${y - b - 6}`;
      let x = a;
      let yy = y - b;
      for (let k = 0; k < 6; k++) {
        x += (k % 2 ? -7 : 15) * (b / 110);
        yy += b / 6;
        q += `L${x.toFixed(1)} ${yy.toFixed(1)}`;
      }
      return `<path d="${q}L${a + b * 1.5} ${y}L${a + b * 0.2} ${y - b}Z" fill="url(#${id}s)"/>`;
    })
    .join('');
  return `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y - h}" y2="${y + h * 0.95}"><stop offset="0" stop-color="${color}"/><stop offset=".62" stop-color="${mist}"/><stop offset="1" stop-color="${mist}" stop-opacity="0"/></linearGradient><linearGradient id="${id}s" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y - h}" y2="${y}"><stop offset=".2" stop-opacity=".13"/><stop offset="1" stop-opacity="0"/></linearGradient><clipPath id="${id}c"><path d="${d}"/></clipPath></defs><path d="${d}" fill="url(#${id})"/><g clip-path="url(#${id}c)">${shade}</g>`;
}

const roof = (x: number, y: number, w: number, h: number, c: string) =>
  `<path d="M${x - w / 2 - 6} ${y - 3}q${w * 0.16} 0 ${w * 0.25} ${-h + 3}h${w * 0.5 + 12}q${w * 0.09} ${h - 3} ${w * 0.25} ${h - 3}q-6 6 -12 5H${x - w / 2 + 6}q-7 1 -12 -5z" fill="${c}"/><path d="M${x - w / 2 + 4} ${y + 2}H${x + w / 2 - 4}" stroke="#0003" stroke-width="3"/>`;
const pine = (x: number, y: number, s: number, c: string) =>
  at(x, y, s, `<rect x="-2.5" y="-10" width="5" height="12" fill="#4d3626"/><path d="M0-62l12 18h-6l11 16h-7l12 18h-44l12-18h-7l11-16h-6z" fill="${c}"/><path d="M0-62l12 18h-6l11 16h-7l12 18H0z" fill="#000" opacity=".13"/>`);
const cloud = (x: number, y: number, s: number, o: number) => at(x, y, s, `<path d="M-50 10a13 13 0 0 1 8-23a20 20 0 0 1 36-9a17 17 0 0 1 29 8a13 13 0 0 1 22 10a8 8 0 0 1 1 14z" fill="#fff" opacity="${o}"/>`);
const rock = (x: number, y: number, s: number, c: string) => at(x, y, s, `<path d="M-22 0l5-15 12-9 14 5 11 19z" fill="${c}"/><path d="M-5-24l14 5 11 19H4z" fill="#000" opacity=".16"/>`);
const lantern = (x: number, y: number, r: number) =>
  `<circle cx="${x}" cy="${y}" r="${r * 2.1}" fill="#ffc34a" opacity=".22"/><rect x="${x - r * 0.5}" y="${y - r * 1.15}" width="${r}" height="${r * 2.3}" fill="#6d1f10"/><ellipse cx="${x}" cy="${y}" rx="${r * 1.15}" ry="${r * 0.95}" fill="#e8472a"/><ellipse cx="${x}" cy="${y}" rx="${r * 0.5}" ry="${r * 0.95}" fill="#ffb347"/><path d="M${x} ${y + r}v${r}" stroke="#e8472a" stroke-width="1.6"/>`;
const crane = (x: number, y: number, s: number) =>
  at(x, y, s, `<path d="M0 0q-18-22-40-20q14 8 24 24zM2 0q14-26 38-28q-14 12-22 30z" fill="#fff"/><path d="M-14 4Q4-8 20 4Q32 0 40-10l8-1-7 5Q34 8 20 10Q0 14-14 4z" fill="#fff"/><path d="M40-10l8-1-7 4z" fill="#d23b25"/><path d="M-14 4l-22 8M-12 6l-20 12" stroke="#333" stroke-width="2"/>`);
/** 茅屋，底边中点在 0,0 */
const HUT =
  '<ellipse cx="0" cy="2" rx="74" ry="9" fill="#0002"/><rect x="-36" y="-36" width="72" height="38" fill="#e8cf9f"/><path d="M-36-36h72v7h-72z" fill="#0002"/><rect x="-9" y="-27" width="18" height="29" fill="#6b4022"/><rect x="17" y="-25" width="13" height="12" fill="#ffd466" stroke="#6b4022" stroke-width="2"/><rect x="-30" y="-25" width="13" height="12" fill="#ffd466" stroke="#6b4022" stroke-width="2"/><path d="M-52-30Q-34-52-24-72Q0-80 24-72Q34-52 52-30Q0-40-52-30z" fill="#c4964a"/><path d="M-40-36l12-30M-20-39l7-35M0-40v-36M20-39l-7-35M40-36l-12-30" stroke="#94692a" stroke-width="2"/><path d="M22-74q8-12 0-22t6-20" stroke="#fff" stroke-width="5" fill="none" opacity=".6" stroke-linecap="round"/><path d="M-70 2v-17M-60 2v-17M-50 2v-17M-73-10h28M50 2v-17M60 2v-17M70 2v-17M46-10h28" stroke="#8a5f35" stroke-width="3"/>' +
  pine(-62, -2, 0.7, '#2c5a4a');

// ---- 外层：宝塔 ----

export const FLOOR_H = 108;
/** 第 i 层（从 0 起，最底下是 0）的宽度，和塔身底边离画面底的距离 */
const GROUND = 96;
export const floorWidth = (i: number) => Math.max(214, 322 - i * 9);
export const towerHeight = (n: number, min: number) => Math.max(min, n * FLOOR_H + 330);
/** 第 i 层屋顶的上边，一层从这里往下 FLOOR_H 高 */
export const floorTop = (i: number, height: number) => height - GROUND - i * FLOOR_H - 105;

/** n 层的塔；hardTop：最上面一层是困难模式，紫色 */
export function towerArt(n: number, height: number, hardTop: boolean): string {
  const B = height - GROUND;
  let s = `<defs><linearGradient id="eg-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16203f"/><stop offset=".5" stop-color="#4b4a78"/><stop offset=".85" stop-color="#c9797a"/><stop offset="1" stop-color="#f3b27c"/></linearGradient></defs><rect width="375" height="${height}" fill="url(#eg-sky)"/>`;
  const r = random(77);
  for (let i = 0; i < 70; i++) s += `<circle cx="${r() * 375}" cy="${r() * height * 0.55}" r="${0.7 + r() * 1.3}" fill="#fff" opacity="${0.4 + r() * 0.6}"/>`;
  s += '<circle cx="306" cy="150" r="30" fill="#fff0c2"/><circle cx="306" cy="150" r="46" fill="#fff0c2" opacity=".18"/>';
  for (let i = 0; i < height / 140 - 3; i++) s += cloud(i % 2 ? 20 : 360, height - 330 - i * 140, 1.1, 0.22);
  s += `${peaks(B - 30, 230, 14, '#54507e', '#d08c84')}${peaks(B + 40, 130, 29, '#3b4468', '#a9706f')}<path d="M0 ${B + 4}Q187 ${B - 22} 375 ${B + 4}V${height}H0z" fill="#2b3a45"/><path d="M150 ${height}l18-${GROUND}h40l18 ${GROUND}z" fill="#c9a878"/>${pine(22, B + 26, 1.2, '#1f3b3d')}${pine(352, B + 30, 1.3, '#1f3b3d')}${pine(50, B + 44, 0.9, '#23464a')}`;
  for (let i = n - 1; i >= 0; i--) {
    const [wall, side, tile] = hardTop && i === n - 1 ? ['#3a2560', '#241540', '#1c1533'] : ['#97301e', '#6d1f10', '#2f5560'];
    const y = B - i * FLOOR_H;
    const w = floorWidth(i);
    const l = 187 - w / 2;
    s += `<rect x="${l}" y="${y - 76}" width="${w}" height="78" fill="${wall}"/><rect x="${l}" y="${y - 76}" width="${w}" height="10" fill="#0004"/><rect x="${l}" y="${y - 76}" width="10" height="78" fill="${side}"/><rect x="${l + w - 10}" y="${y - 76}" width="10" height="78" fill="${side}"/><rect x="${l - 8}" y="${y - 5}" width="${w + 16}" height="8" fill="#e0b063"/>${roof(187, y - 72, w + 34, 34, tile)}<path d="M${187 - w * 0.25 - 1} ${y - 106}h${w * 0.5 + 10}" stroke="#e0b063" stroke-width="3"/>${lantern(l - 14, y - 54, 6)}${lantern(l + w + 14, y - 54, 6)}`;
  }
  const t = B - n * FLOOR_H + 2;
  return `${s}<path d="M187 ${t - 78}q-10 14 0 24q10-10 0-24z" fill="#e0b063"/><circle cx="187" cy="${t - 44}" r="10" fill="#e0b063"/><path d="M187 ${t - 40}Q176 ${t - 14} 120 ${t}h134Q198 ${t - 14} 187 ${t - 40}z" fill="#2f5560"/>${cloud(70, t + 30, 0.8, 0.5)}${crane(80, t - 30, 0.6)}`;
}

// ---- 里面：山村小路 ----

const STEP = 78;
export type Spot = [x: number, y: number];
export const trailHeight = (n: number, min: number) => Math.max(min, n * STEP + 420);
/** n 道题的位置，从下往上；多出来的最后一个是路尽头的茅屋 */
export const trailSpots = (n: number, height: number): Spot[] => Array.from({ length: n + 1 }, (_, i) => [Math.round(187 + Math.sin(i * 0.9 + 0.5) * 104), height - 110 - i * STEP]);
/** 茅屋贴边时往里挪 */
export const hutX = (x: number) => Math.max(95, Math.min(280, x));

/** 第 i 题到下一题的一段路，前后接成一条顺的曲线 */
export function trailSegment(p: Spot[], i: number): string {
  const b = p[i]!;
  const c = p[i + 1]!;
  const a = p[i - 1] ?? b;
  const e = p[i + 2] ?? c;
  return `M${b}C${b[0] + (c[0] - a[0]) / 6},${b[1] + (c[1] - a[1]) / 6} ${c[0] - (e[0] - b[0]) / 6},${c[1] - (e[1] - b[1]) / 6} ${c}`;
}

const DAY = { top: '#fbdca6', bottom: '#d3e6bd', hills: ['#6fa57a', '#5a977a'], mist: '#e3edcf', edge: '#a98556', stone: '#f3dfb6', cloud: 0.75, rock: '#78827c', pines: ['#3c7a58', '#35705a', '#4a8a66'] };
const NIGHT = { top: '#0d1230', bottom: '#2c3b5e', hills: ['#2d4a5c', '#233c52'], mist: '#4a6078', edge: '#1d2438', stone: '#8d95ac', cloud: 0.16, rock: '#4b5670', pines: ['#1f4048', '#1b3a42', '#25505a'] };

/** 山村的画，不含做对后点亮的路；night：困难模式用晚上 */
export function trailArt(spots: Spot[], height: number, seed: number, night: boolean): string {
  const T = night ? NIGHT : DAY;
  let s = `<defs><linearGradient id="eg-air" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${T.top}"/><stop offset="1" stop-color="${T.bottom}"/></linearGradient></defs><rect width="375" height="${height}" fill="url(#eg-air)"/>`;
  if (night) {
    const r = random(5);
    for (let i = 0; i < 120; i++) s += `<circle cx="${r() * 375}" cy="${r() * height}" r="${0.6 + r() * 1.5}" fill="#fff" opacity="${0.3 + r() * 0.6}"/>`;
  }
  for (let k = 0; k < Math.ceil(height / 190); k++) {
    const y = 250 + k * 190;
    s += peaks(y, 140, k * 41 + seed * 7 + 3, T.hills[k % 2]!, T.mist) + (k % 2 ? cloud(330, y - 70, 0.9, T.cloud) : cloud(50, y - 50, 1, T.cloud));
  }
  const n = spots.length - 1;
  for (let i = 0; i < n; i++) {
    const [px, py] = spots[i]!;
    const x = px < 187 ? px + (375 - px) * 0.62 : px * 0.38;
    const y = py + 34;
    if (i % 5 === 2) s += (night ? `<ellipse cx="${x}" cy="${y - 16}" rx="62" ry="38" fill="#ffc34a" opacity=".16"/>` : '') + at(x, y, 0.62, HUT);
    else if (i % 5 === 4) s += rock(x, y, 0.9, T.rock) + pine(x + 20, y + 4, 0.7, T.pines[0]!);
    else s += pine(x - 14, y, 0.95, T.pines[1]!) + pine(x + 14, y + 7, 0.7, T.pines[2]!);
  }
  for (let i = 0; i < n; i++) {
    const d = trailSegment(spots, i);
    s += `<path d="${d}" stroke="${T.edge}" stroke-width="20" fill="none" stroke-linecap="round"/><path d="${d}" stroke="${T.stone}" stroke-width="13" fill="none" stroke-linecap="round" stroke-dasharray="1 16"/>`;
  }
  const end = spots[n]!;
  return s + at(hutX(end[0]), end[1] - 6, 1.35, HUT);
}
