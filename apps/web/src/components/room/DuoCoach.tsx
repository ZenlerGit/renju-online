import { useState } from 'preact/hooks';
import { duoText, type DuoAsk, type DuoBanRule, type DuoBanView, type DuoMark, type DuoMode, type DuoPower, type DuoTextKey, type DuoTexts, type Stone } from '@renju/core';
import { useSite } from '../../site.ts';
import { Board } from '../Board.tsx';
import { RichText } from '../RuleHelp.tsx';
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
  /** 要点 🛡️ 才往下走，值是按钮上的字 */
  shield?: string;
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

/** 横幅的标题和对局里用同一条文案 */
function steps(texts: DuoTexts, mode: DuoMode, rule: DuoBanRule, power: DuoPower, need: number): Step[] {
  const bot = mode === 'pick3';
  const foe = bot ? '机器人' : '对面两人';
  /** 演示里点错的一方：对战是对面的黑棋，打机器人是自己的白棋 */
  const missed: Stone = bot ? 'white' : 'black';
  const other: Stone = bot ? 'black' : 'white';
  const bans: DuoBanView[] = [{ x: 4, y: 4, stone: rule.who === 'both' ? 'both' : rule.who === 'own' ? missed : other, ...(rule.rounds ? { left: rule.rounds } : {}) }];
  const say = (key: DuoTextKey, stone: Stone = 'white') => duoText(texts, key, stone, { 对面: foe, 次数: need });
  const wait = say('whoWait');
  const list: (Step | null)[] = [
    {
      task: { tone: 'star', icon: '选', title: say('star') },
      who: [['你', say('whoStar'), 'star'], ['队友', wait, 'wait'], [foe, say('whoFake'), 'fake']],
      text: say('coachStar'),
      stones: 5,
      tap: { x: 8, y: 8 },
    },
    {
      task: { tone: 'wait', icon: '…', title: say('mateGuess') },
      who: [['你', wait, 'wait'], ['队友', say('whoGuess'), 'guess'], [foe, wait, 'wait']],
      text: say('coachWait'),
      stones: 5,
      marks: [star(8, 8), q(4, 4), q(9, 9)],
    },
    {
      task: { tone: 'show', icon: '♥', title: say('hit') },
      who: [],
      text: say('coachHit'),
      stones: 5,
      marks: [{ x: 8, y: 8, kind: 'heart' }],
    },
    bot ? null : {
      task: { tone: 'fake', icon: '扰', title: say('fake', 'black') },
      who: [['你和队友', say('whoFake'), 'fake'], [foe, say('whoStar'), 'star']],
      text: say('coachFake', 'black'),
      stones: 6,
      tap: { x: 4, y: 4 },
    },
    {
      task: { tone: 'show', icon: '✕', title: say('miss', missed), sub: banText(texts, rule, missed) },
      who: [],
      text: say(bot ? 'coachMissBot' : 'coachMiss', missed),
      stones: bot ? 7 : 6,
      bans,
    },
    {
      task: { tone: 'guess', icon: '?', title: say('guess') },
      who: [['队友', wait, 'wait'], ['你', say('whoGuess'), 'guess'], [foe, wait, 'wait']],
      text: say('coachGuess'),
      stones: bot ? 8 : 6,
      bans,
      marks: [q(9, 7), q(3, 7), q(9, 9)],
      tap: { x: 9, y: 7 },
    },
    power === 'ban' ? null : {
      task: { tone: 'guess', icon: '?', title: say('coachHintTitle') },
      who: [['队友', wait, 'wait'], ['你', say('whoPower'), 'guess'], [foe, wait, 'wait']],
      text: say('coachHint'),
      stones: bot ? 8 : 6,
      bans,
      marks: [q(9, 7), q(3, 7), q(9, 9)],
      shield: say('powerFake'),
    },
    power === 'fake' ? null : {
      task: { tone: 'star', icon: '选', title: say('coachShieldTitle') },
      who: [['你或队友', say('whoPower'), 'star'], [foe, wait, 'wait']],
      text: say('coachShield'),
      stones: bot ? 8 : 6,
      bans,
      shield: say('powerBan'),
    },
    {
      task: { tone: 'show', icon: '🛡️', title: say('coachEndTitle') },
      who: [],
      text: say('coachEnd'),
      stones: bot ? 8 : 6,
    },
  ];
  return list.filter((x) => x !== null);
}

/** 搅局教程：遮住整页，只亮一块演示棋盘，照着圈出来的地方点，一步步走完 */
export function DuoCoach({ mode, rule, power, need, onClose }: { mode: DuoMode; rule: DuoBanRule; power: DuoPower; need: number; onClose: () => void }) {
  const [i, setI] = useState(0);
  const all = steps(useSite().duo.texts, mode, rule, power, need);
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
          <Board stones={STONES.slice(0, s.stones)} showNumbers={false} showCoords={false} duoMarks={s.marks} bans={s.bans} bansPick={!!s.shield && !s.marks} />
          {s.tap ? (
            <button key={i} class="duo-tap" style={{ left: pct(s.tap.x), top: pct(s.tap.y) }} onClick={next}><span>点这里</span></button>
          ) : null}
        </div>
        <p><RichText text={s.text} /></p>
        <div class="duo-guide-btns">
          {i ? <button onClick={() => setI(i - 1)}>上一步</button> : null}
          {s.tap ? null : s.shield ? <button class="main duo-pulse" onClick={next}>🛡️ {s.shield}</button> : <button class="main" onClick={next}>{last ? '知道了' : '下一步'}</button>}
        </div>
      </div>
    </div>
  );
}

const TIP = { star: 'tipStar', fake: 'tipFake', guess: 'tipGuess' } as const;

/** 对局里第一次轮到某个任务：遮住别的，只亮横幅和棋盘，下面说一句怎么做。遮罩不挡点击 */
export function DuoSpot({ ask }: { ask: Exclude<DuoAsk, 'free'> }) {
  const { texts } = useSite().duo;
  return (
    <>
      <div class="duo-dim" />
      <p class="duo-spot-tip" role="note"><RichText text={duoText(texts, TIP[ask])} /></p>
    </>
  );
}
