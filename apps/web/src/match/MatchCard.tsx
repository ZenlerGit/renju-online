import { MATCH_MODES, matchRules, newRating, ratingMode, ruleReady, type SiteConfig } from '@renju/core';
import { go } from '../nav.ts';
import { lastWant, useMatchInfo } from './api.ts';
import { RankBadge } from './parts.tsx';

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
  const { mode = 'casual', size = 1 } = lastWant();
  return (
    <button class="mt-card" onClick={() => go('/match')}>
      <span>
        <b>{cfg.rank ? Object.values(MATCH_MODES).join(' / ') : MATCH_MODES.casual}</b>
        <small>{info?.waiting ? `${info.waiting} 人在等` : '找个人下一局'}</small>
      </span>
      {cfg.rank && mode === 'rank' && info ? <RankBadge rating={info.ratings[ratingMode(size)] ?? newRating(cfg.rating)} cfg={cfg.rating} /> : null}
      <span class="mt-go" aria-hidden="true">›</span>
    </button>
  );
}

/** 首页的「排位匹配」：排位开着才有，点了直接进排位；没下完的匹配局在这里回去 */
export function RankHomeCard({ site }: { site: SiteConfig }) {
  const cfg = site.match;
  const on = cfg.enabled && cfg.rank && matchRules(cfg, site.rules).some((r) => ruleReady(site, r));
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
    <button class="mt-card" onClick={() => go('/match?mode=rank')}>
      <span>
        <b>排位匹配</b>
        <small>{info?.waiting ? `${info.waiting} 人在等` : '和水平差不多的人下，赢了升段'}</small>
      </span>
      {info ? <RankBadge rating={info.ratings[ratingMode(1)] ?? newRating(cfg.rating)} cfg={cfg.rating} /> : null}
      <span class="mt-go" aria-hidden="true">›</span>
    </button>
  );
}
