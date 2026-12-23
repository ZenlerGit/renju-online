import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { DuoAsk, DuoMark, DuoMode } from '@renju/core';
import { Board } from '../Board.tsx';
import { DuoTaskBar, type DuoTask } from './Duo.tsx';

type Tone = DuoTask['tone'];
interface Step {
  task: DuoTask;
  /** 这一步每个人在干什么 */
  who: [name: string, does: string, tone: Tone][];
  text: string;
  /** 棋盘上已经有几颗子 */
  stones: number;
  marks?: DuoMark[];
  /** 要点棋盘上哪里才往下走 */
  tap?: { x: number; y: number };
  /** 要点 🛡️ 才往下走 */
  shield?: true;
}

/** 演示的棋：前 4 手是开头四个人各下的一手 */
const STONES = ([[7, 7], [8, 6], [6, 6], [6, 8], [5, 5], [8, 8]] as const).map(([x, y], i) => ({ x, y, stone: i % 2 ? ('white' as const) : ('black' as const) }));
const q = (x: number, y: number): DuoMark => ({ x, y, kind: 'q' });
const star = (x: number, y: number): DuoMark => ({ x, y, kind: 'star' });
const WAIT = '等';

function steps(mode: DuoMode, need: number): Step[] {
  const bot = mode === 'pick3';
  const foe = bot ? '机器人' : '对面两人';
  const list: (Step | null)[] = [
    bot ? null : {
      task: { tone: 'star', icon: '★', title: '轮到你下' },
      who: [['你', '下一手', 'star'], ['其他人', WAIT, 'wait']],
      text: '开头四个人轮流各下一手，不用猜。',
      stones: 0,
      tap: { x: 7, y: 7 },
    },
    {
      task: { tone: 'star', icon: '★', title: '轮到你出题' },
      who: [['你', '选真点', 'star'], ['队友', WAIT, 'wait'], [foe, '放假点', 'fake']],
      text: '选你想下的地方，这是真点。到时间没选，队友就只能猜假点了。',
      stones: 4,
      tap: { x: 5, y: 5 },
    },
    {
      task: { tone: 'wait', icon: '…', title: '队友在猜' },
      who: [['你', WAIT, 'wait'], ['队友', '猜', 'guess'], [foe, WAIT, 'wait']],
      text: `★ 是你选的真点，两个 ? 是${foe}放的假点。队友看到的三个都是 ?，要猜哪个是你选的。`,
      stones: 4,
      marks: [star(5, 5), q(9, 9), q(8, 8)],
    },
    bot ? null : {
      task: { tone: 'fake', icon: '假', title: '轮到你放假点' },
      who: [['你和队友', '各放一个假点', 'fake'], ['对面一人', '选真点', 'star'], ['对面另一人', WAIT, 'wait']],
      text: '对面出题时，你和队友各放一个假点。放得越像要下的地方，越容易骗到。',
      stones: 5,
      tap: { x: 9, y: 5 },
    },
    {
      task: { tone: 'guess', icon: '?', title: '轮到你猜' },
      who: [['队友', '出过题了', 'wait'], ['你', '猜', 'guess'], [foe, WAIT, 'wait']],
      text: '每手轮换，这次队友出题、你来猜。点哪个，棋就下在哪。到时间没点，直接判负。',
      stones: 6,
      marks: [q(9, 7), q(4, 4), q(9, 9)],
      tap: { x: 4, y: 4 },
    },
    {
      task: { tone: 'show', icon: '♥', title: '猜中了' },
      who: [],
      text: `猜中加一颗 ♥，猜错 ♥ 清零。${need} 颗换一个 🛡️。`,
      stones: 6,
      marks: [{ x: 4, y: 4, kind: 'heart' }],
    },
    {
      task: { tone: 'guess', icon: '?', title: '轮到你猜，有 🛡️' },
      who: [['你', '猜，或用 🛡️', 'guess'], ['其他人', WAIT, 'wait']],
      text: '猜不出来就用 🛡️：去掉假点，直接下在真点。用了的这一手不加 ♥。',
      stones: 6,
      marks: [q(9, 7), q(4, 4), q(9, 9)],
      shield: true,
    },
    {
      task: { tone: 'show', icon: '🛡️', title: '直接下在真点' },
      who: [],
      text: `轮到你时，棋盘上方会写要干什么：金色是出题，${bot ? '' : '红色是放假点，'}蓝色是猜。下棋时不能聊天。`,
      stones: 6,
      marks: [star(4, 4)],
    },
  ];
  return list.filter((x) => x !== null);
}

/** 搅局教程：遮住整页，只亮一块演示棋盘，照着圈出来的地方点，一步步走完 */
export function DuoCoach({ mode, need, onClose }: { mode: DuoMode; need: number; onClose: () => void }) {
  const [i, setI] = useState(0);
  const all = steps(mode, need);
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
          <Board stones={STONES.slice(0, s.stones)} showNumbers={false} showCoords={false} duoMarks={s.marks} />
          {s.tap ? (
            <button key={i} class="duo-tap" style={{ left: pct(s.tap.x), top: pct(s.tap.y) }} onClick={next}><span>点这里</span></button>
          ) : null}
        </div>
        <p>{s.text}</p>
        <div class="duo-guide-btns">
          {i ? <button onClick={() => setI(i - 1)}>上一步</button> : null}
          {s.tap ? null : s.shield ? <button class="main duo-pulse" onClick={next}>🛡️ 去掉假点</button> : <button class="main" onClick={next}>{last ? '知道了' : '下一步'}</button>}
        </div>
      </div>
    </div>
  );
}

const HOW: Record<Exclude<DuoAsk, 'free'>, ComponentChildren> = {
  star: <>在棋盘上点你想下的地方，<b>再点一次</b>确定。队友看不到你选了哪。</>,
  fake: <>放一个假点，<b>再点一次</b>确定。放在像要下的地方，更容易骗到对面。</>,
  guess: <>点你觉得是队友选的那个 <b>?</b>，棋就下在那。到时间没点直接判负。</>,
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
