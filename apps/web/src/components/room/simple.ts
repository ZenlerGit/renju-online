import { useEffect, useState } from 'preact/hooks';
import { selectableRules, shortDuration, type SiteConfig, type SiteRule } from '@renju/core';

/** 简易模式的后台配置（站点配置的 simple 块，字段见 docs/规划-简易模式.md 第四节） */
export interface SimpleTab {
  teamSize: number;
  ruleKey: string;
  minutes: number;
}
export interface SimpleSettings {
  defaultOn: boolean;
  float: boolean;
  guide: boolean;
  tabs: SimpleTab[];
  rules: string[];
  minutes: number[];
  roomLayout: { layout: unknown; opening: unknown } | null;
}

const FACTORY: SimpleSettings = {
  defaultOn: true,
  float: false,
  guide: false,
  tabs: [
    { teamSize: 1, ruleKey: 'freestyle', minutes: 10 },
    { teamSize: 2, ruleKey: 'freestyle', minutes: 20 },
  ],
  rules: ['freestyle', 'renju'],
  minutes: [5, 10, 20, 30],
  roomLayout: null,
};

/** 站点配置里的简易模式设置；站点配置里还没有 simple 块时用出厂值 */
export function simpleSettings(site: SiteConfig): SimpleSettings {
  const raw = (site as SiteConfig & { simple?: Partial<SimpleSettings> }).simple;
  return { ...FACTORY, ...raw };
}

/** 简易模式能选的规则：按后台顺序，只留网页版启用的 */
export function simpleRules(site: SiteConfig, s: SimpleSettings): SiteRule[] {
  const all = selectableRules(site);
  return s.rules.map((k) => all.find((r) => r.key === k)).filter((r): r is SiteRule => !!r);
}

/** 步时的说法：0 是不限 */
export function stepText(seconds: number): string {
  return seconds ? shortDuration(seconds) : '不限';
}

const MODE_KEY = 'renju.mode';
const MODE_EVENT = 'renju:mode-change';

/** 这台设备现在是不是简易模式：存过就按存的，没存过按后台默认 */
export function useSimpleMode(site: SiteConfig): boolean {
  const read = () => {
    try {
      const v = localStorage.getItem(MODE_KEY);
      if (v === 'simple' || v === 'full') return v === 'simple';
    } catch {}
    return simpleSettings(site).defaultOn;
  };
  const [on, setOn] = useState(read);
  useEffect(() => {
    setOn(read());
    const upd = () => setOn(read());
    addEventListener(MODE_EVENT, upd);
    addEventListener('storage', upd);
    return () => {
      removeEventListener(MODE_EVENT, upd);
      removeEventListener('storage', upd);
    };
  }, [site]);
  return on;
}
