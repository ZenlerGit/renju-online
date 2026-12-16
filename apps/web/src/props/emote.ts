/**
 * 发表情：发的人头像整个变成一张会动的表情脸，2.7 秒后变回来（动画和音效来自动效设计稿 roomfx）。
 * 表情脸盖在头像上方的浮层里，不受座位头像裁切，可以往外溢出一点（怒气、问号、Zz、泪珠）。
 */
import type { EmoteKind } from '@renju/core';
import { EMOTE_FX, EMOTE_MS as FX_MS } from './roomfx.ts';
import { playEmoteSound } from './roomfx-sound.ts';
import './roomfx.css';

export const EMOTE_MS = FX_MS;

function layer(): HTMLElement {
  let el = document.querySelector<HTMLElement>('.prop-layer');
  if (!el) {
    el = document.createElement('div');
    el.className = 'prop-layer';
    document.body.appendChild(el);
  }
  return el;
}

/** 同一个头像上只留一张脸：再发就换掉 */
const live = new Map<HTMLElement, { el: HTMLElement; timer: number }>();

export function playEmote(kind: EmoteKind, target: HTMLElement): void {
  const fx = EMOTE_FX.find((e) => e.id === kind);
  const r = target.getBoundingClientRect();
  if (!fx || !r.width) return;
  const old = live.get(target);
  if (old) {
    old.el.remove();
    window.clearTimeout(old.timer);
  }
  const d = Math.min(r.width, r.height);
  const host = document.createElement('div');
  host.className = 'emote-host';
  host.style.cssText = `left:${r.left + r.width / 2 - d / 2}px;top:${r.top + r.height / 2 - d / 2}px;width:${d}px;height:${d}px`;
  host.innerHTML = fx.html;
  host.querySelector<HTMLElement>('.em-face')!.style.fontSize = `${d}px`;
  layer().appendChild(host);
  playEmoteSound(kind);
  const timer = window.setTimeout(() => {
    host.remove();
    live.delete(target);
  }, EMOTE_MS);
  live.set(target, { el: host, timer });
}
