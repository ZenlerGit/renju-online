import { useState } from 'preact/hooks';
import { matchRules, recordLabel, ruleReady, type MatchSize, type SiteConfig } from '@renju/core';
import { go } from '../nav.ts';
import { lastQuick, QUICK_URL, saveQuick, useMatchInfo } from './api.ts';
import { RulePicks } from './parts.tsx';

/** 对战页最上面的「快速开局」：点 1 对 1 或 2 对 2 就去排队；没下完的局在这里回去 */
export function QuickStart({ site }: { site: SiteConfig }) {
  const rules = matchRules(site.match, site.rules).filter((r) => ruleReady(site, r));
  const on = site.match.quick.enabled && rules.length > 0;
  const info = useMatchInfo(on, 5_000);
  const keys = rules.map((r) => r.key);
  const [picked, setPicked] = useState(() => lastQuick().rules ?? []);
  if (!on) return null;
  if (info?.roomId) {
    return (
      <a class="mt-card" href={`/r/${info.roomId}`}>
        <span><b>回到对局</b><small>你有一局还没下完</small></span>
        <span class="mt-go" aria-hidden="true">›</span>
      </a>
    );
  }
  const known = keys.filter((k) => picked.includes(k));
  const chosen = known.length ? known : keys;
  const start = (size: MatchSize) => {
    saveQuick({ rules: chosen, size });
    go(QUICK_URL);
  };
  return (
    <section class="mt-quick" aria-label="快速开局">
      <div class="mt-quick-top">
        <b>快速开局</b>
        {info?.record.total ? <small>{recordLabel(info.record)}</small> : null}
      </div>
      <div class="mt-quick-go">
        {([1, 2] as const).map((n) => <button key={n} onClick={() => start(n)}>{n} 对 {n}</button>)}
      </div>
      {rules.length > 1 ? <RulePicks all={rules} on={chosen} onChange={setPicked} /> : null}
    </section>
  );
}
