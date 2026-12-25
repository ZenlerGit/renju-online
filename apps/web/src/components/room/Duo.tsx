import type { ComponentChildren } from 'preact';
import { duoPercent, type DuoBanRule, type DuoMode, type DuoStats, type DuoView, type GameView, type Stone, type TeamId } from '@renju/core';
import './simple.css';
import './duo.css';

/** 我现在的任务；tone 决定横幅、棋盘框和头像角标的颜色 */
export interface DuoTask {
  tone: 'star' | 'fake' | 'guess' | 'wait' | 'show';
  icon: string;
  title: string;
  sub?: string;
}

const CHESS: Record<Stone, string> = { black: '黑棋', white: '白棋' };

/** 禁点对谁有效、多久：「黑棋不能再下这里」「这里 3 回合谁都不能下」。missed：点错的一方执什么 */
export function banText(rule: DuoBanRule, missed: Stone): string {
  const time = rule.rounds ? ` ${rule.rounds} 回合` : '';
  if (rule.who === 'both') return `这里${time}谁都不能下`;
  const stone: Stone = (rule.who === 'own') === (missed === 'black') ? 'black' : 'white';
  return `${CHESS[stone]}${time || '再也'}不能下这里`;
}

/** colors：两队执什么；每句话都说清是帮哪种颜色的棋、还是给它捣乱 */
export function duoTask(v: DuoView, mode: DuoMode, rule: DuoBanRule, me: string, colors: readonly [Stone, Stone]): DuoTask {
  const stone = colors[v.team];
  const us = CHESS[stone];
  const foes = CHESS[stone === 'black' ? 'white' : 'black'];
  const mate = v.star === me || v.guesser === me;
  if (v.step === 'reveal') {
    if (v.marks.some((m) => m.kind === 'heart')) return { tone: 'show', icon: '♥', title: '想到一块了！' };
    return { tone: 'show', icon: '✕', title: v.marks.some((m) => m.kind === 'star') ? `点错了，${us}这手没下成` : `没选好点，${us}这手没下成`, sub: banText(rule, stone) };
  }
  if (v.ask && !v.waiting.includes(me)) return { tone: 'wait', icon: '✓', title: '选好了', sub: '等其他人' };
  if (v.ask === 'star') return { tone: 'star', icon: '选', title: `给${us}选一个好点`, sub: '考验队友能不能默契选中' };
  if (v.ask === 'fake') return { tone: 'fake', icon: '扰', title: `给${us}制造障碍`, sub: `放一个干扰点，引${us}点错` };
  if (v.ask === 'free') return { tone: 'guess', icon: '?', title: `轮到你下${us}`, sub: '没有点可选，随便下' };
  if (v.ask === 'guess') return { tone: 'guess', icon: '?', title: `队友给${us}选了哪个？`, sub: '点错不落子，超时判负' };
  if (v.step === 'guess') return { tone: 'wait', icon: '…', title: mate ? '队友在猜你选的点' : `${us}在猜队友选的点` };
  if (mate) return { tone: 'wait', icon: '…', title: `队友在给${us}选好点`, sub: '马上轮到你来猜' };
  return { tone: 'wait', icon: '…', title: mode === 'stir' ? `${us}在选好点，${foes}在制造障碍` : `${us}在选好点` };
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

/** 头像角标：这一手谁选好点、谁猜、谁放干扰点；开局前不显示 */
export function duoRole(v: DuoView | undefined, userId: string | undefined, team: TeamId): '选' | '?' | '扰' | undefined {
  if (!v || !userId) return undefined;
  if (userId === v.star) return '选';
  return userId === v.guesser ? '?' : team !== v.team ? '扰' : undefined;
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

/** 棋盘下面一条：两队的 ♥，中间是自己队的 🛡️（对面有只亮图标）。picking：正在挑要消除的禁点。机器人那队没有 ♥ */
export function DuoBar({ game, view, need, myTeam, picking, onPower }: { game: GameView; view?: DuoView; need: number; myTeam: TeamId | null; picking: boolean; onPower: () => void }) {
  const stats = game.duo!;
  const left: TeamId = myTeam ?? 0;
  const right: TeamId = left === 0 ? 1 : 0;
  const hearts = (t: TeamId): ComponentChildren => (game.roster[t].length > 1 ? <Hearts stats={stats} team={t} showPower={t !== myTeam} need={need} black={game.colors[t] === 'black'} /> : null);
  return (
    <div class="duo-bar">
      {hearts(left)}
      {myTeam !== null && stats.teams[myTeam].power ? (
        <button class="duo-power" disabled={!view?.canPower} aria-pressed={picking} onClick={onPower}>
          {picking ? '取消' : '🛡️ 消除禁点'}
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
