import type { ComponentChildren } from 'preact';
import { duoPercent, duoText, type DuoBanRule, type DuoMode, type DuoPower, type DuoStats, type DuoTextKey, type DuoTexts, type DuoView, type GameView, type Stone, type TeamId } from '@renju/core';
import './simple.css';
import './duo.css';

/** 我现在的任务；tone 决定横幅、棋盘框和头像角标的颜色 */
export interface DuoTask {
  tone: 'star' | 'fake' | 'guess' | 'wait' | 'show';
  icon: string;
  title: string;
  sub?: string;
}

/** 禁点对谁有效、多久。missed：点错的一方执什么 */
export function banText(texts: DuoTexts, rule: DuoBanRule, missed: Stone): string {
  if (rule.who === 'both') return duoText(texts, rule.rounds ? 'banBothN' : 'banBoth', undefined, { 回合: rule.rounds });
  const stone: Stone = (rule.who === 'own') === (missed === 'black') ? 'black' : 'white';
  return duoText(texts, rule.rounds ? 'banOneN' : 'banOne', stone, { 回合: rule.rounds });
}

/** colors：两队执什么；每句话都说清是帮哪种颜色的棋、还是给它捣乱 */
export function duoTask(texts: DuoTexts, v: DuoView, mode: DuoMode, rule: DuoBanRule, me: string, colors: readonly [Stone, Stone]): DuoTask {
  const stone = colors[v.team];
  const say = (key: DuoTextKey) => duoText(texts, key, stone);
  const mate = v.star === me || v.guesser === me;
  if (v.step === 'reveal') {
    if (v.marks.some((m) => m.kind === 'heart')) return { tone: 'show', icon: '♥', title: say('hit'), ...(v.plain ? { sub: say('plain') } : {}) };
    return { tone: 'show', icon: '✕', title: say(v.marks.some((m) => m.kind === 'star') ? 'miss' : 'none'), ...(v.marks.length ? { sub: banText(texts, rule, stone) } : {}) };
  }
  if (v.passed) return { tone: 'wait', icon: '—', title: say('pass'), sub: say('doneSub') };
  if (v.ask && !v.waiting.includes(me)) return { tone: 'wait', icon: '✓', title: say('done'), sub: say('doneSub') };
  if (v.ask === 'star') return { tone: 'star', icon: '选', title: say('star'), sub: say('starSub') };
  if (v.ask === 'fake') return { tone: 'fake', icon: '扰', title: say('fake'), sub: say('fakeSub') };
  if (v.ask === 'guess') return { tone: 'guess', icon: '?', title: say('guess'), sub: say('guessSub') };
  if (v.step === 'guess') return { tone: 'wait', icon: '…', title: say(mate ? 'mateGuess' : 'watchGuess') };
  if (mate) return { tone: 'wait', icon: '…', title: say('mateStar'), sub: say('mateStarSub') };
  return { tone: 'wait', icon: '…', title: say(mode === 'stir' ? 'watchPick' : 'watchPickBot') };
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

/** 轮到选点、放干扰点时盖在棋盘上：说清这回合干什么，点了「放置」才看得到棋盘；到时间没点就当放弃 */
export function DuoCover({ texts, task, fake, stone, left, onReady }: { texts: DuoTexts; task: DuoTask; fake: boolean; stone: Stone; left: number; onReady: (place: boolean) => void }) {
  const say = (key: DuoTextKey) => duoText(texts, key, stone, { 秒: left });
  const no = say(fake ? 'coverFakeNo' : 'coverStarNo');
  return (
    <div class={`duo-cover ${task.tone}`} role="dialog" aria-label={task.title}>
      <i aria-hidden="true">{task.icon}</i>
      <b>{task.title}</b>
      {task.sub ? <p>{task.sub}</p> : null}
      <div>
        <button class="main" onClick={() => onReady(true)}>{say(fake ? 'coverFakeYes' : 'coverStarYes')}</button>
        {no ? <button onClick={() => onReady(false)}>{no}</button> : null}
      </div>
      <small>{say(fake ? 'coverFakeLeft' : 'coverStarLeft')}</small>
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

/** 棋盘下面一条：两队的 ♥，中间是自己队的 🛡️（对面有只亮图标），按现在这一步能干的事写字。picking：正在挑要消除的禁点。机器人那队没有 ♥ */
export function DuoBar({ game, view, need, texts, power, myTeam, picking, onPower }: { game: GameView; view?: DuoView; need: number; texts: DuoTexts; power: DuoPower; myTeam: TeamId | null; picking: boolean; onPower: () => void }) {
  const stats = game.duo!;
  const left: TeamId = myTeam ?? 0;
  const right: TeamId = left === 0 ? 1 : 0;
  const hearts = (t: TeamId): ComponentChildren => (game.roster[t].length > 1 ? <Hearts stats={stats} team={t} showPower={t !== myTeam} need={need} black={game.colors[t] === 'black'} /> : null);
  return (
    <div class="duo-bar">
      {hearts(left)}
      {myTeam !== null && stats.teams[myTeam].power ? (
        <button class="duo-power" disabled={!view?.power || !!view.cover} aria-pressed={picking} onClick={onPower}>
          {picking ? '取消' : `🛡️ ${duoText(texts, power === 'fake' || (power === 'both' && view?.step === 'guess') ? 'powerFake' : 'powerBan')}`}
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
