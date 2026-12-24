import { Board, toCoord, type Point } from '../board.ts';
import { getRule } from '../rules/index.ts';
import { askSide, beatStones, learnPoints, learnStones, type LearnStone } from './play.ts';
import { itemSchema, packSchema, type Beat, type LearnItem, type Lesson, type Marks } from './schema.ts';

/** 上传前的检查：格式，再把每句话摆一遍。errors 有内容就不收；warns 只提醒；holds 是能存、但不能发布的原因 */
export interface CheckedItem {
  item: LearnItem | null;
  /** 第几条（从 1 起）和名字，报错时用 */
  label: string;
  errors: string[];
  warns: string[];
}

export function holdsOf(item: LearnItem): string[] {
  const out = item.source.filter((s) => s.use !== 'ok').map((s) => `「${s.name}」还不能公开`);
  if (item.kind === 'theory') for (const t of item.todo ?? []) out.push(t);
  return out;
}

export function checkPack(raw: unknown): { error: string | null; items: CheckedItem[] } {
  const pack = packSchema.safeParse(raw);
  if (!pack.success) return { error: `不是学习包：${pack.error.issues[0]!.path.join('.')} ${pack.error.issues[0]!.message}`, items: [] };
  const seen = new Set<string>();
  const names = new Map<string, string>();
  const items = pack.data.items.map((x, i): CheckedItem => {
    const o = (x ?? {}) as { id?: unknown; title?: unknown; name?: unknown };
    const out: CheckedItem = { item: null, label: `第 ${i + 1} 条 ${String(o.title ?? o.name ?? o.id ?? '')}`.trim(), errors: [], warns: [] };
    const r = itemSchema.safeParse(x);
    if (!r.success) {
      out.errors = r.error.issues.slice(0, 5).map((e) => `${e.path.join('.')}：${e.message}`);
      return out;
    }
    out.item = r.data;
    if (seen.has(r.data.id)) out.errors.push(`id 重复：${r.data.id}`);
    seen.add(r.data.id);
    if (r.data.kind === 'lesson') checkLesson(r.data, out);
    if (r.data.kind === 'theory') {
      for (const n of [r.data.name, ...(r.data.alias ?? [])]) {
        if (names.has(n)) out.errors.push(`「${n}」和「${names.get(n)}」重名`);
        names.set(n, r.data.name);
      }
      if (r.data.pos) checkBeats([{ say: r.data.name, pos: r.data.pos, marks: r.data.marks }], [], '小棋盘', out);
    }
    return out;
  });
  return { error: null, items };
}

const key = (p: Point) => toCoord(p);
const repeated = (ps: readonly Point[]): string | null => {
  const seen = new Set<string>();
  for (const p of ps) {
    if (seen.has(key(p))) return key(p);
    seen.add(key(p));
  }
  return null;
};

function boardOf(stones: readonly LearnStone[]): Board {
  const b = new Board();
  for (const s of stones) b.place(s.x, s.y, s.stone);
  return b;
}

function checkMarks(marks: Marks, stones: readonly LearnStone[], where: string, out: CheckedItem): void {
  const at = new Map(stones.map((s) => [key(s), s.stone]));
  for (const l of marks.lines ?? []) {
    const colors = new Set(learnPoints(l.on).map((p) => at.get(key(p))));
    if (colors.has(undefined) || colors.size > 1) out.warns.push(`${where}：连线 ${l.on} 没有全落在同一方的子上`);
  }
}

/** 一句句摆过去，返回最后的局面 */
function checkBeats(beats: readonly Beat[], from: readonly LearnStone[], where: string, out: CheckedItem): LearnStone[] {
  let stones = [...from];
  beats.forEach((b, i) => {
    const here = `${where}第 ${i + 1} 句`;
    const { base, drops } = beatStones(stones, b, from);
    stones = [...base, ...drops];
    const twice = repeated(stones);
    if (twice) out.errors.push(`${here}：${twice} 上已经有子了`);
    if (b.pos?.startsWith('b:') && b.pos !== 'b:;w:' && !base.length) out.errors.push(`${here}：局面读不出来`);
    if (b.marks) checkMarks(b.marks, stones, here, out);
    if (/(?:[A-O]\d+[^A-O，。！？；：]{0,3}){4}/.test(b.say)) out.warns.push(`${here}：一口气念 4 个以上坐标，听不清，最好拆开`);
  });
  return stones;
}

function checkLesson(l: Lesson, out: CheckedItem): void {
  const rule = getRule(l.rule ?? 'renju');
  if (repeated(learnStones(l.cover))) out.errors.push('封面有两颗子在同一个点');
  let stones: LearnStone[] = [];
  l.steps.forEach((step, i) => {
    const here = `第 ${i + 1} 步`;
    stones = checkBeats(step.beats, stones, here, out);
    const { ask } = step;
    if (!ask) return;
    const start = stones;
    const side = askSide(ask, start);
    const after = (p: Point, beats: readonly Beat[], what: string) => checkBeats(beats, [...start, { ...p, stone: side }], `${here}${what}`, out);
    if (ask.kind === 'choose') {
      if (!ask.options.some((o) => o.ok)) out.errors.push(`${here}：没写哪个选项是对的`);
      if (ask.right) checkBeats(ask.right, start, `${here}答对`, out);
      if (ask.wrong) checkBeats(ask.wrong, start, `${here}答错`, out);
      return;
    }
    if (ask.kind === 'all') {
      const twice = repeated(learnPoints(ask.points));
      if (twice) out.errors.push(`${here}：答案里 ${twice} 写了两次`);
      if (ask.right) checkBeats(ask.right, start, `${here}答对`, out);
      if (ask.wrong) checkBeats(ask.wrong, start, `${here}答错`, out);
      return;
    }
    if (ask.kind === 'count') {
      for (const r of ask.rows) {
        checkMarks({ lines: r.lines }, start, `${here}${r.name}`, out);
        if (r.lines && r.lines.length !== r.n) out.errors.push(`${here}：${r.name} 写了 ${r.n} 个，画了 ${r.lines.length} 条`);
      }
      if (ask.right) checkBeats(ask.right, start, `${here}答对`, out);
      if (ask.wrong) checkBeats(ask.wrong, start, `${here}答错`, out);
      return;
    }
    const good = learnPoints(ask.good);
    if (good.length !== 1) out.errors.push(`${here}：good 只能写一个点，其他的写进 also`);
    const wins = [...good, ...learnPoints(ask.also), ...(ask.fine ?? []).flatMap((f) => learnPoints(f.at))];
    const listed = [...wins, ...learnPoints(ask.unsure), ...(ask.bad ?? []).flatMap((b) => learnPoints(b.at))];
    const twice = repeated(listed);
    if (twice) out.errors.push(`${here}：${twice} 在答案里写了两次`);
    const board = boardOf(start);
    for (const p of listed) if (!board.isEmpty(p.x, p.y)) out.errors.push(`${here}：答案 ${key(p)} 上已经有子了`);
    for (const p of wins) if (board.isEmpty(p.x, p.y) && rule.forbidden(board, p.x, p.y, side)) out.errors.push(`${here}：答案 ${key(p)} 是禁手`);
    if (ask.right) after(good[0]!, ask.right, '答对');
    for (const b of [...(ask.fine ?? []), ...(ask.bad ?? [])]) for (const p of learnPoints(b.at)) after(p, b.then, `点 ${key(p)}`);
    if (Array.isArray(ask.rest)) {
      // 剩下的点每个都摆一遍：对方的应手撞上了学员的子，这句话就不能用在这个点上
      const known = new Set(listed.map(key));
      const probe: CheckedItem = { item: null, label: '', errors: [], warns: [] };
      const clash: string[] = [];
      for (let y = 0; y < board.size; y++) {
        for (let x = 0; x < board.size; x++) {
          if (!board.isEmpty(x, y) || known.has(key({ x, y }))) continue;
          probe.errors = [];
          checkBeats(ask.rest, [...start, { x, y, stone: side }], '', probe);
          if (probe.errors.length) clash.push(key({ x, y }));
        }
      }
      if (clash.length) out.errors.push(`${here}：rest 的讲法对 ${clash.join(' ')} 摆不出来，这几个点要单独写`);
    }
  });
}
