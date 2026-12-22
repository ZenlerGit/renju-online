import { signal } from '@preact/signals';
import type { SiteConfig } from '@renju/core';
import type { Section } from './shared.tsx';

/** 后台主界面的状态：服务器上的配置、正在编辑的草稿、当前页、提示 */
export function createConsoleStore() {
  return {
    saved: signal<SiteConfig | null>(null),
    draft: signal<SiteConfig | null>(null),
    section: signal<Section>('rules'),
    /** 正在编辑的规则 */
    editing: signal<string | null>(null),
    busy: signal(false),
    toast: signal<{ kind: 'ok' | 'err'; text: string } | null>(null),
    /** 改动记录要重新拉时加 1 */
    logTick: signal(0),
    searchQuery: signal(''),
  };
}

export type ConsoleStore = ReturnType<typeof createConsoleStore>;
