import { setActivePacks } from './props/packs.ts';
import { useEffect, useState } from 'preact/hooks';
import { DEFAULT_SITE_CONFIG, normalizeSiteConfig, type SiteConfig } from '@renju/core';

/**
 * 站点配置（管理后台改的东西）。整页只取一次 GET /api/site；没取到之前、取失败都用出厂默认值。
 */
let cached: SiteConfig | null = null;
let pending: Promise<SiteConfig> | null = null;
/** /api/site 原样的返回，给配置以外的字段用（比如 vcfPkCounts） */
let raw: Record<string, unknown> = {};
const listeners = new Set<(s: SiteConfig) => void>();

export function loadSite(): Promise<SiteConfig> {
  if (cached) return Promise.resolve(cached);
  pending ??= fetch('/api/site')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j) => {
      raw = j && typeof j === 'object' ? (j as Record<string, unknown>) : {};
      return normalizeSiteConfig(j);
    })
    .catch(() => DEFAULT_SITE_CONFIG)
    .then((s) => {
      cached = s;
      setActivePacks(s.packs ?? []);
      listeners.forEach((f) => f(s));
      return s;
    });
  return pending;
}

/** /api/site 里站点配置以外的字段，和 loadSite 共用同一次请求 */
export async function loadSiteExtra(): Promise<Record<string, unknown>> {
  await loadSite();
  return raw;
}

/** 当前站点配置；第一次渲染时可能是出厂默认，取到后自动刷新 */
export function useSite(): SiteConfig {
  const [site, setSite] = useState<SiteConfig>(cached ?? DEFAULT_SITE_CONFIG);
  useEffect(() => {
    listeners.add(setSite);
    // 配置可能在这次渲染之后、开始监听之前就到了，所以拿到后自己也设一次
    void loadSite().then(setSite);
    return () => void listeners.delete(setSite);
  }, []);
  return site;
}

/** 不等网络：已经取到就用取到的，没有就出厂默认值（朗读这类同步判断用） */
export function siteNow(): SiteConfig {
  return cached ?? DEFAULT_SITE_CONFIG;
}

/** 后台保存后让本页重新取（管理页用） */
export function invalidateSite(): void {
  cached = null;
  pending = null;
}
