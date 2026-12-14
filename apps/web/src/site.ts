import { useEffect, useState } from 'preact/hooks';
import { DEFAULT_SITE_CONFIG, normalizeSiteConfig, type SiteConfig } from '@renju/core';

/**
 * 站点配置（管理后台改的东西）。整页只取一次 GET /api/site；没取到之前、取失败都用出厂默认值。
 */
let cached: SiteConfig | null = null;
let pending: Promise<SiteConfig> | null = null;
const listeners = new Set<(s: SiteConfig) => void>();

export function loadSite(): Promise<SiteConfig> {
  if (cached) return Promise.resolve(cached);
  pending ??= fetch('/api/site')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((j) => normalizeSiteConfig(j))
    .catch(() => DEFAULT_SITE_CONFIG)
    .then((s) => {
      cached = s;
      listeners.forEach((f) => f(s));
      return s;
    });
  return pending;
}

/** 当前站点配置；第一次渲染时可能是出厂默认，取到后自动刷新 */
export function useSite(): SiteConfig {
  const [site, setSite] = useState<SiteConfig>(cached ?? DEFAULT_SITE_CONFIG);
  useEffect(() => {
    listeners.add(setSite);
    void loadSite();
    return () => void listeners.delete(setSite);
  }, []);
  return site;
}

/** 后台保存后让本页重新取（管理页用） */
export function invalidateSite(): void {
  cached = null;
  pending = null;
}
