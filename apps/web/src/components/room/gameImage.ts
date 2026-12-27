import { avatarImage, type GameResult, type Point, type Stone, type TeamId } from '@renju/core';
import { qrModules } from '../../qr.ts';
import { gamePath } from '../../shareGame.ts';

/** 分享图上的一个人 */
export interface CardPlayer {
  name: string;
  avatar?: string;
  bot?: boolean;
  me?: boolean;
}

/** 一方：头像排在这一边，执哪色；win 为 true 时金边 */
export interface CardSide {
  players: CardPlayer[];
  color: Stone;
  win?: boolean;
}

/**
 * 分享图（静态图和动图共用这一个版式）：
 * 顶上：左边黑方的头像、中间写胜负、右边白方的头像（没有两方时顶上只写标题和副标题）；
 * 中间：大棋盘，子上标手数，连五描金边；
 * 底下：左边是对局信息，右边是二维码，水印放在二维码旁边。
 */
export interface BoardCard {
  /** 顶上中间的大字：「黑方胜」「和棋」，或复盘的「五子棋复盘推演」 */
  title: string;
  /** 没有两方时，标题下面的一行字：「有禁手 · 共 12 手」 */
  subtitle?: string;
  sides?: [CardSide, CardSide];
  moves: readonly (Point & { stone?: Stone })[];
  winLine?: readonly Point[];
  /** 底下左边的对局信息，一行一行 */
  footer: string[];
  /** 二维码扫出来的链接（没有就不画二维码） */
  qrUrl?: string;
}

export const CARD_W = 720;
const B = 640;
const BX = (CARD_W - B) / 2;
const PAD = 26;
const CELL = (B - PAD * 2) / 14;
const FOOT = 150;
const QR = 110;

/** 棋盘在图上的位置和头部高度（没有头像的图头部更矮） */
export function cardLayout(card: BoardCard) {
  const HB = card.sides ? 180 : card.title ? 118 : 0;
  return { HB, H: HB + B + FOOT, BX, BY: HB, B, PAD, CELL };
}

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

/** 图的底色、头部、棋盘格、底下的字和二维码（不含棋子） */
export async function paintBase(card: BoardCard): Promise<HTMLCanvasElement> {
  const L = cardLayout(card);
  const c = document.createElement('canvas');
  c.width = CARD_W;
  c.height = L.H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4ecdc';
  g.fillRect(0, 0, CARD_W, L.H);
  g.textBaseline = 'alphabetic';
  g.textAlign = 'center';

  if (card.sides) {
    const sides = card.sides;
    const imgs = await Promise.all(sides.flatMap((s) => s.players.map((p) => (avatarImage(p.avatar) && !p.bot ? loadImage(avatarImage(p.avatar)!) : Promise.resolve(null)))));
    // 两边各占一半（中间留给胜负字），每个头像的大小按人数缩放
    const half = (CARD_W - 180) / 2 - 16;
    let k = 0;
    sides.forEach((side, si) => {
      const list = side.players.slice(0, 4);
      const n = Math.max(1, list.length);
      const AV = Math.min(96, Math.floor((half - (n - 1) * 8) / n));
      const cy = 90;
      list.forEach((p, i) => {
        const img = imgs[k + i] ?? null;
        const x0 = si === 0 ? 20 : CARD_W - 20 - AV;
        const cx = si === 0 ? x0 + AV / 2 + i * (AV + 8) : x0 - i * (AV + 8) + AV / 2;
        g.save();
        g.beginPath();
        g.arc(cx, cy, AV / 2, 0, Math.PI * 2);
        g.fillStyle = p.bot ? '#6a6156' : '#fff7e6';
        g.fill();
        g.clip();
        if (img) g.drawImage(img, cx - AV / 2, cy - AV / 2, AV, AV);
        else {
          g.fillStyle = p.bot ? '#fff' : '#5a4630';
          g.font = font(Math.round(AV * 0.42), 800);
          g.textBaseline = 'middle';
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
        g.arc(cx + AV / 2 - 5, cy + AV / 2 - 5, Math.max(6, AV * 0.1), 0, Math.PI * 2);
        g.fillStyle = side.color === 'black' ? '#1c1b19' : '#fbf8f1';
        g.fill();
        g.lineWidth = 1.5;
        g.strokeStyle = '#fff';
        g.stroke();
      });
      // 名字：这一边的人名，一行，靠这一边
      const names = list.map((p) => Array.from(p.name).slice(0, 5).join('') + (p.me ? '（我）' : '')).join('、');
      g.font = font(15, 600);
      g.fillStyle = '#3a2a10';
      g.textAlign = si === 0 ? 'left' : 'right';
      g.fillText((side.color === 'black' ? '黑 ' : '白 ') + names, si === 0 ? 20 : CARD_W - 20, 164);
      k += side.players.length;
    });
    // 中间：胜负
    g.textAlign = 'center';
    g.fillStyle = '#4a3220';
    g.font = font(34, 900, true);
    g.fillText(card.title, CARD_W / 2, 100);
  } else if (card.title) {
    g.fillStyle = '#4a3220';
    g.font = font(38, 900, true);
    g.fillText(card.title, CARD_W / 2, 56);
    if (card.subtitle) {
      g.fillStyle = '#6b5a40';
      g.font = font(20, 500);
      g.fillText(card.subtitle, CARD_W / 2, 92);
    }
  }

  // 棋盘
  const { BY } = L;
  g.fillStyle = '#e2bd7f';
  g.beginPath();
  if (g.roundRect) g.roundRect(BX, BY, B, B, 14);
  else g.rect(BX, BY, B, B);
  g.fill();
  g.strokeStyle = '#7a5a2e';
  g.lineWidth = 1.4;
  for (let i = 0; i < 15; i++) {
    g.beginPath();
    g.moveTo(BX + PAD, BY + PAD + i * CELL);
    g.lineTo(BX + B - PAD, BY + PAD + i * CELL);
    g.stroke();
    g.beginPath();
    g.moveTo(BX + PAD + i * CELL, BY + PAD);
    g.lineTo(BX + PAD + i * CELL, BY + B - PAD);
    g.stroke();
  }
  for (const [x, y] of [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]] as const) {
    g.beginPath();
    g.arc(BX + PAD + x * CELL, BY + PAD + y * CELL, 4, 0, Math.PI * 2);
    g.fillStyle = '#7a5a2e';
    g.fill();
  }

  // 底下：左边对局信息，右边二维码，水印靠着二维码
  const fy = BY + B + 14;
  g.textAlign = 'left';
  g.fillStyle = '#3a2a10';
  card.footer.slice(0, 4).forEach((t, i) => {
    g.font = font(i === 0 ? 22 : 18, i === 0 ? 800 : 500);
    g.fillText(t, 40, fy + 30 + i * 30);
  });
  const qy = fy;
  if (card.qrUrl) {
    const { n, dark } = qrModules(card.qrUrl);
    const qx = CARD_W - 40 - QR;
    g.fillStyle = '#fff';
    g.fillRect(qx - 6, qy - 6, QR + 12, QR + 12);
    const qc = QR / n;
    g.fillStyle = '#1c1b19';
    for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (dark(r, k)) g.fillRect(qx + k * qc, qy + r * qc, Math.ceil(qc), Math.ceil(qc));
    g.textAlign = 'right';
    g.fillStyle = '#6b5a40';
    g.font = font(15, 700);
    g.fillText('群弈五子棋 · 赫兹出品', qx - 12, qy + QR - 4);
    g.font = font(13, 500);
    g.fillText('长按识别二维码打开', qx - 12, qy + QR - 26);
  }
  return c;
}

/** 棋子层：透明底的 SVG，坐标和棋盘对齐（左上角是棋盘左上角），只画前 k 手 */
export function stonesSvg(moves: readonly (Point & { stone?: Stone })[], k: number, winLine?: readonly Point[]): string {
  const win = new Set((winLine ?? []).map((p) => p.x * 15 + p.y));
  const sr = CELL * 0.46;
  let body = '';
  for (let i = 0; i < k && i < moves.length; i++) {
    const m = moves[i]!;
    const x = PAD + m.x * CELL;
    const y = PAD + m.y * CELL;
    const black = (m.stone ?? (i % 2 === 0 ? 'black' : 'white')) === 'black';
    const isWin = win.has(m.x * 15 + m.y);
    const fill = black ? '#1c1b19' : '#fbf8f1';
    const stroke = isWin ? '#f2b84b' : black ? '#000' : '#9a8a6c';
    body += `<circle cx="${x}" cy="${y}" r="${sr}" fill="${fill}" stroke="${stroke}" stroke-width="${isWin ? 4 : 1}"/>`;
    body += `<text x="${x}" y="${y + 5}" font-size="${i + 1 >= 100 ? 12 : 15}" font-weight="700" text-anchor="middle" fill="${black ? '#fff' : '#1c1b19'}" font-family="sans-serif">${i + 1}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${B}" height="${B}" viewBox="0 0 ${B} ${B}">${body}</svg>`;
}

/** 把一帧画成画布（底图 + 前 k 手），scale 用来做动图的小尺寸 */
export async function renderFrame(base: HTMLCanvasElement, card: BoardCard, k: number, scale = 1): Promise<HTMLCanvasElement> {
  const L = cardLayout(card);
  const c = document.createElement('canvas');
  c.width = Math.round(CARD_W * scale);
  c.height = Math.round(L.H * scale);
  const g = c.getContext('2d')!;
  g.drawImage(base, 0, 0, c.width, c.height);
  if (k > 0) {
    const url = URL.createObjectURL(new Blob([stonesSvg(card.moves, k, card.winLine)], { type: 'image/svg+xml' }));
    const img = await loadImage(url);
    URL.revokeObjectURL(url);
    if (img) g.drawImage(img, Math.round(L.BX * scale), Math.round(L.BY * scale), Math.round(B * scale), Math.round(B * scale));
  }
  return c;
}

/** 静态分享图（PNG data URL） */
export async function drawBoardCard(card: BoardCard): Promise<string> {
  const base = await paintBase(card);
  const frame = await renderFrame(base, card, card.moves.length);
  return frame.toDataURL('image/png');
}

/** 对局的分享图：顶上两方头像和胜负，底下对局信息 */
export function gameBoardCard(game: { id: string; colors: readonly [Stone, Stone]; moves: readonly { x: number; y: number; stone: Stone }[]; result: GameResult | null }, teams: [CardPlayer[], CardPlayer[]], roomId: string, title: string, footer: string[], winLine?: readonly Point[]): BoardCard {
  const r = game.result;
  const winner: TeamId | null = r && r.kind === 'win' ? r.winner : null;
  const sides = ([0, 1] as const).map((t) => ({ players: teams[t], color: game.colors[t], win: winner === t })) as [CardSide, CardSide];
  return { title, sides, moves: game.moves, winLine, footer, qrUrl: location.origin + gamePath(roomId, game.id) };
}
