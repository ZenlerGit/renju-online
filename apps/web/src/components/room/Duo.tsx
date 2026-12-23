import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { DUO_NAMES, DUO_POWERS, duoPercent, type DuoMark, type DuoMode, type DuoStats, type DuoView, type GameView, type TeamId } from '@renju/core';
import { Board } from '../Board.tsx';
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
    if (v.marks.length === 1 && mode !== 'sync') return { tone: 'show', icon: DUO_POWERS[mode].icon, title: '用了道具', sub: '不加 ♥' };
    return { tone: 'show', icon: '★', title: mode === 'sync' ? '没点到一起' : '猜错了' };
  }
  if (v.ask && !v.waiting.includes(me)) return { tone: 'wait', icon: '✓', title: '选好了', sub: v.ask === 'star' && mode === 'sync' ? '等队友' : '等其他人' };
  if (v.ask === 'star' && v.direct) return { tone: 'star', icon: '★', title: '轮到你下', sub: '开局这几手直接下' };
  if (v.step === 'pick' && mode === 'sync' && v.ask) return { tone: 'star', icon: '♥', title: '轮到你选', sub: '猜队友会点哪，点到一起' };
  if (v.ask === 'star') return { tone: 'star', icon: '★', title: '轮到你出题', sub: '选一个真点，让队友猜' };
  if (v.ask === 'fake') return { tone: 'fake', icon: '假', title: '轮到你放假点', sub: '骗对面猜错' };
  if (v.ask === 'free') return { tone: 'guess', icon: '?', title: '轮到你下', sub: '没有点可猜，随便下' };
  if (v.ask === 'guess') return { tone: 'guess', icon: '?', title: '轮到你猜', sub: mode === 'stir' ? '点队友选的那个，超时判负' : '点队友选的那个' };
  if (v.step === 'guess') return { tone: 'wait', icon: '…', title: mate ? '队友在猜' : `${us}在猜` };
  if (v.direct || mode !== 'stir') return { tone: 'wait', icon: '…', title: mine ? '队友在选' : `${us}在选` };
  return mate ? { tone: 'wait', icon: '…', title: '队友在出题', sub: '马上轮到你猜' } : { tone: 'wait', icon: '…', title: `${us}出题，${foes}放假点` };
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

/** 头像角标。搅局每手换人，所以按这一手的分工显示，开局前不显示；其他模式跟着座位走 */
export function duoRole(mode: DuoMode, v: DuoView | undefined, seat: number, userId: string | undefined, team: TeamId): '★' | '?' | '假' | undefined {
  if (mode !== 'stir') return seat === 0 ? '★' : '?';
  if (!v || !userId) return undefined;
  if (userId === v.star) return '★';
  if (v.direct) return undefined;
  return userId === v.guesser ? '?' : team !== v.team ? '假' : undefined;
}

/** 搅局教程：一页一步，颜色和对局里的横幅一样 */
const STONES = ([[7, 7], [8, 6], [6, 6], [6, 8], [8, 8], [9, 9]] as const).map(([x, y], i) => ({ x, y, stone: i % 2 ? ('white' as const) : ('black' as const) }));
const STAR: DuoMark = { x: 5, y: 5, kind: 'star' };
const q = (x: number, y: number): DuoMark => ({ x, y, kind: 'q' });
const FAKES = [q(7, 5), q(8, 9)];

export function DuoGuide({ need, onClose }: { need: number; onClose: () => void }) {
  const [i, setI] = useState(0);
  const pages: { task: DuoTask; text: string; marks: DuoMark[] }[] = [
    { task: { tone: 'star', icon: '★', title: '出题', sub: '选一个真点' }, text: '同时，对面两个人各放一个假点。', marks: [STAR] },
    { task: { tone: 'fake', icon: '假', title: '放假点', sub: '骗对面猜错' }, text: '看不到真点。放得越像，越容易骗到。', marks: FAKES },
    { task: { tone: 'guess', icon: '?', title: '猜', sub: '哪个是队友选的' }, text: '点哪个，棋就下在哪。超时没点直接判负。', marks: [q(STAR.x, STAR.y), ...FAKES] },
    { task: { tone: 'show', icon: '♥', title: '猜中加 ♥', sub: `${need} 颗换一个 🛡️` }, text: '猜的时候用 🛡️ 去掉假点，这一手不加 ♥。每手换人出题，下棋时不能聊天。', marks: [{ ...STAR, kind: 'heart' }] },
  ];
  const p = pages[i]!;
  const last = i === pages.length - 1;
  return (
    <div class="overlay s-center-overlay">
      <div class="s-dialog duo-guide" role="dialog" aria-modal="true" aria-label="搅局怎么玩">
        <div class="s-head">
          <span class="s-title">搅局怎么玩</span>
          <span>{i + 1}/{pages.length}</span>
          <button class="s-x" aria-label="关闭" onClick={onClose}>×</button>
        </div>
        <DuoTaskBar task={p.task} left={null} />
        <Board stones={STONES} showNumbers={false} showCoords={false} duoMarks={p.marks} />
        <p>{p.text}</p>
        <div class="duo-guide-btns">
          {i ? <button onClick={() => setI(i - 1)}>上一步</button> : null}
          <button class="main" onClick={() => (last ? onClose() : setI(i + 1))}>{last ? '知道了' : '下一步'}</button>
        </div>
      </div>
    </div>
  );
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
