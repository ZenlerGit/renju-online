import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { DuoAsk, DuoBanRule, DuoBanView, DuoMark, DuoMode, Stone } from '@renju/core';
import { Board } from '../Board.tsx';
import { banText, DuoTaskBar, type DuoTask } from './Duo.tsx';

type Tone = DuoTask['tone'];
interface Step {
  task: DuoTask;
  /** 这一步每个人在干什么 */
  who: [name: string, does: string, tone: Tone][];
  text: string;
  /** 棋盘上已经有几颗子 */
  stones: number;
  marks?: DuoMark[];
  bans?: DuoBanView[];
  /** 要点棋盘上哪里才往下走 */
  tap?: { x: number; y: number };
  /** 要点 🛡️ 才往下走 */
  shield?: true;
}

/** 演示的棋：前 5 手是平衡开局，你们执白；最后两颗只在打机器人时用（白棋点错，机器人连下） */
const STONES: { x: number; y: number; stone: Stone }[] = [
  { x: 7, y: 7, stone: 'black' },
  { x: 8, y: 6, stone: 'white' },
  { x: 6, y: 6, stone: 'black' },
  { x: 6, y: 8, stone: 'white' },
  { x: 5, y: 5, stone: 'black' },
  { x: 8, y: 8, stone: 'white' },
  { x: 9, y: 5, stone: 'black' },
  { x: 7, y: 5, stone: 'black' },
];
const q = (x: number, y: number): DuoMark => ({ x, y, kind: 'q' });
const star = (x: number, y: number): DuoMark => ({ x, y, kind: 'star' });
const WAIT = '等';

function steps(mode: DuoMode, rule: DuoBanRule, need: number): Step[] {
  const bot = mode === 'pick3';
  const foe = bot ? '机器人' : '对面两人';
  /** 演示里点错的一方：对战是对面的黑棋，打机器人是自己的白棋 */
  const missed: Stone = bot ? 'white' : 'black';
  const other: Stone = bot ? 'black' : 'white';
  const bans: DuoBanView[] = [{ x: 4, y: 4, stone: rule.who === 'both' ? 'both' : rule.who === 'own' ? missed : other, ...(rule.rounds ? { left: rule.rounds } : {}) }];
  const list: (Step | null)[] = [
    {
      task: { tone: 'star', icon: '选', title: '给白棋选一个好点' },
      who: [['你', '选好点', 'star'], ['队友', WAIT, 'wait'], [foe, '捣乱', 'fake']],
      text: '开局已经摆好 5 手，你和队友执白。选一个白棋该下的地方，想想队友会不会也这么想。',
      stones: 5,
      tap: { x: 8, y: 8 },
    },
    {
      task: { tone: 'wait', icon: '…', title: '队友在猜你选的点' },
      who: [['你', WAIT, 'wait'], ['队友', '猜', 'guess'], [foe, WAIT, 'wait']],
      text: `「✓」是你选的，两个「?」是${foe}放的干扰点。队友看到的三个都是「?」。`,
      stones: 5,
      marks: [star(8, 8), q(4, 4), q(9, 9)],
    },
    {
      task: { tone: 'show', icon: '♥', title: '想到一块了！' },
      who: [],
      text: '队友选中了你的点，白棋才落得下去，再加一颗 ♥。',
      stones: 5,
      marks: [{ x: 8, y: 8, kind: 'heart' }],
    },
    bot ? null : {
      task: { tone: 'fake', icon: '扰', title: '给黑棋制造障碍' },
      who: [['你和队友', '各放一个干扰点', 'fake'], ['对面', '选好点', 'star']],
      text: '轮到黑棋了。把干扰点放在黑棋也想下的地方，引他们点错。',
      stones: 6,
      tap: { x: 4, y: 4 },
    },
    {
      task: { tone: 'show', icon: '✕', title: bot ? '点错了，白棋这手没下成' : '黑棋点错了，这手没下成', sub: banText(rule, missed) },
      who: [],
      text: `${bot ? '点中机器人的干扰点' : '他们点中了你的干扰点'}：不落子，直接轮到对方，那里变成禁点。`,
      stones: bot ? 7 : 6,
      bans,
    },
    {
      task: { tone: 'guess', icon: '?', title: '队友给白棋选了哪个？' },
      who: [['队友', '选好了', 'wait'], ['你', '猜', 'guess'], [foe, WAIT, 'wait']],
      text: '每手轮换，这次你来猜。点错不落子，到时间没点直接判负。',
      stones: bot ? 8 : 6,
      bans,
      marks: [q(9, 7), q(3, 7), q(9, 9)],
      tap: { x: 9, y: 7 },
    },
    {
      task: { tone: 'star', icon: '选', title: '选点前，可以用 🛡️' },
      who: [['你或队友', '用 🛡️', 'star'], [foe, WAIT, 'wait']],
      text: `连着 ${need} 次想到一块，得一个 🛡️。轮到你们选点时，能消除棋盘上一个禁点。`,
      stones: bot ? 8 : 6,
      bans,
      shield: true,
    },
    {
      task: { tone: 'show', icon: '🛡️', title: '禁点消除了' },
      who: [],
      text: '横幅会写明现在在帮哪种棋：金色是选好点，红色是制造障碍，蓝色是猜。先连成五颗的赢，下棋时不能聊天。',
      stones: bot ? 8 : 6,
    },
  ];
  return list.filter((x) => x !== null);
}

/** 搅局教程：遮住整页，只亮一块演示棋盘，照着圈出来的地方点，一步步走完 */
export function DuoCoach({ mode, rule, need, onClose }: { mode: DuoMode; rule: DuoBanRule; need: number; onClose: () => void }) {
  const [i, setI] = useState(0);
  const all = steps(mode, rule, need);
  const s = all[i]!;
  const last = i === all.length - 1;
  const next = () => (last ? onClose() : setI(i + 1));
  const pct = (v: number) => `${((22 + 24 * v) / 380) * 100}%`;
  return (
    <div class="duo-coach" role="dialog" aria-modal="true" aria-label="搅局怎么玩">
      <div class="duo-coach-in">
        <div class="duo-coach-top">
          <b>怎么玩 {i + 1}/{all.length}</b>
          <button onClick={onClose}>跳过</button>
        </div>
        <DuoTaskBar task={s.task} left={null} />
        <div class="duo-who">
          {s.who.map(([name, does, tone]) => (
            <span key={name} class={tone}><b>{name}</b>{does}</span>
          ))}
        </div>
        <div class={`duo-coach-board duo-frame ${s.task.tone}`}>
          <Board stones={STONES.slice(0, s.stones)} showNumbers={false} showCoords={false} duoMarks={s.marks} bans={s.bans} bansPick={s.shield} />
          {s.tap ? (
            <button key={i} class="duo-tap" style={{ left: pct(s.tap.x), top: pct(s.tap.y) }} onClick={next}><span>点这里</span></button>
          ) : null}
        </div>
        <p>{s.text}</p>
        <div class="duo-guide-btns">
          {i ? <button onClick={() => setI(i - 1)}>上一步</button> : null}
          {s.tap ? null : s.shield ? <button class="main duo-pulse" onClick={next}>🛡️ 消除禁点</button> : <button class="main" onClick={next}>{last ? '知道了' : '下一步'}</button>}
        </div>
      </div>
    </div>
  );
}

const HOW: Record<Exclude<DuoAsk, 'free'>, ComponentChildren> = {
  star: <>选一个你们该下的地方，点一下棋盘，<b>再点一次</b>确定。队友要猜中它才能落子。</>,
  fake: <>在对面想下的地方放一个干扰点，<b>再点一次</b>确定。他们点中了，这手就下不成。</>,
  guess: <>几个 <b>?</b> 里只有一个是队友选的。点对了落子，点错了不落子，那里变成禁点。</>,
};

/** 对局里第一次轮到某个任务：遮住别的，只亮横幅和棋盘，下面说一句怎么做。遮罩不挡点击 */
export function DuoSpot({ ask }: { ask: Exclude<DuoAsk, 'free'> }) {
  return (
    <>
      <div class="duo-dim" />
      <p class="duo-spot-tip" role="note">{HOW[ask]}</p>
    </>
  );
}
