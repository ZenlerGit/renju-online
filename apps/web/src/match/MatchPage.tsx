import { useEffect, useState } from 'preact/hooks';
import { MATCH_MODES, matchRules, newRating, ratingMode, ruleReady, type MatchConfig, type MatchMode, type MatchReply, type MatchSize, type MatchWant, type SiteConfig, type SiteRule } from '@renju/core';
import { AvatarCircle } from '../components/Profile.tsx';
import { debugNote } from '../engine/debug.ts';
import { getAvatar, getNickname } from '../identity.ts';
import { go, up, useSearch } from '../nav.ts';
import { loadSite, siteNow } from '../site.ts';
import { costOf, loadEconomy, useEconomy } from '../economy/api.ts';
import { Cost, MyFrame, Purse } from '../economy/parts.tsx';
import { askEnergy } from '../economy/play.ts';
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
  if (going) return <Waiting />;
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
    const { mode = 'casual', rules: old, size = 1 } = lastWant();
    const known = keys.filter((k) => old?.includes(k));
    return { mode, rules: known.length ? known : keys, size };
  });
  const [tip, setTip] = useState('');
  const info = useMatchInfo(true, 2_000);
  const rank = want.mode === 'rank';
  const economy = useEconomy();
  const start = async () => {
    if ((economy?.energy.value ?? Infinity) < costOf(siteNow().economy, economy, want.mode) && !(await askEnergy(want.mode))) return;
    saveWant(want);
    go('/match?go=1');
  };
  const names = (list: string[]) => rules.filter((r) => list.includes(r.key)).map((r) => r.name).join('、');

  return (
    <div class="mt-page">
      <header class="mt-head">
        <button class="mt-back" aria-label="返回" onClick={leave}>‹</button>
        <Tabs<MatchMode> label="玩法" all={['casual', 'rank']} on={want.mode} name={(m) => MATCH_MODES[m]} onPick={(mode) => setWant({ ...want, mode })} />
        <Purse />
      </header>
      <Tabs<MatchSize> label="人数" all={[1, 2]} on={want.size} name={(n) => `${n} 对 ${n}`} onPick={(size) => setWant({ ...want, size })} />
      {rules.length > 1 ? <Rules all={rules} on={want.rules} onChange={(v) => setWant({ ...want, rules: v })} /> : null}
      {rank ? (
        <div class="mt-mine">
          <MyFrame><AvatarCircle avatar={getAvatar()} name={getNickname()} size={84} color="#c58b3a" /></MyFrame>
          <RankBadge rating={info?.ratings[ratingMode(want.size)] ?? newRating(cfg.rating)} cfg={cfg.rating} />
        </div>
      ) : (
        <div class="mt-offers">
          {info?.offers.map((o) => (
            <div key={o.userId} class="mt-offer">
              <AvatarCircle avatar={o.avatar} name={o.nickname} size={44} color="#5d7a6c" />
              <span><b>{o.nickname}</b><small>{names(o.rules)}</small></span>
              <button onClick={() => void takeMatch(o.userId).then((r) => location.replace(`/r/${r.roomId}`), (e: Error) => setTip(e.message))}>应战</button>
            </div>
          ))}
        </div>
      )}
      <div class="mt-foot">
        <button class="mt-main" onClick={() => void start()}>{rank ? '开始排位' : '开始匹配'}<Cost play={want.mode} /></button>
        <small>每方 {cfg.clock.minutes} 分钟，每步 {cfg.clock.moveSeconds} 秒</small>
      </div>
      {tip ? <div class="mt-tip" role="alert" onClick={() => setTip('')}><b>换一个吧</b><span>{tip}</span></div> : null}
    </div>
  );
}

/** 几个里选一个 */
function Tabs<T extends string | number>({ label, all, on, name, onPick }: { label: string; all: T[]; on: T; name: (v: T) => string; onPick: (v: T) => void }) {
  return (
    <div class="mt-tabs" role="tablist" aria-label={label}>
      {all.map((v) => <button key={v} role="tab" aria-selected={on === v} class={on === v ? 'on' : ''} onClick={() => onPick(v)}>{name(v)}</button>)}
    </div>
  );
}

/** 能接受哪些规则，至少留一个 */
function Rules({ all, on, onChange }: { all: SiteRule[]; on: string[]; onChange: (v: string[]) => void }) {
  const flip = (key: string) => all.map((r) => r.key).filter((k) => (k === key ? !on.includes(k) : on.includes(k)));
  return (
    <div class="mt-picks" role="group" aria-label="规则">
      {all.map((r) => {
        const has = on.includes(r.key);
        return <button key={r.key} aria-pressed={has} class={has ? 'on' : ''} onClick={() => (has && on.length === 1 ? undefined : onChange(flip(r.key)))}>{has ? '✓ ' : ''}{r.name}</button>;
      })}
    </div>
  );
}

const clockText = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** 每秒问一次服务器；配上了整页进房间，返回时不会又回到排队 */
function Waiting() {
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
        if ((e as MatchError).status === 402) {
          await loadEconomy().catch(() => {});
          return void (alive && ((await askEnergy(want.mode ?? 'casual')) ? ask() : leave()));
        }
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
  const range = reply?.state === 'waiting' ? reply.range : undefined;
  return (
    <div class="mt-page mt-dark">
      <Versus left={[{ name: getNickname(), avatar: getAvatar() }]} right={[null]}>
        <div class="mt-state" role="status">
          <b>{reply?.state === 'found' ? '找到了' : clockText(waited)}</b>
          <span>{error ? '网络不太好，正在重试' : range ? (range[0] === range[1] ? `正在找 ${range[0]}` : `正在找 ${range[0]} 到 ${range[1]}`) : '正在找对手'}</span>
        </div>
        <button class="mt-main ghost" onClick={leave}>取消</button>
      </Versus>
    </div>
  );
}
