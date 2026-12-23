import type { ComponentChildren } from 'preact';
import { DUO_NAMES, duoPercent, type DuoMode, type DuoStats, type DuoView, type GameView, type TeamId } from '@renju/core';
import './simple.css';
import './duo.css';

/** 模式卡片：谁打谁、一句话 */
const CARDS: Record<DuoMode, { icon: string; text: string }> = {
  stir: { icon: '👥⚔👥', text: '四个人，对面放假点骗你队友' },
  pick3: { icon: '👥⚔🤖', text: '两个人，机器人放假点' },
};

/** 选模式的弹窗：建房时点一张就建好；房间里点一张就换 */
export function DuoDialog({ modes, current, busy, onPick, onClose }: { modes: readonly DuoMode[]; current?: DuoMode; busy?: boolean; onPick: (m: DuoMode) => void; onClose: () => void }) {
  return (
    <div class="overlay s-center-overlay" onClick={onClose}>
      <div class="s-dialog" role="dialog" aria-modal="true" aria-label="趣味玩法" onClick={(e) => e.stopPropagation()}>
        <div class="s-head">
          <span class="s-title">趣味玩法</span>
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

/** 我现在的任务；tone 决定横幅、棋盘框和头像角标的颜色 */
export interface DuoTask {
  tone: 'star' | 'fake' | 'guess' | 'wait' | 'show';
  icon: string;
  title: string;
  sub?: string;
}

export function duoTask(v: DuoView, mode: DuoMode, me: string, myTeam: TeamId | null, side: (t: TeamId) => string): DuoTask {
  const us = side(v.team);
  const foes = side(v.team === 0 ? 1 : 0);
  const mine = v.team === myTeam;
  const mate = v.star === me || v.guesser === me;
  if (v.step === 'reveal') {
    if (v.marks.some((m) => m.kind === 'heart')) return { tone: 'show', icon: '♥', title: '猜中了' };
    if (!v.marks.some((m) => m.kind === 'star')) return { tone: 'show', icon: '?', title: '出题超时，没有真点', sub: '不加 ♥' };
    if (v.marks.length === 1) return { tone: 'show', icon: '🛡️', title: '用了 🛡️', sub: '不加 ♥' };
    return { tone: 'show', icon: '★', title: '猜错了' };
  }
  if (v.ask && !v.waiting.includes(me)) return { tone: 'wait', icon: '✓', title: '选好了', sub: '等其他人' };
  if (v.ask === 'star' && v.direct) return { tone: 'star', icon: '★', title: '轮到你下', sub: '开头每人下一手，不用猜' };
  if (v.ask === 'star') return { tone: 'star', icon: '★', title: '轮到你出题', sub: '选一个真点，让队友猜' };
  if (v.ask === 'fake') return { tone: 'fake', icon: '假', title: '轮到你放假点', sub: '骗对面猜错' };
  if (v.ask === 'free') return { tone: 'guess', icon: '?', title: '轮到你下', sub: '没有点可猜，随便下' };
  if (v.ask === 'guess') return { tone: 'guess', icon: '?', title: '轮到你猜', sub: '点队友选的那个，超时判负' };
  if (v.step === 'guess') return { tone: 'wait', icon: '…', title: mate ? '队友在猜' : `${us}在猜` };
  if (v.direct) return { tone: 'wait', icon: '…', title: mine ? '队友在下' : `${us}在下` };
  if (mate) return { tone: 'wait', icon: '…', title: '队友在出题', sub: '马上轮到你猜' };
  return { tone: 'wait', icon: '…', title: mode === 'stir' ? `${us}出题，${foes}放假点` : `${us}在出题` };
}

/** 棋盘上方的横幅：我现在要做什么、还剩几秒。换任务时弹一下 */
export function DuoTaskBar({ task, left }: { task: DuoTask; left: number | null }) {
  return (
    <div key={task.tone + task.title} class={`duo-task ${task.tone}`} role="status">
      <i aria-hidden="true">{task.icon}</i>
      <span>
        <b>{task.title}</b>
        {task.sub ? <small>{task.sub}</small> : null}
      </span>
      {left === null ? null : <em class={left <= 10 ? 'low' : ''}>{left}</em>}
    </div>
  );
}

/** 头像角标：这一手谁出题、谁猜、谁放假点；开局前不显示 */
export function duoRole(v: DuoView | undefined, userId: string | undefined, team: TeamId): '★' | '?' | '假' | undefined {
  if (!v || !userId) return undefined;
  if (userId === v.star) return '★';
  if (v.direct) return undefined;
  return userId === v.guesser ? '?' : team !== v.team ? '假' : undefined;
}

function Hearts({ stats, team, showPower, need, black }: { stats: DuoStats; team: TeamId; showPower: boolean; need: number; black: boolean }) {
  const s = stats.teams[team];
  return (
    <span class="duo-hearts" aria-label={`${black ? '黑方' : '白方'} ${s.hearts} 颗心${s.power ? '，有 🛡️' : ''}`}>
      <i class={`sc-stone ${black ? 'black' : 'white'}`} aria-hidden="true" />
      <b aria-hidden="true">{'♥'.repeat(Math.min(need, s.hearts))}<em>{'♥'.repeat(Math.max(0, need - s.hearts))}</em></b>
      {s.power && showPower ? <span aria-hidden="true">🛡️</span> : null}
    </span>
  );
}

/** 棋盘下面一条：两队的 ♥，中间是自己队的 🛡️（对面有只亮图标）。机器人那队没有 ♥ */
export function DuoBar({ game, view, need, myTeam, onPower }: { game: GameView; view?: DuoView; need: number; myTeam: TeamId | null; onPower: () => void }) {
  const stats = game.duo!;
  const left: TeamId = myTeam ?? 0;
  const right: TeamId = left === 0 ? 1 : 0;
  const hearts = (t: TeamId): ComponentChildren => (game.roster[t].length > 1 ? <Hearts stats={stats} team={t} showPower={t !== myTeam} need={need} black={game.colors[t] === 'black'} /> : null);
  return (
    <div class="duo-bar">
      {hearts(left)}
      {myTeam !== null && stats.teams[myTeam].power ? (
        <button class="duo-power" disabled={!view?.canPower} onClick={onPower}>
          🛡️ 去掉假点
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
