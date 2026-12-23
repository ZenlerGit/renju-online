import qrcode from 'qrcode-generator';
import { avatarImage, type GameView, type TeamId } from '@renju/core';
import { gamePath } from '../../shareGame.ts';

/** 对局图上的一个人 */
export interface CardPlayer {
  name: string;
  avatar?: string;
  bot?: boolean;
  me?: boolean;
}

export interface GameCard {
  game: GameView;
  roomId: string;
  /** 两队的人（按队伍顺序），每队最多画 4 个 */
  teams: [CardPlayer[], CardPlayer[]];
  title: string;
  info: string;
  winLine?: readonly { x: number; y: number }[];
}

const W = 720;
const H = 1120;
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

/**
 * 画一张对局图（PNG data URL）：上面是胜负和两队头像（赢的一队靠上、输的一队往下错开半个头像），
 * 中间是带手数的整盘棋（连五描金边），下面是看这盘棋的二维码和水印。
 */
export async function drawGameCard(card: GameCard): Promise<string> {
  const { game } = card;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4ecdc';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#4a3220';
  g.fillRect(0, 0, W, 340);

  g.textBaseline = 'alphabetic';
  g.fillStyle = '#f2b84b';
  g.font = font(64, 900, true);
  g.textAlign = 'center';
  g.fillText(card.title, W / 2, 80);
  g.fillStyle = '#e9d9bb';
  g.font = font(22, 500);
  g.fillText(card.info, W / 2, 114);

  // 两队头像
  const r = game.result;
  const winner: TeamId | null = r && r.kind === 'win' ? r.winner : null;
  const AV = 72;
  const imgs = await Promise.all(card.teams.flat().map((p) => (avatarImage(p.avatar) && !p.bot ? loadImage(avatarImage(p.avatar)!) : Promise.resolve(null))));
  let k = 0;
  const drawTeam = (t: TeamId, right: boolean, y: number) => {
    const list = card.teams[t].slice(0, 4);
    const stone = game.colors[t];
    const step = AV + 18;
    list.forEach((p, i) => {
      const img = imgs[k + i] ?? null;
      const cx = right ? W - 60 - AV / 2 - (list.length - 1 - i) * step : 60 + AV / 2 + i * step;
      g.save();
      g.beginPath();
      g.arc(cx, y, AV / 2, 0, Math.PI * 2);
      g.fillStyle = p.bot ? '#6a6156' : '#fff7e6';
      g.fill();
      g.clip();
      if (img) g.drawImage(img, cx - AV / 2, y - AV / 2, AV, AV);
      else {
        g.fillStyle = p.bot ? '#fff' : '#5a4630';
        g.font = font(p.avatar && !p.bot ? 40 : 30, 800);
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(p.bot ? '机' : p.avatar || Array.from(p.name)[0] || '?', cx, y + 2);
      }
      g.restore();
      g.lineWidth = 4;
      g.strokeStyle = t === winner ? '#f2b84b' : '#8a7458';
      g.beginPath();
      g.arc(cx, y, AV / 2, 0, Math.PI * 2);
      g.stroke();
      // 执子
      g.beginPath();
      g.arc(cx + AV / 2 - 8, y + AV / 2 - 8, 12, 0, Math.PI * 2);
      g.fillStyle = stone === 'black' ? '#1c1b19' : '#fbf8f1';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = '#fff';
      g.stroke();
      g.textBaseline = 'alphabetic';
      g.textAlign = 'center';
      g.fillStyle = '#f4ecdc';
      g.font = font(18, 600);
      const name = Array.from(p.name).slice(0, 5).join('') + (p.me ? '（我）' : '');
      g.fillText(name, cx, y + AV / 2 + 26);
    });
    k += card.teams[t].length;
  };
  // 左边执黑、右边执白；赢的一队高一截，头顶奖杯（和棋一样高）
  const top = 206;
  const leftTeam: TeamId = game.colors[0] === 'black' ? 0 : 1;
  const yOf = (t: TeamId) => (winner === null || winner === t ? top : top + AV / 2);
  // 按队伍顺序取头像图，所以先画 0 队再画 1 队
  drawTeam(0, leftTeam !== 0, yOf(0));
  drawTeam(1, leftTeam !== 1, yOf(1));
  if (winner !== null) {
    const n = Math.min(4, card.teams[winner].length);
    const span = (n - 1) * (AV + 18);
    const cx = winner === leftTeam ? 60 + AV / 2 + span / 2 : W - 60 - AV / 2 - span / 2;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = font(44, 400);
    g.fillText('🏆', cx, top - AV / 2 - 26);
    g.textBaseline = 'alphabetic';
  }

  // 棋盘
  const B = 640;
  const bx = (W - B) / 2;
  const by = 360;
  const n = 15;
  const pad = 28;
  const cell = (B - pad * 2) / (n - 1);
  g.fillStyle = '#e2bd7f';
  g.beginPath();
  if (g.roundRect) g.roundRect(bx, by, B, B, 16);
  else g.rect(bx, by, B, B);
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
  game.moves.forEach((m, i) => {
    const x = bx + pad + m.x * cell;
    const y = by + pad + m.y * cell;
    g.beginPath();
    g.arc(x, y, sr, 0, Math.PI * 2);
    g.fillStyle = m.stone === 'black' ? '#1c1b19' : '#fbf8f1';
    g.fill();
    g.lineWidth = win.has(m.x * 15 + m.y) ? 4 : 1;
    g.strokeStyle = win.has(m.x * 15 + m.y) ? '#f2b84b' : m.stone === 'black' ? '#000' : '#9a8a6c';
    g.stroke();
    g.fillStyle = m.stone === 'black' ? '#fff' : '#1c1b19';
    g.font = font(i + 1 >= 100 ? 13 : 16, 700);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(i + 1), x, y + 1);
  });
  g.textBaseline = 'alphabetic';

  // 二维码：看这盘棋
  const q = qrcode(0, 'M');
  q.addData(location.origin + gamePath(card.roomId, game.id));
  q.make();
  const qn = q.getModuleCount();
  const qs = 120;
  const qx = 40;
  const qy = H - qs - 40;
  g.fillStyle = '#fff';
  g.fillRect(qx - 8, qy - 8, qs + 16, qs + 16);
  const qc = qs / qn;
  g.fillStyle = '#1c1b19';
  for (let r2 = 0; r2 < qn; r2++) for (let k2 = 0; k2 < qn; k2++) if (q.isDark(r2, k2)) g.fillRect(qx + k2 * qc, qy + r2 * qc, Math.ceil(qc), Math.ceil(qc));
  g.textAlign = 'left';
  g.fillStyle = '#3a2a10';
  g.font = font(28, 800);
  g.fillText('五子棋多人混战', qx + qs + 28, qy + 44);
  g.fillStyle = '#6b5a40';
  g.font = font(20, 500);
  g.fillText('长按识别二维码，看这盘棋', qx + qs + 28, qy + 82);
  g.globalAlpha = 0.7;
  g.font = font(16, 700);
  g.fillText('赫 兹 出 品 · 必 属 精 品', qx + qs + 28, qy + 116);
  g.globalAlpha = 1;
  return c.toDataURL('image/png');
}
