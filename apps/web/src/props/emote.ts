/**
 * 发表情：发的人头像整个变成一张会动的表情脸，2.7 秒后变回来（动画和音效来自动效设计稿 roomfx）。
 * 表情脸盖在头像上方的浮层里，不受座位头像裁切，可以往外溢出一点（怒气、问号、Zz、泪珠）。
 */
import type { EmoteKind } from '@renju/core';
import { customEmoteOf, type PackFile } from '@renju/core';
import { EMOTE_FX, EMOTE_MS as FX_MS } from './roomfx.ts';
import { activePacks } from './packs.ts';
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

/** 自定义表情：有自己的 svg 就用它，没有就用同声音的内置脸 */
function customFace(packs: PackFile[], kind: string): { html: string; sound: string; ms: number } | null {
  const c = customEmoteOf(packs, kind);
  if (!c) return null;
  const html = c.svg
    ? `<div class="em-face" style="display:block">${c.svg.replace(/^\s*<svg/i, '<svg style="width:100%;height:100%;display:block"')}</div>`
    : (EMOTE_FX.find((e) => e.id === c.sound)?.html ?? '');
  return { html, sound: c.sound, ms: c.durationMs };
}

export function playEmote(kind: string, target: HTMLElement): void {
  const custom = customFace(activePacks(), kind);
  const fx = custom ? { html: custom.html } : EMOTE_FX.find((e) => e.id === kind);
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
  playEmoteSound(custom ? custom.sound : kind);
  const timer = window.setTimeout(() => {
    host.remove();
    live.delete(target);
  }, custom ? custom.ms : EMOTE_MS);
  live.set(target, { el: host, timer });
}
