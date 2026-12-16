/**
 * 落子动画（来自动效设计稿 roomfx）：下棋的人头像从座位跳到交叉点踩一脚（真棋子此刻出现，“咚嗒”），
 * 再跳回座位，整段 0.7 秒。同一时间只留一个：快棋时新的一步直接收掉上一步的动画。
 */
import { MOVE_LAND_MS, MOVE_MS, moveHTML } from './roomfx.ts';
import { playMove } from './roomfx-sound.ts';
import './roomfx.css';

let flying: HTMLElement | null = null;
let timer = 0;

function layer(): HTMLElement {
  let el = document.querySelector<HTMLElement>('.prop-layer');
  if (!el) {
    el = document.createElement('div');
    el.className = 'prop-layer';
    document.body.appendChild(el);
  }
  return el;
}

function clear(): void {
  flying?.remove();
  flying = null;
  window.clearTimeout(timer);
  document.querySelectorAll('.mv-away, .mv-hold').forEach((e) => e.classList.remove('mv-away', 'mv-hold'));
}

/** 座位头像里的内容（图片 / 表情 / 首字），去掉准备、皇冠这类角标 */
function faceOf(seat: HTMLElement): string {
  const c = seat.cloneNode(true) as HTMLElement;
  c.querySelectorAll('[class]').forEach((e) => {
    if (!/avatar-img|sv-emoji/.test(e.className.toString())) e.remove();
  });
  const bg = getComputedStyle(seat).backgroundColor;
  return `<div class="mv-face" style="background:${bg}">${c.innerHTML}</div>`;
}

/**
 * seat：下棋的人的座位头像；board：棋盘 svg；x、y：交叉点（0–14）。
 * 返回 false 表示没播（找不到元素），调用方自己放普通落子声。
 */
export function playMoveFx(seat: HTMLElement | null, board: SVGSVGElement | null, x: number, y: number): boolean {
  clear();
  if (!seat || !board) return false;
  const s = seat.getBoundingClientRect();
  const b = board.getBoundingClientRect();
  if (!s.width || !b.width) return false;
  // 棋盘 viewBox：边距 22、格距 24、共 15 路
  const k = b.width / (22 * 2 + 24 * 14);
  const x1 = b.left + (22 + x * 24) * k;
  const y1 = b.top + (22 + y * 24) * k;
  const wrap = document.createElement('div');
  wrap.innerHTML = moveHTML({ x0: s.left + s.width / 2, y0: s.top + s.height / 2, x1, y1, d: s.width, face: faceOf(seat) });
  flying = wrap.firstElementChild as HTMLElement;
  layer().appendChild(flying);
  void seat.offsetWidth;
  seat.classList.add('mv-away');
  board.querySelector('.stone-new')?.classList.add('mv-hold');
  playMove(MOVE_LAND_MS / 1000);
  timer = window.setTimeout(clear, MOVE_MS);
  return true;
}
