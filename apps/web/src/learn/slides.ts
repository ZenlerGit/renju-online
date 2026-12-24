import { askSide, beatStones, Board, DIRECTIONS, LEARN_PHRASES, learnPoints, lineLength, type Ask, type Beat, type LearnStone, type LessonStep, type Marks, type Point } from '@renju/core';

/** 一句讲解要放的画面：先摆 base，再一颗颗落 drops，落完画 marks */
export interface Slide {
  say: string;
  base: LearnStone[];
  drops: LearnStone[];
  marks: Marks;
  /** 第几步 */
  step: number;
  /** 讲完这句要提问 */
  ask?: Ask;
}

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
export const has = (ps: readonly Point[], p: Point): boolean => ps.some((q) => same(p, q));

function lay(beats: readonly Beat[], from: readonly LearnStone[], step: number, first: Marks): Slide[] {
  let stones = [...from];
  let marks = first;
  return beats.map((b) => {
    const { base, drops } = beatStones(stones, b, from);
    stones = [...base, ...drops];
    marks = b.marks ?? marks;
    return { say: b.say, base, drops, marks, step };
  });
}

/** 整课一句一张，能随便往前往后翻 */
export function slidesOf(steps: readonly LessonStep[]): Slide[] {
  const out: Slide[] = [];
  steps.forEach((s, i) => {
    const last = out.at(-1);
    out.push(...lay(s.beats, last ? [...last.base, ...last.drops] : [], i, last?.marks ?? {}));
    out.at(-1)!.ask = s.ask;
  });
  return out;
}

export interface Answer {
  ok: boolean;
  slides: Slide[];
}

/** 学员在 slide 提问时点了 p：接着放什么 */
export function answerPoint(slide: Slide, ask: Extract<Ask, { kind: 'point' }>, p: Point): Answer {
  const start = [...slide.base, ...slide.drops];
  const after = [...start, { ...p, stone: askSide(ask, start) }];
  // 写 'start' 要回到提问时的局面，所以学员的子不算进起点
  const tell = (ok: boolean, beats: readonly Beat[]): Answer => {
    let stones = after;
    let marks: Marks = {};
    return {
      ok,
      slides: beats.map((b) => {
        const { base, drops } = beatStones(stones, b, start);
        stones = [...base, ...drops];
        marks = b.marks ?? marks;
        return { say: b.say, base, drops, marks, step: slide.step };
      }),
    };
  };
  if (has(learnPoints(ask.good), p)) return tell(true, ask.right ?? [{ say: LEARN_PHRASES.right }]);
  const fine = ask.fine?.find((f) => has(learnPoints(f.at), p));
  if (fine) return tell(true, fine.then);
  if (has(learnPoints(ask.also), p)) return tell(true, [{ say: LEARN_PHRASES.also }]);
  if (has(learnPoints(ask.unsure), p)) return tell(false, [{ say: LEARN_PHRASES.unsure }]);
  const bad = ask.bad?.find((b) => has(learnPoints(b.at), p));
  if (bad) return tell(false, bad.then);
  if (ask.rest === 'win') return tell(true, [{ say: LEARN_PHRASES.also }]);
  return tell(false, ask.rest ?? ask.wrong ?? [{ say: LEARN_PHRASES.unsure }]);
}

/** 选择题、找点题、数一数的结果 */
export function answerRest(slide: Slide, ask: Ask, ok: boolean, marks: Marks): Answer {
  const start = [...slide.base, ...slide.drops];
  const beats = (ok ? ask.right : ask.wrong) ?? [{ say: ok ? LEARN_PHRASES.right : ask.kind === 'all' ? LEARN_PHRASES.missed : LEARN_PHRASES.wrong }];
  return { ok, slides: lay(beats, start, slide.step, marks) };
}

/** 最后落的子连成五了没有（黑棋要正好五个） */
export function fiveOf(stones: readonly LearnStone[]): Point[] | undefined {
  const last = stones.at(-1);
  if (!last) return undefined;
  const b = new Board();
  for (const s of stones) b.place(s.x, s.y, s.stone);
  for (const [dx, dy] of DIRECTIONS) {
    const n = lineLength(b, last.x, last.y, dx, dy, last.stone);
    if (n < 5 || (last.stone === 'black' && n > 5)) continue;
    let { x, y } = last;
    while (b.at(x - dx, y - dy) === last.stone) {
      x -= dx;
      y -= dy;
    }
    return Array.from({ length: n }, (_, i) => ({ x: x + dx * i, y: y + dy * i }));
  }
  return undefined;
}
