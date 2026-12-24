import { askSide, beatStones, getRule, learnPoints, positionToBoard, toCoord, type LearnCheck, type LearnStone, type Lesson, type Point, type Position } from '@renju/core';
import type { Analysis } from '@renju/engine';

/** 用引擎把一课里「点一个点」的题算一遍：答案对不对，有没有别的点也能赢 */

export type Analyze = (pos: Position, opts: { timeMs: number; nbest: number }) => Promise<Analysis>;

/** 整道题算多久、每个答案算多久（毫秒） */
const ROOT_MS = 3000;
const EACH_MS = 1200;
/** 一道题写了很多个对的点时，最多逐个算这么多 */
const EACH_MAX = 16;
/** 对方这么多手以内就赢，算答案写错；更远的只提醒 */
const SOON = 5;

export async function selfCheck(l: Lesson, analyze: Analyze, onStep: (done: number, all: number) => void): Promise<LearnCheck['issues']> {
  const rule = l.rule ?? 'renju';
  const issues: LearnCheck['issues'] = [];
  const all = l.steps.filter((s) => s.ask?.kind === 'point').length;
  let done = 0;
  let stones: LearnStone[] = [];
  for (const [i, step] of l.steps.entries()) {
    const from = stones;
    for (const b of step.beats) {
      const r = beatStones(stones, b, from);
      stones = [...r.base, ...r.drops];
    }
    const { ask } = step;
    if (ask?.kind !== 'point') continue;
    onStep(done++, all);
    // 一颗子都没有的是教怎么落子，不用算
    if (!stones.length) continue;
    const start = stones;
    const side = askSide(ask, start);
    const other = side === 'black' ? 'white' : 'black';
    const say = (level: 'bad' | 'warn', text: string) => issues.push({ step: i + 1, level, text });
    const names = (ps: readonly Point[]) => ps.map((p) => toCoord(p)).join(' ');
    const has = (ps: readonly Point[], p: Point) => ps.some((q) => q.x === p.x && q.y === p.y);

    const root = await analyze({ rule, stones: start, toMove: side }, { timeMs: ROOT_MS, nbest: 10 });
    const wins = root.candidates.filter((c) => (c.mate ?? 0) > 0).map((c) => c.move);
    const rights = [...learnPoints(ask.good), ...learnPoints(ask.also), ...(ask.fine ?? []).flatMap((f) => learnPoints(f.at))];
    const board = positionToBoard({ rule, stones: start, toMove: side });
    const five = (p: Point) => {
      const b = board.clone();
      b.place(p.x, p.y, side);
      return getRule(rule).isWin(b, p.x, p.y, side);
    };

    /** 下在 p 之后，对方还要几手赢；我方赢是负数，没算出来是 0 */
    const reply = async (p: Point) => (await analyze({ rule, stones: [...start, { ...p, stone: side }], toMove: other }, { timeMs: EACH_MS, nbest: 1 })).candidates[0]?.mate ?? 0;
    const lost: Point[] = [];
    const slow: Point[] = [];
    for (const p of rights.slice(0, EACH_MAX)) {
      if (five(p)) continue;
      const mate = await reply(p);
      if (mate > SOON) slow.push(p);
      else if (mate > 0) lost.push(p);
      else if (mate < 0 && !has(wins, p)) wins.push(p);
    }
    // 引擎自己选的点也输，就是怎么下都输的题（比如体会活四挡不住），没有对错可查
    if (lost.length + slow.length && root.candidates[0] && (await reply(root.candidates[0].move)) > 0) continue;
    if (slow.length) say('warn', `${names(slow)} 挡住了眼前的，但是对方后面还能赢`);
    if (lost.length) say('bad', `${names(lost)} 写成对的，但是下了会输`);
    if (!wins.length) continue;

    const wrong = (ask.bad ?? []).flatMap((b) => learnPoints(b.at));
    const marked = wins.filter((p) => has(wrong, p));
    if (marked.length) say('bad', `${names(marked)} 写成错的，但是也能赢`);
    if (!rights.some((p) => has(wins, p))) {
      say('warn', `有必胜的点 ${names(wins)}，答案不是（不是问怎么赢的题不用管）`);
      continue;
    }
    // 一步就连成五个的题，慢一点的赢法不算漏
    if (five(learnPoints(ask.good)[0]!)) continue;
    const missed = wins.filter((p) => !has(rights, p) && !has(wrong, p) && !has(learnPoints(ask.unsure), p));
    if (missed.length) say('warn', `${names(missed)} 也能赢，答案里没写`);
  }
  return issues;
}
