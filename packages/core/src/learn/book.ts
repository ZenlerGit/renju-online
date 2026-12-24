import { BOARD_SIZE, type Point } from '../board.ts';
import { KIFU_ROOT, KifuFlag, KifuTree } from '../kifu/tree.ts';
import { movesFromString } from '../record.ts';

/**
 * 开局谱的分段文件和分支状态。
 *
 * 一份谱切成「主干」和若干段：主干从空棋盘开始，段接在某个局面下面，走到那里才下载。
 * 一段的内容是那个局面往下的树，前序排列，每个节点 2 字节起：
 *   点（0-224，225 是不在棋盘上）、标记（位 0 棋盘文字、1 虚手、2 带字、3 锁定，高 4 位是孩子数，15 表示后面另写）。
 * 文件开头是用到的字（棋盘文字和批注共用）；节点后面是批注：条数，每条「离上一条隔几个节点、第几个字」。锁定的点不带批注。
 */

const LABEL = 1;
const VIRTUAL = 2;
const TEXT = 4;
const LOCKED = 8;
const NO_POINT = BOARD_SIZE * BOARD_SIZE;

/** soon：只给到黑 5 的结论，后面的变化不给 */
export type BranchState = 'open' | 'lock' | 'soon' | 'hide';
/** 改过状态的分支：着法串 → 状态。没写的跟上级，最上面没写就是隐藏 */
export type BranchStates = Record<string, BranchState>;

/** 着法串里有几手 */
const depthOf = (key: string) => key.match(/[a-o]\d+/g)?.length ?? 0;

/** key 是 top 自己或它下面的局面（h1 不算 h10 的上级） */
const under = (key: string, top: string) => key.startsWith(top) && !/\d/.test(key[top.length] ?? '');

export function branchState(states: BranchStates, key: string): BranchState {
  for (let k = key; ; k = k.replace(/[a-o]\d+$/, '')) {
    const s = states[k];
    if (s) return s;
    if (!k) return 'hide';
  }
}

/** 这个局面怎么给玩家：open 给、lock 只给个锁、soon 给到黑 5、hide 不给；path 是自己不开放，但下面有开放的，只当过路 */
export function branchView(states: BranchStates, key: string): BranchState | 'path' {
  const own = branchState(states, key);
  if (own === 'open') return own;
  return Object.entries(states).some(([k, s]) => s !== 'hide' && k !== key && under(k, key)) ? 'path' : own;
}

/** 下面有没有单独设过状态的分支 */
export function branchSplits(states: BranchStates, key: string): boolean {
  return Object.keys(states).some((k) => k !== key && under(k, key));
}

/** 只有结论、还没有后续的点，棋盘文字就是结论（都是对黑棋说的） */
export const VERDICT_MARK = { win: '胜', balance: '平', lose: '负' } as const;
const VERDICTS: readonly string[] = Object.values(VERDICT_MARK);

/** 只有结论，后面的变化还没有 */
export function isSoon(tree: KifuTree, i: number): boolean {
  return VERDICTS.includes(tree.boardText(i)) && !tree.moveChildren(i).length;
}

/** 下面每一支都只有结论 */
export function onlyVerdicts(tree: KifuTree, i: number): boolean {
  const kids = tree.moveChildren(i);
  return kids.length > 0 && kids.every((c) => isSoon(tree, c));
}

/** 这一点对黑棋的结论：自己写了就按写的；没写就看黑棋下一步里最好的 */
export function verdictOf(tree: KifuTree, i: number): keyof typeof VERDICT_MARK | null {
  const texts = VERDICTS.includes(tree.boardText(i)) ? [tree.boardText(i)] : tree.nextStone(i) === 'black' ? tree.moveChildren(i).map((c) => tree.boardText(c)) : [];
  for (const [k, v] of Object.entries(VERDICT_MARK)) if (texts.includes(v)) return k as keyof typeof VERDICT_MARK;
  return null;
}

/** 整个开局锁定时，锁挂在第一个岔口的每一支上，前面几手照样摆出来 */
export function lockAtFork(tree: KifuTree, states: BranchStates): BranchStates {
  if (states[''] !== 'lock') return states;
  let at = KIFU_ROOT;
  for (let kids = tree.moveChildren(at); kids.length === 1; kids = tree.moveChildren(at)) at = kids[0]!;
  const { '': _, ...rest } = states;
  for (const c of tree.moveChildren(at)) rest[tree.moveKey(c)] ??= 'lock';
  return rest;
}

class Writer {
  private buf = new Uint8Array(1024);
  private n = 0;
  byte(v: number): void {
    if (this.n === this.buf.length) {
      const next = new Uint8Array(this.n * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.n++] = v;
  }
  num(v: number): void {
    for (; v > 127; v = Math.floor(v / 128)) this.byte((v & 127) | 128);
    this.byte(v);
  }
  done(): Uint8Array<ArrayBuffer> {
    return this.buf.slice(0, this.n);
  }
}

/**
 * 写出 at 往下的内容。cuts 里的节点只写自己，下面的另成一段；
 * 给了 states 就只写玩家能看到的，锁定的分支只留一个带锁的点。
 */
export function packBook(tree: KifuTree, at: number, opt: { cuts?: ReadonlySet<number>; states?: BranchStates } = {}): { bytes: Uint8Array<ArrayBuffer>; nodes: number } {
  const { cuts, states } = opt;
  const texts = new Map<string, number>();
  const textOf = (t: string) => {
    if (!texts.has(t)) texts.set(t, texts.size);
    return texts.get(t)!;
  };
  const body = new Writer();
  const notes: [number, number][] = [];
  let nodes = 0;

  const write = (i: number, key: string) => {
    const label = tree.isLabel(i);
    const p = tree.point(i);
    const here = states && !label ? key + tree.moveKeyOf(i) : '';
    const view = states && !label ? branchView(states, here) : 'open';
    const text = view === 'lock' ? '' : tree.boardText(i);
    const kids = view === 'lock' || cuts?.has(i) || (view === 'soon' && depthOf(here) >= 5) ? [] : visible(i, here, view === 'open');
    const note = view === 'lock' ? '' : tree.comment(i);
    if (note) notes.push([nodes, textOf(note)]);
    nodes++;
    body.byte(p ? p.y * BOARD_SIZE + p.x : NO_POINT);
    body.byte((label ? LABEL : 0) | (tree.isVirtual(i) ? VIRTUAL : 0) | (text ? TEXT : 0) | (view === 'lock' ? LOCKED : 0) | (Math.min(kids.length, 15) << 4));
    if (kids.length >= 15) body.num(kids.length);
    if (text) body.num(textOf(text));
    for (const k of kids) write(k, here);
  };
  const visible = (i: number, key: string, open: boolean) =>
    tree.children(i).filter((c) => (!states ? true : tree.isLabel(c) ? open : branchView(states, key + tree.moveKeyOf(c)) !== 'hide'));

  const root = states ? tree.moveKey(at) : '';
  const top = visible(at, root, !states || branchState(states, root) === 'open');
  for (const k of top) write(k, root);
  body.num(notes.length);
  let last = 0;
  for (const [n, t] of notes) {
    body.num(n - last);
    body.num(t);
    last = n;
  }

  const out = new Writer();
  out.num(texts.size);
  for (const t of texts.keys()) {
    const b = new TextEncoder().encode(t);
    out.num(b.length);
    for (const v of b) out.byte(v);
  }
  out.num(top.length);
  const head = out.done();
  const tail = body.done();
  const bytes = new Uint8Array(head.length + tail.length);
  bytes.set(head);
  bytes.set(tail, head.length);
  return { bytes, nodes };
}

/** 把一段接到 at 下面 */
export function unpackBook(tree: KifuTree, at: number, bytes: Uint8Array): void {
  let o = 0;
  const byte = () => {
    if (o >= bytes.length) throw new Error('开局谱文件不完整');
    return bytes[o++]!;
  };
  const num = () => {
    let v = 0;
    for (let m = 1; ; m *= 128) {
      const b = byte();
      v += (b & 127) * m;
      if (b < 128) return v;
    }
  };
  const texts: string[] = [];
  for (let n = num(); n > 0; n--) {
    const len = num();
    texts.push(new TextDecoder().decode(bytes.subarray(o, o + len)));
    o += len;
  }
  const made: number[] = [];
  const read = (parent: number) => {
    const c = byte();
    const f = byte();
    const p: Point | null = c === NO_POINT ? null : { x: c % BOARD_SIZE, y: Math.floor(c / BOARD_SIZE) };
    const kids = f >> 4 === 15 ? num() : f >> 4;
    const text = f & TEXT ? (texts[num()] ?? '') : '';
    if (!(f & LABEL) && !p) throw new Error('开局谱文件不对');
    const i = f & LABEL ? tree.addLabel(parent, p, text) : tree.addMove(parent, p!, (f & VIRTUAL ? KifuFlag.Virtual : 0) | (f & LOCKED ? KifuFlag.Locked : 0));
    if (text && !(f & LABEL)) tree.setBoardText(i, text);
    made.push(i);
    for (let k = 0; k < kids; k++) read(i);
  };
  for (let n = num(); n > 0; n--) read(at);
  let n = 0;
  for (let k = num(); k > 0; k--) {
    n += num();
    const i = made[n];
    if (i === undefined) throw new Error('开局谱文件不对');
    tree.setComment(i, texts[num()] ?? '');
  }
}

/** 空棋盘走到 key 的树，段接在返回的节点下面 */
export function bookRoot(key: string): { tree: KifuTree; at: number } {
  const tree = new KifuTree();
  let at = KIFU_ROOT;
  for (const p of movesFromString(key)) at = tree.addMove(at, p);
  return { tree, at };
}

/** 一份普通棋谱从哪里切开：一段不超过 max 个节点，不到 min 的留在主干里 */
export function cutBook(tree: KifuTree, min = 300, max = 20_000): Set<number> {
  const size = new Int32Array(tree.size).fill(1);
  for (let i = tree.size - 1; i > 0; i--) size[tree.parent(i)]! += size[i]!;
  const cuts = new Set<number>();
  const stack = [KIFU_ROOT];
  while (stack.length) {
    for (const c of tree.moveChildren(stack.pop()!)) {
      if (size[c]! > max) stack.push(c);
      else if (size[c]! >= min) cuts.add(c);
    }
  }
  return cuts;
}
