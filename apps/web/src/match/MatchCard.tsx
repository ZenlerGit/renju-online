import { MATCH_STYLES, matchRules, newRating, ratingMode, ruleReady, type SiteConfig } from '@renju/core';
import { go } from '../nav.ts';
import { lastWant, useMatchInfo } from './api.ts';
import { RankBadge } from './parts.tsx';

const HINT = { quick: '点一下就开', rank: '找水平相近的人', pick: '规则、快慢、人数自己挑', board: '看看谁在等' };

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
  const rule = rules.find((r) => r.key === lastWant().rules?.[0]) ?? rules[0]!;
  return (
    <button class="mt-card" onClick={() => go('/match')}>
      <span>
        <b>{cfg.style === 'quick' ? '快速匹配' : MATCH_STYLES[cfg.style].name}</b>
        <small>{info?.waiting ? `${info.waiting} 人在等` : HINT[cfg.style]}</small>
      </span>
      {cfg.style === 'rank' && info ? <RankBadge rating={info.ratings[ratingMode(rule.key, lastWant().sizes?.[0] ?? 1)] ?? newRating(cfg.rating)} cfg={cfg.rating} /> : null}
      <span class="mt-go" aria-hidden="true">›</span>
    </button>
  );
}
