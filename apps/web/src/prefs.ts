import { useEffect, useState } from 'preact/hooks';
import { BOARD_SKINS, fullPrefValues, PICK_PRESET_KEYS, type BoardSkinId, type PickPreset, type PrefKey, type PrefSwitch, type PrefValues, type SiteConfig } from '@renju/core';
import { getForbiddenHints, getViewPref, hasForbiddenHintsPref, setForbiddenHints, setViewPref } from './identity.ts';
import { applySound, hasMutePref, isMutedPref, setMuted } from './sound.ts';
import { getMode, useMode, type Mode } from './mode.ts';

/**
 * 个人设置（齿轮菜单里的项）：存在本机。
 * 完整模式全部显示，没改过的用 site.defaults；简易模式只显示后台 simple.menu.show 里的，
 * 显示的玩家改过按玩家的、没改过用 simple.menu.values，不显示的一律用 simple.menu.values。
 * 新玩家选的游玩方式（PICK_PRESET_KEYS 那几项）存过以后，简易模式也显示，玩家能改回来。
 */
type ValueKey = keyof PrefValues;
const EVENT = 'renju:prefs-change';
const SKIN_KEY = 'renju.board-skin';

function stored(k: ValueKey): PrefValues[ValueKey] | null {
  try {
    if (k === 'skin') {
      const v = localStorage.getItem(SKIN_KEY);
      return v && v in BOARD_SKINS ? (v as BoardSkinId) : null;
    }
  } catch {
    return null;
  }
  if (k === 'hints') return hasForbiddenHintsPref() ? getForbiddenHints() : null;
  if (k === 'sound') return hasMutePref() ? !isMutedPref() : null;
  return getViewPref(k);
}

export function prefShown(site: SiteConfig, mode: Mode, k: PrefKey): boolean {
  return mode === 'full' || site.simple.menu.show.includes(k) || PICK_PRESET_KEYS.some((x) => x === k && stored(x) !== null);
}

export function prefValue<K extends ValueKey>(site: SiteConfig, mode: Mode, k: K): PrefValues[K] {
  const def = mode === 'full' ? fullPrefValues(site) : site.simple.menu.values;
  if (!prefShown(site, mode, k)) return def[k];
  return (stored(k) as PrefValues[K] | null) ?? def[k];
}

export function setPref<K extends ValueKey>(k: K, v: PrefValues[K]): void {
  if (k === 'skin') {
    try {
      localStorage.setItem(SKIN_KEY, v as string);
    } catch {}
  } else if (k === 'hints') setForbiddenHints(v as boolean);
  else if (k === 'sound') setMuted(!v);
  else setViewPref(k as Exclude<PrefSwitch, 'hints' | 'sound'>, v as boolean);
  dispatchEvent(new Event(EVENT));
}

/** 新玩家选了游玩方式：把这一套开关写到本机 */
export function applyPickPreset(preset: PickPreset): void {
  for (const k of PICK_PRESET_KEYS) setPref(k, preset[k]);
}

/** 把主题和声音按当前模式的设置用上（棋盘主题挂在 <html data-skin>，声音在 sound.ts） */
export function applyPrefs(site: SiteConfig): void {
  const mode = getMode(site);
  document.documentElement.dataset.skin = prefValue(site, mode, 'skin');
  applySound(prefValue(site, mode, 'sound'));
}

export interface Prefs {
  mode: Mode;
  get: <K extends ValueKey>(k: K) => PrefValues[K];
  shown: (k: PrefKey) => boolean;
  set: typeof setPref;
}

/** 当前模式下的个人设置；本页或别的标签页改了跟着变 */
export function usePrefs(site: SiteConfig): Prefs {
  const mode = useMode(site);
  const [, tick] = useState(0);
  useEffect(() => {
    const upd = () => tick((n) => n + 1);
    addEventListener(EVENT, upd);
    addEventListener('storage', upd);
    return () => {
      removeEventListener(EVENT, upd);
      removeEventListener('storage', upd);
    };
  }, []);
  return { mode, get: (k) => prefValue(site, mode, k), shown: (k) => prefShown(site, mode, k), set: setPref };
}

/** 挂在整个网页上：站点配置、模式、设置变了就重新用上主题和声音 */
export function usePrefSync(site: SiteConfig): void {
  const p = usePrefs(site);
  const skin = p.get('skin');
  const sound = p.get('sound');
  useEffect(() => applyPrefs(site), [site, p.mode, skin, sound]);
}
