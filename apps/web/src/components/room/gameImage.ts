import { avatarImage, type GameResult, type GameView, type Point, type Stone, type TeamId } from '@renju/core';
import { qrModules } from '../../qr.ts';
import { gamePath } from '../../shareGame.ts';

/** 对局图上的一个人 */
export interface CardPlayer {
  name: string;
  avatar?: string;
  bot?: boolean;
  me?: boolean;
}

/** 一方（头像在上面，执哪色）；win 为 true 时画奖杯和金边 */
export interface CardSide {
  players: CardPlayer[];
  color: Stone;
  win?: boolean;
}

/**
 * 分享图的统一版式：顶上一行小字（标题、人数、时间）和两方头像（很小），
 * 中间是大棋盘（带手数，连五描金边），右下角一个小二维码（指向要看的链接）。
 * 对局图和复盘推演图用的是同一个版式，只是复盘没有头像。
 */
export interface BoardCard {
  title: string;
  info: string;
  moves: readonly (Point & { stone?: Stone })[];
  winLine?: readonly Point[];
  sides?: [CardSide, CardSide];
  /** 二维码扫出来的链接 */
  qrUrl: string;
}

const W = 720;
const HEAD = 170;
const B = 640;
const FOOT = 150;
const H = HEAD + B + FOOT;
const font = (size: number, weight = 700, serif = false) =>
  `${weight} ${size}px ${serif ? '"Noto Serif SC", "Songti SC", "STSong", serif' : '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'}`;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** 把一盘对局变成分享图要的样子（对局结束页、历史对局用） */
/** 分享图要的一盘棋（完整的 GameView 和历史对局都能给） */
export interface CardGame {
  id: string;
  colors: readonly [Stone, Stone];
  moves: readonly { x: number; y: number; stone: Stone }[];
  result: GameResult | null;
}

export function gameBoardCard(game: CardGame, teams: [CardPlayer[], CardPlayer[]], roomId: string, title: string, info: string, winLine?: readonly Point[]): BoardCard {
  const r = game.result;
  const winner: TeamId | null = r && r.kind === 'win' ? r.winner : null;
  const sides = ([0, 1] as const).map((t) => ({ players: teams[t], color: game.colors[t], win: winner === t })) as [CardSide, CardSide];
  return { title, info, moves: game.moves, winLine, sides, qrUrl: location.origin + gamePath(roomId, game.id) };
}

/**
 * 画一张分享图（PNG data URL）。
 */
export async function drawBoardCard(card: BoardCard): Promise<string> {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4ecdc';
  g.fillRect(0, 0, W, H);

  // 顶上：标题、一行小字、两方小头像
  g.fillStyle = '#4a3220';
  g.fillRect(0, 0, W, HEAD);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#f2b84b';
  g.font = font(34, 900, true);
  g.fillText(card.title, W / 2, 50);
  g.fillStyle = '#e9d9bb';
  g.font = font(17, 500);
  g.fillText(card.info, W / 2, 80);

  if (card.sides) {
    const AV = 44;
    const imgs = await Promise.all(card.sides.flatMap((s) => s.players.map((p) => (avatarImage(p.avatar) && !p.bot ? loadImage(avatarImage(p.avatar)!) : Promise.resolve(null)))));
    let k = 0;
    card.sides.forEach((side, si) => {
      const left = si === 0;
      const list = side.players.slice(0, 4);
      list.forEach((p, i) => {
        const img = imgs[k + i] ?? null;
        const cx = left ? 40 + AV / 2 + i * (AV + 10) : W - 40 - AV / 2 - (list.length - 1 - i) * (AV + 10);
        const cy = 118;
        g.save();
        g.beginPath();
        g.arc(cx, cy, AV / 2, 0, Math.PI * 2);
        g.fillStyle = p.bot ? '#6a6156' : '#fff7e6';
        g.fill();
        g.clip();
        if (img) g.drawImage(img, cx - AV / 2, cy - AV / 2, AV, AV);
        else {
          g.fillStyle = p.bot ? '#fff' : '#5a4630';
          g.font = font(20, 800);
          g.textBaseline = 'middle';
          g.textAlign = 'center';
          g.fillText(p.bot ? '机' : p.avatar || Array.from(p.name)[0] || '?', cx, cy + 1);
          g.textBaseline = 'alphabetic';
        }
        g.restore();
        g.lineWidth = 3;
        g.strokeStyle = side.win ? '#f2b84b' : '#8a7458';
        g.beginPath();
        g.arc(cx, cy, AV / 2, 0, Math.PI * 2);
        g.stroke();
        g.beginPath();
        g.arc(cx + AV / 2 - 5, cy + AV / 2 - 5, 7, 0, Math.PI * 2);
        g.fillStyle = side.color === 'black' ? '#1c1b19' : '#fbf8f1';
        g.fill();
        g.lineWidth = 1.5;
        g.strokeStyle = '#fff';
        g.stroke();
      });
      // 名字和胜负：放在这一方头像下面，一行
      const names = list.map((p) => Array.from(p.name).slice(0, 4).join('') + (p.me ? '（我）' : '')).join('、');
      const label = (side.color === 'black' ? '黑 ' : '白 ') + (side.win ? '🏆 ' : '') + names;
      g.font = font(15, 600);
      g.fillStyle = '#f4ecdc';
      g.textAlign = left ? 'left' : 'right';
      g.fillText(label, left ? 40 : W - 40, 156);
      k += side.players.length;
    });
  }

  // 棋盘：大，占主要位置
  const bx = (W - B) / 2;
  const by = HEAD + 6;
  const n = 15;
  const pad = 26;
  const cell = (B - pad * 2) / (n - 1);
  g.fillStyle = '#e2bd7f';
  g.beginPath();
  if (g.roundRect) g.roundRect(bx, by, B, B - 12, 14);
  else g.rect(bx, by, B, B - 12);
  g.fill();
  g.strokeStyle = '#7a5a2e';
  g.lineWidth = 1.4;
  for (let i = 0; i < n; i++) {
    g.beginPath();
    g.moveTo(bx + pad, by + pad + i * cell);
    g.lineTo(bx + B - pad, by + pad + i * cell);
    g.stroke();
    g.beginPath();
    g.moveTo(bx + pad + i * cell, by + pad);
    g.lineTo(bx + pad + i * cell, by + B - pad);
    g.stroke();
  }
  for (const [x, y] of [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]] as const) {
    g.beginPath();
    g.arc(bx + pad + x * cell, by + pad + y * cell, 4, 0, Math.PI * 2);
    g.fillStyle = '#7a5a2e';
    g.fill();
  }
  const win = new Set((card.winLine ?? []).map((p) => p.x * 15 + p.y));
  const sr = cell * 0.46;
  card.moves.forEach((m, i) => {
    const x = bx + pad + m.x * cell;
    const y = by + pad + m.y * cell;
    const stone = m.stone ?? (i % 2 === 0 ? 'black' : 'white');
    const isWin = win.has(m.x * 15 + m.y);
    g.beginPath();
    g.arc(x, y, sr, 0, Math.PI * 2);
    g.fillStyle = stone === 'black' ? '#1c1b19' : '#fbf8f1';
    g.fill();
    g.lineWidth = isWin ? 4 : 1;
    g.strokeStyle = isWin ? '#f2b84b' : stone === 'black' ? '#000' : '#9a8a6c';
    g.stroke();
    g.fillStyle = stone === 'black' ? '#fff' : '#1c1b19';
    g.font = font(i + 1 >= 100 ? 12 : 15, 700);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(i + 1), x, y + 1);
  });
  g.textBaseline = 'alphabetic';

  // 右下角：小二维码，不压棋盘
  const { n: qn, dark } = qrModules(card.qrUrl);
  const qs = 104;
  const qx = W - 40 - qs;
  const qy = HEAD + B + 14;
  g.fillStyle = '#fff';
  g.fillRect(qx - 6, qy - 6, qs + 12, qs + 12);
  const qc = qs / qn;
  g.fillStyle = '#1c1b19';
  for (let r = 0; r < qn; r++) for (let k2 = 0; k2 < qn; k2++) if (dark(r, k2)) g.fillRect(qx + k2 * qc, qy + r * qc, Math.ceil(qc), Math.ceil(qc));
  g.textAlign = 'left';
  g.fillStyle = '#3a2a10';
  g.font = font(22, 800);
  g.fillText('群弈五子棋', 40, qy + 40);
  g.fillStyle = '#6b5a40';
  g.font = font(16, 500);
  g.fillText('长按识别二维码，打开这盘棋', 40, qy + 72);
  g.globalAlpha = 0.7;
  g.font = font(13, 700);
  g.fillText('赫 兹 出 品 · 必 属 精 品', 40, qy + 100);
  g.globalAlpha = 1;
  return c.toDataURL('image/png');
}

/** 动图上下的字和二维码：上面是标题和信息，下面是两方的人和结果 */
export function gameGifLook(game: Pick<GameView, 'colors' | 'result' | 'id'>, teams: [CardPlayer[], CardPlayer[]], roomId: string, title: string, info: string) {
  const r = game.result;
  const side = (t: TeamId) => `${game.colors[t] === 'black' ? '黑' : '白'} ${teams[t].map((p) => p.name).join('、')}`;
  const result = r && r.kind === 'win' ? `${game.colors[r.winner] === 'black' ? '黑方' : '白方'}获胜` : r && r.kind === 'draw' ? '和棋' : '';
  return { head: [title, info], qrUrl: location.origin + gamePath(roomId, game.id), foot: [`${side(0)}  vs  ${side(1)}`, result] };
}
