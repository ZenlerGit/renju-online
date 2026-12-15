import { KIND_HTML, LAUNCH_HTML, type PropVars } from './markup.ts';
import './fx.css';

/**
 * 在屏幕上播一次互动道具：道具从扔的人的头像飞出，落到被扔的人头像上。
 * 动画用的是演示板的格子坐标（229×240，被扔的人头像中心在 95,134，直径 76），
 * 这里把整个格子缩放、平移到被扔的人的头像上。
 */

export const PROP_KINDS = [
  { k: 'rose', name: '送玫瑰', icon: '🌹' },
  { k: 'coffee', name: '卡布奇诺', icon: '☕' },
  { k: 'egg', name: '扔鸡蛋', icon: '🥚' },
  { k: 'tomato', name: '扔番茄', icon: '🍅' },
  { k: 'dog', name: '扔小汪', icon: '🐶' },
  { k: 'peng', name: '扔企鹅', icon: '🐧' },
] as const;

/** 每种道具：落点中心（格子坐标）、被扔的人的反应动画、整段时长（秒） */
const SPEC: Record<string, { c: [number, number]; hit: string; end: number }> = {
  coffee: { c: [176, 90], hit: '', end: 4.0 },
  rose: { c: [125, 160], hit: '', end: 4.0 },
  egg: { c: [95, 125], hit: 'pf-flinch .55s .6s ease-out', end: 3.4 },
  tomato: { c: [95, 124], hit: 'pf-flinch .55s .6s ease-out', end: 3.4 },
  dog: { c: [97, 75], hit: 'pf-flinch .45s 1.15s ease-out', end: 3.4 },
  peng: { c: [134, 119], hit: 'pf-knock .3s 1.05s ease-in-out, pf-knock .3s 1.45s ease-in-out, pf-knock .3s 1.85s ease-in-out', end: 3.2 },
};

const WREATH_C = ['#ff5c8a', '#ff8fd1', '#ffc2e2', '#ff6b6b'];
const wreath = Array.from({ length: 12 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI * 2) / 12;
  return { l: Math.round(60 + Math.cos(a) * 52 - 8), t: Math.round(60 + Math.sin(a) * 52 - 8), d: (0.85 + i * 0.06).toFixed(2), c: WREATH_C[i % 4]! };
});
const petals = Array.from({ length: 7 }, (_, i) => ({ dx: Math.round((i - 3) * 14), dy: Math.round(-30 - (i % 3) * 14), d: 0.75 }));
const spray = Array.from({ length: 10 }, (_, i) => {
  const a = (i * 36 * Math.PI) / 180;
  const r = 46 + (i % 3) * 10;
  return { s: 6 + (i % 3) * 3, dx: Math.round(Math.cos(a) * r), dy: Math.round(Math.sin(a) * r + 12) };
});

function center(el: Element): { x: number; y: number; d: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, d: Math.min(r.width, r.height) };
}

function layer(): HTMLElement {
  let l = document.querySelector<HTMLElement>('.prop-layer');
  if (!l) {
    l = document.createElement('div');
    l.className = 'prop-layer';
    l.setAttribute('aria-hidden', 'true');
    document.body.appendChild(l);
  }
  return l;
}

/** 给元素临时加一段动画，播完恢复原来的 */
function pulse(el: HTMLElement | null, anim: string, ms: number) {
  if (!el || !anim) return;
  el.style.animation = anim;
  window.setTimeout(() => {
    if (el.style.animation === anim) el.style.animation = '';
  }, ms);
}

/**
 * from：扔的人头像元素（不在屏幕上就传 null，道具从屏幕右上角飞进来）
 * to：被扔的人头像元素（null 就落在棋盘中间）
 */
export function playProp(kind: string, from: HTMLElement | null, to: HTMLElement | null): void {
  const spec = SPEC[kind];
  const html = KIND_HTML[kind];
  if (!spec || !html) return;
  const board = document.querySelector('.board');
  const T = to ? center(to) : board ? { ...center(board), d: 76 } : { x: innerWidth / 2, y: innerHeight / 2, d: 76 };
  const sc = Math.max(0.6, Math.min(1, T.d / 76));
  // 动画大多往头像右边展开；头像在屏幕右半边时整段左右镜像，免得被屏幕边裁掉
  const flip = T.x > innerWidth / 2;
  const dir = flip ? -1 : 1;
  const left = T.x - dir * 95 * sc;
  const top = T.y - 134 * sc;
  /** 屏幕坐标 → 格子坐标 */
  const toStage = (x: number, y: number): [number, number] => [(dir * (x - left)) / sc, (y - top) / sc];

  let S: [number, number];
  let lift: number;
  let s0: number;
  if (from) {
    const F = center(from);
    S = toStage(F.x, F.y);
    lift = 70;
    s0 = 0.45;
  } else {
    S = toStage(flip ? -30 : innerWidth + 30, -30);
    lift = 24;
    s0 = 1;
  }
  const sx = Math.round(S[0] - spec.c[0]);
  const sy = Math.round(S[1] - spec.c[1]);
  const v: PropVars = { f: { sx, sy, mx: Math.round(sx / 2), my: Math.round(sy / 2 - lift) }, s0, wreath, petals, spray };

  const stage = document.createElement('div');
  stage.className = 'prop-stage';
  stage.style.cssText = `left:${left}px;top:${top}px;transform:scale(${dir * sc}, ${sc});`;
  stage.innerHTML = `<div style="position:absolute;inset:0;animation:pf-fadeEnd .5s ${spec.end}s forwards">${html(v)}</div>`;
  // 镜像时把文字（气泡、符号）再翻回来；单独的 transform 和动画用的 scale 属性互不影响
  if (flip) stage.querySelectorAll<HTMLElement>('div').forEach((el) => {
    if (!el.childElementCount && el.textContent?.trim()) el.style.transform = 'scaleX(-1)';
  });
  const l = layer();
  l.appendChild(stage);

  if (from) {
    const F = center(from);
    const ring = document.createElement('div');
    ring.className = 'prop-stage';
    ring.style.cssText = `left:${F.x - 22}px;top:${F.y - 22}px;width:44px;height:44px;`;
    ring.innerHTML = LAUNCH_HTML;
    l.appendChild(ring);
    window.setTimeout(() => ring.remove(), 700);
    pulse(from, 'pf-throwPop .35s ease-out', 400);
  }
  pulse(to, spec.hit, (spec.end + 0.2) * 1000);
  window.setTimeout(() => stage.remove(), (spec.end + 0.7) * 1000);
}

/**
 * 观众没有座位：扔给观众（或观众扔出）时，底栏的“观战”按钮临时变成他的头像和名字，
 * 道具落在这里，播完再变回按钮。盖在按钮正上方，不挡别的地方。
 */
export function ghostAvatar(person: { nickname: string; avatar?: string }, _slot: 'target' | 'thrower', ms: number): HTMLElement | null {
  const btn = document.querySelector<HTMLElement>('[data-spec-btn]');
  if (!btn) return null;
  const r = btn.getBoundingClientRect();
  const g = document.createElement('div');
  g.className = 'prop-ghost';
  g.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;animation:pf-ghost-in .3s cubic-bezier(.3,1.5,.5,1) both, pf-ghost-out .3s ${ms / 1000}s forwards`;
  const circle = document.createElement('div');
  circle.className = 'prop-ghost-circle';
  const img = person.avatar && /^u:[0-9a-f]{16}\.(webp|jpg|png)$/.test(person.avatar) ? `/avatars/${person.avatar.slice(2)}` : null;
  if (img) {
    const el = document.createElement('img');
    el.className = 'avatar-img';
    el.src = img;
    el.alt = '';
    circle.appendChild(el);
  } else circle.textContent = person.avatar || Array.from(person.nickname)[0] || '?';
  if (!person.avatar) circle.classList.add('letter');
  const name = document.createElement('div');
  name.className = 'prop-ghost-name';
  name.textContent = person.nickname;
  g.append(circle, name);
  layer().appendChild(g);
  window.setTimeout(() => g.remove(), ms + 400);
  return circle;
}
