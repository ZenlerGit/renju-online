import { BOARD_SIZE, otherStone, type Point, type Stone } from '../board.ts';
import { movesToString } from '../record.ts';

/**
 * 打谱树：一份棋谱（.lib、SGF、着法串）读进来都是这棵树。
 *
 * 按列存（每种属性一个类型化数组），一百多万个节点的谱也只占几十 MB，
 * 还能整块传给 Web Worker 或存进 IndexedDB。做法参照半步五子棋（MIT）的 compact-index。
 *
 * 节点 0 是根（空棋盘）。每个节点要么是一手棋（Move），要么是挂在父节点上的棋盘文字（Label：
 * 停在父节点时，在这个点上写字，不算一手、不换手）。
 * 以后机器人按谱走、跟点、考试都只读这棵树：children / moveAt / nextStone / moves。
 */

export const KIFU_ROOT = 0;

export const KifuFlag = {
  /** 一手棋 */
  Move: 1,
  /** 这手是白棋（没有这位就是黑棋） */
  White: 2,
  /** 棋盘文字：停在父节点时写在这个点上 */
  Label: 4,
  /** 虚手：谱的作者摆在边线上凑黑白轮次的子，不画、不编号，但照样换手 */
  Virtual: 8,
  /** RenLib 的节点标记 */
  Mark: 16,
  /** 玩家自己摆的变化（试下），不属于原谱 */
  User: 32,
  /** 锁定的分支：只有这个点，下面的没给 */
  Locked: 64,
} as const;

export interface KifuMove extends Point {
  stone: Stone;
  virtual: boolean;
}

export interface KifuData {
  size: number;
  parent: Int32Array;
  firstChild: Int32Array;
  nextSibling: Int32Array;
  lastChild: Int32Array;
  point: Int16Array;
  flags: Uint8Array;
  comment: Int32Array;
  boardText: Int32Array;
  texts: string[];
}

const NO_POINT = -1;

function grow<T extends Int32Array | Int16Array | Uint8Array>(a: T, n: number): T {
  const next = new (a.constructor as new (n: number) => T)(n);
  next.set(a);
  return next;
}

export class KifuTree {
  private n = 0;
  private parentCol: Int32Array = new Int32Array(64);
  private firstChildCol: Int32Array = new Int32Array(64);
  private nextSiblingCol: Int32Array = new Int32Array(64);
  private lastChildCol: Int32Array = new Int32Array(64);
  private pointCol: Int16Array = new Int16Array(64);
  private flagsCol: Uint8Array = new Uint8Array(64);
  private commentCol: Int32Array = new Int32Array(64);
  private boardTextCol: Int32Array = new Int32Array(64);
  private texts: string[] = [];
  private textIndex = new Map<string, number>();

  constructor() {
    this.push(-1, NO_POINT, 0);
  }

  get size(): number {
    return this.n;
  }

  private push(parent: number, point: number, flags: number): number {
    if (this.n === this.parentCol.length) {
      const cap = this.n * 2;
      this.parentCol = grow(this.parentCol, cap);
      this.firstChildCol = grow(this.firstChildCol, cap);
      this.nextSiblingCol = grow(this.nextSiblingCol, cap);
      this.lastChildCol = grow(this.lastChildCol, cap);
      this.pointCol = grow(this.pointCol, cap);
      this.flagsCol = grow(this.flagsCol, cap);
      this.commentCol = grow(this.commentCol, cap);
      this.boardTextCol = grow(this.boardTextCol, cap);
    }
    const i = this.n++;
    this.parentCol[i] = parent;
    this.firstChildCol[i] = -1;
    this.nextSiblingCol[i] = -1;
    this.lastChildCol[i] = -1;
    this.pointCol[i] = point;
    this.flagsCol[i] = flags;
    this.commentCol[i] = -1;
    this.boardTextCol[i] = -1;
    if (parent >= 0) {
      const last = this.lastChildCol[parent]!;
      if (last < 0) this.firstChildCol[parent] = i;
      else this.nextSiblingCol[last] = i;
      this.lastChildCol[parent] = i;
    }
    return i;
  }

  private intern(text: string): number {
    if (!text) return -1;
    const old = this.textIndex.get(text);
    if (old !== undefined) return old;
    const i = this.texts.length;
    this.texts.push(text);
    this.textIndex.set(text, i);
    return i;
  }

  /** 在 parent 下接一手棋，颜色按轮次自动定 */
  addMove(parent: number, p: Point, extraFlags = 0): number {
    const white = this.nextStone(parent) === 'white';
    return this.push(parent, p.y * BOARD_SIZE + p.x, KifuFlag.Move | (white ? KifuFlag.White : 0) | extraFlags);
  }

  /** 在 parent 下挂一个棋盘文字（p 为 null：不在棋盘上的空节点，只带注释） */
  addLabel(parent: number, p: Point | null, text = '', extraFlags = 0): number {
    const i = this.push(parent, p ? p.y * BOARD_SIZE + p.x : NO_POINT, KifuFlag.Label | extraFlags);
    if (text) this.setBoardText(i, text);
    return i;
  }

  setComment(i: number, text: string): void {
    this.commentCol[i] = this.intern(text);
  }

  setBoardText(i: number, text: string): void {
    this.boardTextCol[i] = this.intern(text);
  }

  addFlags(i: number, flags: number): void {
    this.flagsCol[i] = this.flagsCol[i]! | flags;
  }

  parent(i: number): number {
    return this.parentCol[i]!;
  }

  flags(i: number): number {
    return this.flagsCol[i]!;
  }

  isMove(i: number): boolean {
    return (this.flagsCol[i]! & KifuFlag.Move) !== 0;
  }

  isLabel(i: number): boolean {
    return (this.flagsCol[i]! & KifuFlag.Label) !== 0;
  }

  isVirtual(i: number): boolean {
    return (this.flagsCol[i]! & KifuFlag.Virtual) !== 0;
  }

  isUser(i: number): boolean {
    return (this.flagsCol[i]! & KifuFlag.User) !== 0;
  }

  isLocked(i: number): boolean {
    return (this.flagsCol[i]! & KifuFlag.Locked) !== 0;
  }

  point(i: number): Point | null {
    const v = this.pointCol[i]!;
    return v < 0 ? null : { x: v % BOARD_SIZE, y: Math.floor(v / BOARD_SIZE) };
  }

  stone(i: number): Stone | null {
    if (!this.isMove(i)) return null;
    return this.flagsCol[i]! & KifuFlag.White ? 'white' : 'black';
  }

  comment(i: number): string {
    const t = this.commentCol[i]!;
    return t < 0 ? '' : this.texts[t]!;
  }

  boardText(i: number): string {
    const t = this.boardTextCol[i]!;
    return t < 0 ? '' : this.texts[t]!;
  }

  children(i: number): number[] {
    const out: number[] = [];
    for (let c = this.firstChildCol[i]!; c >= 0; c = this.nextSiblingCol[c]!) out.push(c);
    return out;
  }

  /** 下一步可走的着法（不含棋盘文字），原谱的排在前面 */
  moveChildren(i: number): number[] {
    return this.children(i).filter((c) => this.isMove(c));
  }

  /** 停在 i 时棋盘上要写的字：棋盘文字节点 */
  labelChildren(i: number): number[] {
    return this.children(i).filter((c) => this.isLabel(c));
  }

  /** i 下面落在 p 点的那手棋，没有就 -1 */
  moveAt(i: number, p: Point): number {
    const v = p.y * BOARD_SIZE + p.x;
    for (let c = this.firstChildCol[i]!; c >= 0; c = this.nextSiblingCol[c]!) {
      if (this.pointCol[c] === v && this.isMove(c)) return c;
    }
    return -1;
  }

  /** 停在 i 时轮到谁下 */
  nextStone(i: number): Stone {
    for (let c = i; c > 0; c = this.parentCol[c]!) {
      const s = this.stone(c);
      if (s) return otherStone(s);
    }
    return 'black';
  }

  /** 根到 i 的节点（含两头） */
  path(i: number): number[] {
    const out: number[] = [];
    for (let c = i; c >= 0; c = this.parentCol[c]!) out.push(c);
    return out.reverse();
  }

  /** 根到 i 的每一手（含虚手） */
  moves(i: number): KifuMove[] {
    const out: KifuMove[] = [];
    for (const c of this.path(i)) {
      const s = this.stone(c);
      const p = this.point(c);
      if (s && p) out.push({ ...p, stone: s, virtual: this.isVirtual(c) });
    }
    return out;
  }

  /** 着法串（如 h8i9j10），备注等按它对应到局面 */
  moveKey(i: number): string {
    return movesToString(this.moves(i));
  }

  /** i 这一手在着法串里的写法；棋盘文字没有 */
  moveKeyOf(i: number): string {
    const p = this.isMove(i) ? this.point(i) : null;
    return p ? movesToString([p]) : '';
  }

  /** 从 i 顺着第一个着法往下走到底 */
  lineEnd(i: number): number {
    let c = i;
    for (;;) {
      const next = this.moveChildren(c)[0];
      if (next === undefined) return c;
      c = next;
    }
  }

  /** 按着法顺序从根往下找节点，有一手找不到就 -1 */
  find(points: readonly Point[]): number {
    let c = KIFU_ROOT;
    for (const p of points) {
      c = this.moveAt(c, p);
      if (c < 0) return -1;
    }
    return c;
  }

  /** 导出成可传给 Worker / 存起来的数据（复制一份，不共享内存） */
  toData(): KifuData {
    const n = this.n;
    return {
      size: n,
      parent: this.parentCol.slice(0, n),
      firstChild: this.firstChildCol.slice(0, n),
      nextSibling: this.nextSiblingCol.slice(0, n),
      lastChild: this.lastChildCol.slice(0, n),
      point: this.pointCol.slice(0, n),
      flags: this.flagsCol.slice(0, n),
      comment: this.commentCol.slice(0, n),
      boardText: this.boardTextCol.slice(0, n),
      texts: [...this.texts],
    };
  }

  static fromData(d: KifuData): KifuTree {
    const t = new KifuTree();
    t.n = d.size;
    t.parentCol = d.parent;
    t.firstChildCol = d.firstChild;
    t.nextSiblingCol = d.nextSibling;
    t.lastChildCol = d.lastChild;
    t.pointCol = d.point;
    t.flagsCol = d.flags;
    t.commentCol = d.comment;
    t.boardTextCol = d.boardText;
    t.texts = d.texts;
    t.textIndex = new Map(d.texts.map((s, i) => [s, i]));
    return t;
  }
}

/** 着法串 → 一条线的树（局面代码、复制来的坐标串） */
export function kifuFromMoves(points: readonly Point[]): KifuTree {
  const t = new KifuTree();
  let c = KIFU_ROOT;
  for (const p of points) {
    const hit = t.moveAt(c, p);
    c = hit >= 0 ? hit : t.addMove(c, p);
  }
  return t;
}

/** RenLib 的注释里用退格符（\b）把「标题」和「正文」隔开 */
export function splitComment(text: string): { title: string; body: string } {
  const i = text.indexOf('\b');
  if (i < 0) return { title: '', body: text.trim() };
  return { title: text.slice(0, i).trim(), body: text.slice(i + 1).trim() };
}

/**
 * 棋盘文字的含义（谱的作者约定，各谱不同）：常见的 a / A / 强 / 正确 当好棋，c / 败 / 错误 当坏棋。
 * 只决定显示颜色，原文照样显示。
 */
export function labelTone(text: string): 'good' | 'bad' | 'plain' {
  const t = text.trim();
  if (/^(a|A|B|强|正确|胜|必胜|好|!|！)$/.test(t)) return 'good';
  if (/^(c|C|败|错误|负|必败|坏|\?|？)$/.test(t)) return 'bad';
  return 'plain';
}
