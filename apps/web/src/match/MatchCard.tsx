import { MATCH_MODES, matchRules, ruleReady, type SiteConfig } from '@renju/core';
import { go } from '../nav.ts';
import { lastWant, useMatchInfo } from './api.ts';
import { StarBadge } from './Stars.tsx';

/** 对战页上的匹配入口；没下完的匹配局在这里回去 */
export function MatchCard({ site }: { site: SiteConfig }) {
  const cfg = site.match;
  const rules = matchRules(cfg, site.rules).filter((r) => ruleReady(site, r));
  const on = cfg.enabled && rules.length > 0;
  const info = useMatchInfo(on, 5_000);
  if (!on) return null;
  if (info?.roomId) {
    return (
      <a class="mt-card" href={`/r/${info.roomId}`}>
        <span><b>回到对局</b><small>你有一局还没下完</small></span>
        <span class="mt-go" aria-hidden="true">›</span>
      </a>
    );
  }

  return (
    <button class="mt-card" onClick={() => go('/match')}>
      <span>
        <b>{cfg.rank ? Object.values(MATCH_MODES).join(' / ') : MATCH_MODES.casual}</b>
        <small>{info?.waiting ? `${info.waiting} 人在等` : '找个人下一局'}</small>
      </span>
      {info?.season && lastWant().mode === 'rank' ? <StarBadge r={info.season.rank} /> : null}
      <span class="mt-go" aria-hidden="true">›</span>
    </button>
  );
}
