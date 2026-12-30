import { useEffect, useState } from 'preact/hooks';
import type { SiteConfig } from '@renju/core';
import { setTrackedMode, track, trackedMode } from './track.ts';

/** 简易模式暂时关掉：关着时全站只有完整模式，入口都不出现。以后彻底删的时候连这个开关一起删。 */
export const SIMPLE_MODE_OPEN = false;

/** 这台设备用简易模式还是完整模式（存在本机；房间本身不分） */
export type Mode = 'simple' | 'full';

const KEY = 'renju.mode';
const EVENT = 'renju:mode-change';

/** 存过就按存的，没存过按后台「新来的人默认简易」 */
export function getMode(site: SiteConfig): Mode {
  const m = readMode(site);
  setTrackedMode(m);
  return m;
}

function readMode(site: SiteConfig): Mode {
  if (!SIMPLE_MODE_OPEN) return 'full';
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'simple' || v === 'full') return v;
  } catch {}
  return site.simple.defaultOn ? 'simple' : 'full';
}

export function setMode(mode: Mode): void {
  if (!SIMPLE_MODE_OPEN) return;
  const from = trackedMode();
  try {
    localStorage.setItem(KEY, mode);
  } catch {}
  setTrackedMode(mode);
  track('mode_switch', { from, to: mode, where: location.pathname.startsWith('/r/') ? 'room' : 'home' });
  dispatchEvent(new Event(EVENT));
}

/** 当前模式，切换时（本页或别的标签页）跟着变 */
export function useMode(site: SiteConfig): Mode {
  const [mode, set] = useState(() => getMode(site));
  useEffect(() => {
    const upd = () => set(getMode(site));
    upd();
    addEventListener(EVENT, upd);
    addEventListener('storage', upd);
    return () => {
      removeEventListener(EVENT, upd);
      removeEventListener('storage', upd);
    };
  }, [site]);
  return mode;
}
