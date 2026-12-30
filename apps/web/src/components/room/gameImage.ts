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
 * 静态分享图的版式：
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

const CARD_W = 720;
/** 棋盘边长（像素）。paintBoard、paintStone 都按这个大小从 0,0 画起，要别的位置和大小先 translate / scale */
export const BOARD_PX = 640;
const B = BOARD_PX;
const BX = (CARD_W - B) / 2;
const PAD = 26;
const CELL = (B - PAD * 2) / 14;
const FOOT = 150;
const QR = 110;

/** 棋盘格（不含棋子）；radius 是四角圆角 */
export function paintBoard(g: CanvasRenderingContext2D, radius = 0): void {
  g.fillStyle = '#e2bd7f';
  g.beginPath();
  if (radius && g.roundRect) g.roundRect(0, 0, B, B, radius);
  else g.rect(0, 0, B, B);
  g.fill();
  g.strokeStyle = '#7a5a2e';
  g.lineWidth = 1.4;
  for (let i = 0; i < 15; i++) {
    g.beginPath();
    g.moveTo(PAD, PAD + i * CELL);
    g.lineTo(B - PAD, PAD + i * CELL);
    g.stroke();
    g.beginPath();
    g.moveTo(PAD + i * CELL, PAD);
    g.lineTo(PAD + i * CELL, B - PAD);
    g.stroke();
  }
  g.fillStyle = '#7a5a2e';
  for (const [x, y] of [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]] as const) {
    g.beginPath();
    g.arc(PAD + x * CELL, PAD + y * CELL, 4, 0, Math.PI * 2);
    g.fill();
  }
}

/** 第 i 手（从 0 数）的棋子：标手数，连五里的描金边 */
export function paintStone(g: CanvasRenderingContext2D, card: Pick<BoardCard, 'moves' | 'winLine'>, i: number): void {
  const m = card.moves[i]!;
  const x = PAD + m.x * CELL;
  const y = PAD + m.y * CELL;
  const black = (m.stone ?? (i % 2 === 0 ? 'black' : 'white')) === 'black';
  const win = card.winLine?.some((p) => p.x === m.x && p.y === m.y);
  g.beginPath();
  g.arc(x, y, CELL * 0.46, 0, Math.PI * 2);
  g.fillStyle = black ? '#1c1b19' : '#fbf8f1';
  g.fill();
  g.lineWidth = win ? 4 : 1;
  g.strokeStyle = win ? '#f2b84b' : black ? '#000' : '#9a8a6c';
  g.stroke();
  g.fillStyle = black ? '#fff' : '#1c1b19';
  g.font = `700 ${i >= 99 ? 12 : 15}px sans-serif`;
  g.textAlign = 'center';
  g.fillText(String(i + 1), x, y + 5);
}

/** 第 i 手的棋子占的那一格（棋盘坐标），比棋子大一圈 */
export function stoneBox(m: Point): { x: number; y: number; size: number } {
  return { x: PAD + (m.x - 0.55) * CELL, y: PAD + (m.y - 0.55) * CELL, size: CELL * 1.1 };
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

/** 静态分享图（PNG data URL） */
export async function drawBoardCard(card: BoardCard): Promise<string> {
  const BY = card.sides ? 150 : 118; // 头部高度：没有头像的更矮
  const c = document.createElement('canvas');
  c.width = CARD_W;
  c.height = BY + B + FOOT;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4ecdc';
  g.fillRect(0, 0, CARD_W, c.height);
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
      const AV = Math.min(72, Math.floor((half - (n - 1) * 8) / n));
      const cy = 72;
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
      g.fillText(names, si === 0 ? 20 : CARD_W - 20, 72 + AV / 2 + 22);
      k += side.players.length;
    });
    // 中间：胜负
    g.textAlign = 'center';
    g.fillStyle = '#4a3220';
    g.font = font(34, 900, true);
    g.fillText(card.title, CARD_W / 2, 90);
  } else {
    g.fillStyle = '#4a3220';
    g.font = font(38, 900, true);
    g.fillText(card.title, CARD_W / 2, 56);
    if (card.subtitle) {
      g.fillStyle = '#6b5a40';
      g.font = font(20, 500);
      g.fillText(card.subtitle, CARD_W / 2, 92);
    }
  }

  g.save();
  g.translate(BX, BY);
  paintBoard(g, 14);
  for (let i = 0; i < card.moves.length; i++) paintStone(g, card, i);
  g.restore();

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
  return c.toDataURL('image/png');
}

/** 对局的分享图：顶上两方头像和胜负，底下对局信息 */
export function gameBoardCard(game: { id: string; colors: readonly [Stone, Stone]; moves: readonly { x: number; y: number; stone: Stone }[]; result: GameResult | null }, teams: [CardPlayer[], CardPlayer[]], roomId: string, title: string, footer: string[], winLine?: readonly Point[]): BoardCard {
  const r = game.result;
  const winner: TeamId | null = r && r.kind === 'win' ? r.winner : null;
  const sides = ([0, 1] as const).map((t) => ({ players: teams[t], color: game.colors[t], win: winner === t })) as [CardSide, CardSide];
  return { title, sides, moves: game.moves, winLine, footer, qrUrl: location.origin + gamePath(roomId, game.id) };
}
