import type { EnergyPlay } from '@renju/core';
import { loadSite, siteNow } from '../site.ts';
import { act, EconomyError, energyLeftMs, loadEconomy, newRef, startAd } from './api.ts';

/** 屏幕正中要弹的：体力不够、正在放广告。由 EconomyHost 画 */
export type Popup = ({ kind: 'energy'; play: EnergyPlay; need: number } | { kind: 'ad'; seconds: number }) & { done: (ok: boolean) => void };

let popup: Popup | null = null;
let draw: ((p: Popup | null) => void) | null = null;
export function onPopup(f: (p: Popup | null) => void): () => void {
  draw = f;
  f(popup);
  return () => void (draw = null);
}
function show(p: { kind: 'energy'; play: EnergyPlay; need: number } | { kind: 'ad'; seconds: number }): Promise<boolean> {
  return new Promise((ok) => {
    const under = popup;
    popup = { ...p, done: (v) => { popup = under; draw?.(popup); ok(v); } };
    draw?.(popup);
  });
}

/** 体力不够时问要不要补，补上了返回 true */
export const askEnergy = (play: EnergyPlay): Promise<boolean> => show({ kind: 'energy', play, need: siteNow().economy.energy.plays[play].cost });

/** 看一段广告换体力。现在放的是占位画面；接真广告时在这里换成平台的播放 */
export async function watchAd(): Promise<boolean> {
  const { ad, seconds } = await startAd();
  if (!(await show({ kind: 'ad', seconds }))) return false;
  await act('ad-done', { ad });
  return true;
}

/** 开始玩：扣体力，不够就问要不要补。不玩了返回 false；没连上服务器照样让玩 */
export async function startPlay(play: 'puzzle' | 'challenge', ref = newRef()): Promise<boolean> {
  if (!(await loadSite()).economy.enabled) return true;
  for (;;) {
    try {
      await act('play', { play, ref });
      return true;
    } catch (e) {
      if ((e as EconomyError).status !== 402) return true;
    }
    await loadEconomy().catch(() => {});
    if (!(await askEnergy(play))) return false;
  }
}

/** 还有多久 +1，写成 3:07 */
export function nextText(): string {
  const s = Math.ceil(energyLeftMs() / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
