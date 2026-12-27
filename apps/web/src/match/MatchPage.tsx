import { useEffect, useState } from 'preact/hooks';
import { MATCH_SPEED_NAMES, MATCH_STYLES, matchRules, newRating, ratingMode, ruleReady, type MatchConfig, type MatchReply, type MatchSize, type MatchSpeed, type MatchWant, type SiteConfig, type SiteRule } from '@renju/core';
import { AvatarCircle } from '../components/Profile.tsx';
import { debugNote } from '../engine/debug.ts';
import { getAvatar, getNickname } from '../identity.ts';
import { go, up, useSearch } from '../nav.ts';
import { loadSite } from '../site.ts';
import { cancelMatch, lastWant, MatchError, pollMatch, saveWant, takeMatch, useMatchInfo } from './api.ts';
import { RankBadge, Versus } from './parts.tsx';

const POLL_MS = 1_000;

/** /match：选条件；/match?go=1：正在找 */
export function MatchPage() {
  const [site, setSite] = useState<SiteConfig | null>(null);
  const going = new URLSearchParams(useSearch()).get('go') === '1';
  useEffect(() => void loadSite().then(setSite), []);
  if (!site) return null;
  const rules = matchRules(site.match, site.rules).filter((r) => ruleReady(site, r));
  if (!site.match.enabled || !rules.length) return <Notice title="匹配现在没开" />;
  if (going || site.match.style === 'quick') return <Waiting cfg={site.match} />;
  return <Setup cfg={site.match} rules={rules} />;
}

const leave = () => up('/battle');

function Notice({ title, text }: { title: string; text?: string }) {
  return (
    <div class="mt-page mt-dark">
      <div class="mt-notice" role="alert">
        <b>{title}</b>
        {text ? <span>{text}</span> : null}
        <button class="mt-main" onClick={leave}>返回</button>
      </div>
    </div>
  );
}

function Setup({ cfg, rules }: { cfg: MatchConfig; rules: SiteRule[] }) {
  const keys = rules.map((r) => r.key);
  const [want, setWant] = useState<MatchWant>(() => {
    const w = lastWant();
    const old = keys.filter((k) => w.rules?.includes(k));
    return { rules: cfg.style === 'pick' ? (old.length ? old : keys) : [old[0] ?? keys[0]!], speeds: w.speeds?.length ? w.speeds : ['fast'], sizes: w.sizes?.length ? (cfg.style === 'pick' ? w.sizes : w.sizes.slice(0, 1)) : [1] };
  });
  const [tip, setTip] = useState('');
  const info = useMatchInfo(true, cfg.style === 'board' ? 2_000 : 5_000);
  const start = () => {
    saveWant(want);
    go('/match?go=1');
  };
  const one = (key: string) => setWant({ ...want, rules: [key] });
  const ruleName = (key: string) => rules.find((r) => r.key === key)?.name ?? key;
  const ruleTabs = rules.length > 1 ? (
    <div class="mt-tabs" role="tablist" aria-label="规则">
      {rules.map((r) => (
        <button key={r.key} role="tab" aria-selected={want.rules[0] === r.key} class={want.rules[0] === r.key ? 'on' : ''} onClick={() => one(r.key)}>{r.name}</button>
      ))}
    </div>
  ) : null;

  return (
    <div class="mt-page">
      <header class="mt-head">
        <button class="mt-back" aria-label="返回" onClick={leave}>‹</button>
        <h1>{MATCH_STYLES[cfg.style].name}</h1>
      </header>
      {cfg.style === 'rank' ? (
        <>
          {ruleTabs}
          <div class="mt-tabs" role="tablist" aria-label="人数">
            {([1, 2] as const).map((n) => (
              <button key={n} role="tab" aria-selected={want.sizes[0] === n} class={want.sizes[0] === n ? 'on' : ''} onClick={() => setWant({ ...want, sizes: [n] })}>{n} 对 {n}</button>
            ))}
          </div>
          <div class="mt-mine">
            <AvatarCircle avatar={getAvatar()} name={getNickname()} size={84} color="#c58b3a" />
            <RankBadge rating={info?.ratings[ratingMode(want.rules[0]!, want.sizes[0]!)] ?? newRating(cfg.rating)} cfg={cfg.rating} />
          </div>
        </>
      ) : null}
      {cfg.style === 'pick' ? (
        <>
          <Picks label="规则" all={keys} on={want.rules} name={ruleName} onChange={(v) => setWant({ ...want, rules: v })} />
          <Picks<MatchSpeed> label="快慢" all={['fast', 'slow']} on={want.speeds} name={(s) => `${MATCH_SPEED_NAMES[s]} ${cfg.clock[s].minutes} 分`} onChange={(v) => setWant({ ...want, speeds: v })} />
          <Picks<MatchSize> label="人数" all={[1, 2]} on={want.sizes} name={(n) => `${n} 对 ${n}`} onChange={(v) => setWant({ ...want, sizes: v })} />
        </>
      ) : null}
      {cfg.style === 'board' ? (
        <div class="mt-offers">
          {info && !info.offers.length ? <span class="mt-empty">现在没人在等，你来当第一个</span> : null}
          {info?.offers.map((o) => (
            <div key={o.userId} class="mt-offer">
              <AvatarCircle avatar={o.avatar} name={o.nickname} size={44} color="#5d7a6c" />
              <span><b>{o.nickname}</b><small>{ruleName(o.rule)} · 等了 {Math.round(o.waitedMs / 1000)} 秒</small></span>
              <button onClick={() => void takeMatch(o.userId).then((r) => location.replace(`/r/${r.roomId}`), (e: Error) => setTip(e.message))}>应战</button>
            </div>
          ))}
        </div>
      ) : null}
      <div class="mt-foot">
        {cfg.style === 'board' ? ruleTabs : null}
        <button class="mt-main" onClick={start}>{cfg.style === 'board' ? '我来等人' : '开始匹配'}</button>
        {info?.waiting && cfg.style !== 'board' ? <small>{info.waiting} 人在等</small> : null}
      </div>
      {tip ? <div class="mt-tip" role="alert" onClick={() => setTip('')}><b>换一个吧</b><span>{tip}</span></div> : null}
    </div>
  );
}

/** 一组可以多选的，至少留一个 */
function Picks<T extends string | number>({ label, all, on, name, onChange }: { label: string; all: T[]; on: T[]; name: (v: T) => string; onChange: (v: T[]) => void }) {
  return (
    <div class="mt-picks" role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {all.map((v) => {
          const has = on.includes(v);
          return (
            <button key={v} aria-pressed={has} class={has ? 'on' : ''} onClick={() => (has && on.length === 1 ? undefined : onChange(all.filter((x) => (x === v ? !has : on.includes(x)))))}>
              {has ? '✓ ' : ''}{name(v)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const clockText = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** 每秒问一次服务器；配上了整页进房间，返回时不会又回到排队 */
function Waiting({ cfg }: { cfg: MatchConfig }) {
  const [reply, setReply] = useState<MatchReply | null>(null);
  const [error, setError] = useState<MatchError | null>(null);
  useEffect(() => {
    let alive = true;
    let found = false;
    let timer: number | undefined;
    let last = '';
    const want = lastWant();
    const ask = async () => {
      try {
        const r = await pollMatch(want);
        // 问的时候已经不等了：把刚排上的撤掉
        if (!alive) return void (r.state === 'waiting' && cancelMatch().catch(() => {}));
        setReply(r);
        setError(null);
        const line = r.state === 'found' ? `配上了，房间 ${r.roomId}` : `在等，另有 ${r.others} 人${r.range ? `，找 ${r.range.join('–')}` : ''}`;
        if (line !== last) debugNote('match', (last = line));
        if (r.state === 'found') {
          found = true;
          return location.replace(`/r/${r.roomId}`);
        }
      } catch (e) {
        if (!alive) return;
        debugNote('match', `没问到：${(e as Error).message}`);
        setError(e as MatchError);
        if ((e as MatchError).status) return;
      }
      timer = window.setTimeout(() => void ask(), POLL_MS);
    };
    void ask();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      if (!found) void cancelMatch().catch(() => {});
    };
  }, []);

  if (error?.status) return <Notice title="没排上" text={error.message} />;
  const waited = reply?.state === 'waiting' ? reply.waitedMs : 0;
  const left = Math.max(0, Math.ceil(cfg.botAfterSeconds - waited / 1000));
  const range = reply?.state === 'waiting' ? reply.range : undefined;
  return (
    <div class="mt-page mt-dark">
      <Versus left={[{ name: getNickname(), avatar: getAvatar() }]} right={[null]}>
        <div class="mt-state" role="status">
          <b>{reply?.state === 'found' ? '找到了' : clockText(waited)}</b>
          <span>{error ? '网络不太好，正在重试' : range ? (range[0] === range[1] ? `正在找 ${range[0]}` : `正在找 ${range[0]} 到 ${range[1]}`) : cfg.style === 'board' ? '你在应战台上，等人来应战' : '正在找对手'}</span>
          {cfg.bot && reply?.state === 'waiting' ? <small>{left ? `${left} 秒后没人，先和机器人下` : '这就安排机器人'}</small> : null}
        </div>
        <button class="mt-main ghost" onClick={leave}>取消</button>
      </Versus>
    </div>
  );
}
