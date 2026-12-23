import type { ComponentChildren } from 'preact';
import { DUO_NAMES, DUO_POWERS, duoPercent, type DuoMode, type DuoStats, type DuoView, type GameView, type TeamId } from '@renju/core';
import './simple.css';
import './duo.css';

/** 三种模式的卡片：谁打谁、一句话 */
const CARDS: Record<DuoMode, { icon: string; text: string }> = {
  stir: { icon: '👥⚔👥', text: '对面放假点，骗你队友' },
  pick3: { icon: '👥⚔🤖', text: '三个点，猜队友选的哪个' },
  sync: { icon: '👥♥', text: '两人同时点，点到一起' },
};

/** 选模式的弹窗：建房时点一张就建好；房间里点一张就换 */
export function DuoDialog({ modes, current, busy, onPick, onClose }: { modes: readonly DuoMode[]; current?: DuoMode; busy?: boolean; onPick: (m: DuoMode) => void; onClose: () => void }) {
  return (
    <div class="overlay s-center-overlay" onClick={onClose}>
      <div class="s-dialog" role="dialog" aria-modal="true" aria-label="双人成棋" onClick={(e) => e.stopPropagation()}>
        <div class="s-head">
          <span class="s-title">双人成棋</span>
          <button class="s-x" aria-label="关闭" onClick={onClose}>×</button>
        </div>
        <div class="duo-cards">
          {modes.map((m) => (
            <button key={m} class={m === current ? 'on' : ''} disabled={busy} onClick={() => onPick(m)}>
              <i aria-hidden="true">{CARDS[m].icon}</i>
              <span>
                <b>{DUO_NAMES[m]}</b>
                <small>{CARDS[m].text}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 房间规则卡里的一句话 */
export const duoText = (m: DuoMode): string => CARDS[m].text;

/** 棋盘顶上那句话：现在该谁做什么 */
export function duoPrompt(v: DuoView, mode: DuoMode, me: string, myTeam: TeamId | null, side: string): string {
  const mine = v.team === myTeam;
  if (v.step === 'reveal') return v.marks.some((m) => m.kind === 'heart') ? '♥ 点到一起了' : '没点到一起';
  if (v.ask && !v.waiting.includes(me)) return v.ask === 'fake' ? '等他们选' : '等队友';
  if (v.ask === 'star') return v.direct ? '轮到你' : mode === 'sync' ? '猜队友会点哪' : '偷偷选一个点';
  if (v.ask === 'fake') return '放一个假点骗他们';
  if (v.ask === 'free') return '队友没选，你来下';
  if (v.ask === 'guess') return v.step === 'guess' ? '哪个是队友选的？' : '猜队友会点哪';
  if (v.step === 'guess') return mine ? '队友在猜' : `${side}在猜`;
  return mine ? '队友在选' : `${side}在选`;
}

function Hearts({ stats, team, icon, need, black }: { stats: DuoStats; team: TeamId; icon?: string; need: number; black: boolean }) {
  const s = stats.teams[team];
  return (
    <span class="duo-hearts" aria-label={`${black ? '黑方' : '白方'} ${s.hearts} 颗心${s.power ? '，有道具' : ''}`}>
      <i class={`sc-stone ${black ? 'black' : 'white'}`} aria-hidden="true" />
      <b aria-hidden="true">{'♥'.repeat(Math.min(need, s.hearts))}<em>{'♥'.repeat(Math.max(0, need - s.hearts))}</em></b>
      {s.power && icon ? <span aria-hidden="true">{icon}</span> : null}
    </span>
  );
}

/** 棋盘下面一条：两队的 ♥，中间是自己队的道具（对面有道具只亮图标）。机器人那队没有 ♥ */
export function DuoBar({ game, view, need, myTeam, onPower }: { game: GameView; view?: DuoView; need: number; myTeam: TeamId | null; onPower: () => void }) {
  const mode = game.config.duo!;
  const stats = game.duo!;
  const left: TeamId = myTeam ?? 0;
  const right: TeamId = left === 0 ? 1 : 0;
  const hearts = (t: TeamId): ComponentChildren => (game.roster[t].length > 1 ? <Hearts stats={stats} team={t} icon={t === myTeam ? undefined : DUO_POWERS[mode].icon} need={need} black={game.colors[t] === 'black'} /> : null);
  return (
    <div class="duo-bar">
      {hearts(left)}
      {myTeam !== null && stats.teams[myTeam].power ? (
        <button class="duo-power" disabled={!view?.canPower} onClick={onPower}>
          {DUO_POWERS[mode].icon} {DUO_POWERS[mode].name}
        </button>
      ) : null}
      {hearts(right)}
    </div>
  );
}

/** 结束页的成绩：默契度、最长连中、骗到几次。不写是谁猜错的 */
export function DuoResult({ game, nameOf }: { game: GameView; nameOf: (id: string) => string }) {
  const stats = game.duo!;
  const order: TeamId[] = game.colors[0] === 'black' ? [0, 1] : [1, 0];
  const fooled = Object.entries(stats.fooled);
  const teams = order.filter((t) => duoPercent(stats.teams[t]) !== null);
  if (!teams.length && !fooled.length) return null;
  return (
    <div class="duo-result">
      {teams.map((t) => (
        <span key={t}>
          <i class={`sc-stone ${game.colors[t]}`} aria-hidden="true" />
          默契 <b>{duoPercent(stats.teams[t])}%</b> 连中 <b>{stats.teams[t].best}</b>
        </span>
      ))}
      {fooled.length ? <span>骗到 {fooled.map(([id, n]) => `${nameOf(id)} ${n}`).join(' · ')}</span> : null}
    </div>
  );
}
