import { BOARD_SIZE, parseCoord, toCoord } from './board.ts';

/** 做棋题：先判断该杀、该守还是该做棋，再下一手。正解是题目的 answer[0]，讲解是 explain */
export const QUIZ_JUDGES = { kill: '该杀', guard: '该守', build: '该做棋' } as const;
export type QuizJudge = keyof typeof QUIZ_JUDGES;

export interface SanshouQuiz {
  judge: QuizJudge;
  /** 只能从这几个点里选，score 是答完显示的分（最好的 100）；空的就是全盘随便点 */
  options: { at: string; score: number }[];
  /** 变化演示：从题目局面开始双方轮流下，'-' 是这一手不下 */
  lines: { title: string; moves: string[] }[];
  /** 点错时说的话 */
  bad: { at: string; text: string }[];
}

const list = (v: unknown): Record<string, unknown>[] | null => (v === undefined ? [] : Array.isArray(v) && v.every((x) => x && typeof x === 'object') ? v : null);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** 校验上传的做棋题内容，不对的返回原因。taken 是盘面上已有的子 */
export function parseQuiz(raw: unknown, answer: string | undefined, taken: readonly string[]): SanshouQuiz | string {
  if (!raw || typeof raw !== 'object') return '做棋题的 quiz 要是一个对象';
  const q = raw as Record<string, unknown>;
  if (typeof q.judge !== 'string' || !Object.hasOwn(QUIZ_JUDGES, q.judge)) return '做棋题的 judge 要写 kill、guard 或 build';
  /** 盘面上的空点，统一成大写坐标 */
  const empty = (v: unknown, used: ReadonlySet<string>): string | null => {
    const p = typeof v === 'string' ? parseCoord(v) : null;
    const c = p && toCoord(p);
    return c && !used.has(c) ? c : null;
  };
  const start = new Set(taken);
  const best = empty(answer, start);
  if (!best) return '做棋题没有正解，或正解上已经有子';
  const [rawOptions, rawLines, rawBad] = [list(q.options), list(q.lines), list(q.bad)];
  if (!rawOptions || !rawLines || !rawBad) return '做棋题的 options、lines、bad 要是列表';

  const options: SanshouQuiz['options'] = [];
  for (const o of rawOptions.slice(0, 8)) {
    const at = empty(o.at, start);
    const score = Number(o.score);
    if (!at || !Number.isFinite(score)) return '做棋题的选点坐标或分数不对';
    options.push({ at, score: Math.round(score) });
  }
  if (options.length && !options.some((o) => o.at === best)) return '做棋题的选点里没有正解';

  const lines: SanshouQuiz['lines'] = [];
  for (const l of rawLines.slice(0, 20)) {
    if (!Array.isArray(l.moves) || l.moves.length === 0) return '做棋题的变化没有着法';
    const used = new Set(start);
    const moves: string[] = [];
    for (const m of l.moves.slice(0, BOARD_SIZE * BOARD_SIZE)) {
      const at = m === '-' ? '-' : empty(m, used);
      if (!at) return `做棋题的变化里 ${String(m)} 下不了`;
      if (at !== '-') used.add(at);
      moves.push(at);
    }
    lines.push({ title: text(l.title, 30), moves });
  }

  const bad: SanshouQuiz['bad'] = [];
  for (const b of rawBad.slice(0, BOARD_SIZE * BOARD_SIZE)) {
    const at = empty(b.at, start);
    if (!at) return '做棋题的错点坐标不对';
    bad.push({ at, text: text(b.text, 300) });
  }
  return { judge: q.judge as QuizJudge, options, lines, bad };
}
