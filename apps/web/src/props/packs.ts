/**
 * 网页端的素材包：站点配置里的表情、道具（自定义的）。内置的 id 还是走原来的代码画面。
 * site.ts 取到配置时调 setActivePacks，播放和选择菜单都从这里读。
 */
import { EMOTES, EMOTE_KINDS, customEmoteOf, customPropOf, type PackFile } from '@renju/core';

let active: PackFile[] = [];
export function setActivePacks(p: PackFile[]): void {
  active = p;
}
export function activePacks(): PackFile[] {
  return active;
}

export function isEmoteKind(k: string): boolean {
  return (EMOTE_KINDS as readonly string[]).includes(k) || customEmoteOf(active, k) !== null;
}
export function isCustomProp(k: string): boolean {
  return customPropOf(active, k) !== null;
}
/** 自定义道具的声音用它指定的内置音效；内置道具就是自己 */
export function propSoundOf(k: string): string {
  return customPropOf(active, k)?.sound ?? k;
}

/** 表情选择菜单：内置 + 自定义 */
export function emotePicks(): { k: string; name: string; icon: string }[] {
  const builtin = EMOTE_KINDS.map((k) => ({ k, name: EMOTES[k].name, icon: EMOTES[k].icon }));
  const custom = active.flatMap((p) => (p.type === 'emote' ? p.items.map((it) => ({ k: it.id, name: (it as { name: string }).name, icon: '🙂' })) : []));
  return [...builtin, ...custom];
}

/** 道具选择菜单：内置 + 自定义（内置的列表由 play.ts 的 PROP_KINDS 给出） */
export function propPicks(builtin: readonly { k: string; name: string; icon: string }[]): { k: string; name: string; icon: string }[] {
  const custom = active.flatMap((p) => (p.type === 'prop' ? p.items.map((it) => ({ k: it.id, name: (it as { name: string }).name, icon: (it as { icon: string }).icon })) : []));
  return [...builtin, ...custom];
}
