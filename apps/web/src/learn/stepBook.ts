import { cellsToHex, cellToPoint, decodeAnswer, KIFU_ROOT, KifuFlag, KifuTree, pointToCell, rankText, StepMark, VERDICT_MARK, type Point, type Stone, type StepMove } from '@renju/core';
import { authHeaders } from '../identity.ts';

/** 一次最多等多久 */
const TIMEOUT_MS = 8000;

const TEXT: Record<number, string> = { [StepMark.Win]: '胜', [StepMark.Lose]: '败', [StepMark.Strong]: '强', [StepMark.Trap]: '骗', [StepMark.Locked]: '🔒' };

/** 一步一问的谱：走到哪问到哪，问来的点和标记接在树上，只在内存里，关掉页面就没有了 */
export class StepBook {
  readonly tree = new KifuTree();
  /** 前三手下完 */
  readonly top: number;
  /** 问过的局面 → 注释 */
  private readonly asked = new Map<number, string>();
  private readonly asking = new Map<number, Promise<void>>();
  private readonly marks = new Map<number, number>();
  /** 本机算过的局面 */
  private readonly computed = new Set<number>();
  private readonly url: string;

  /** starter：按新手必学挑的打点问，不然按棋谱学习的目录 */
  constructor(title: string, starter: boolean, stones: readonly Point[]) {
    this.url = `/learndata/step/${encodeURIComponent(title)}?${starter ? 'starter=1&' : ''}p=`;
    let at = KIFU_ROOT;
    for (const p of stones) at = this.tree.addMove(at, p);
    this.top = at;
  }

  pending(node: number): boolean {
    return !this.asked.has(node);
  }

  load(node: number): Promise<void> {
    let p = this.asking.get(node);
    if (!p) {
      p = this.ask(node).finally(() => this.asking.delete(node));
      this.asking.set(node, p);
    }
    return p;
  }

  private async ask(node: number): Promise<void> {
    let r: Response;
    let got: { moves: StepMove[]; note: string } = { moves: [], note: '' };
    try {
      r = await fetch(this.url + cellsToHex(this.tree.moves(node).map(pointToCell)), { headers: authHeaders(), cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (r.ok) got = decodeAnswer(new Uint8Array(await r.arrayBuffer()));
    } catch {
      throw new Error('网络不通，再试一次');
    }
    if (r.status === 403) throw new Error('这里还没解锁');
    if (r.status === 429) throw new Error('走得太快了，歇一会儿再试');
    if (!r.ok && r.status !== 404) throw new Error('网络不通，再试一次');
    this.put(node, got.moves);
    this.asked.set(node, got.note);
  }

  /** 谱里没有点，或者有点但一个都没标，要本机算 */
  blank(node: number): boolean {
    return !this.computed.has(node) && !this.tree.moveChildren(node).some((c) => this.marks.get(c));
  }

  /** 把点和标记接到 node 后面；user：不是谱里的，是本机算的 */
  put(node: number, moves: readonly StepMove[], user = false): void {
    if (user) this.computed.add(node);
    for (const m of moves) {
      const p = cellToPoint(m.at);
      const had = this.tree.moveAt(node, p);
      const c = had >= 0 ? had : this.tree.addMove(node, p, user ? KifuFlag.User : m.mark === StepMark.Locked ? KifuFlag.Locked : 0);
      this.marks.set(c, m.mark);
      if (m.mark === StepMark.Soon) this.tree.setBoardText(c, VERDICT_MARK.win);
      // 跟谱练按棋盘文字认出坏棋
      else if (m.mark === StepMark.Lose) this.tree.setBoardText(c, TEXT[StepMark.Lose]!);
    }
  }

  note(node: number): string {
    return this.asked.get(node) ?? '';
  }

  /** 下了 node 这一手，是不是这一方赢 */
  wins(node: number): boolean {
    const m = this.marks.get(node) ?? 0;
    return m === StepMark.Win || m >= StepMark.Rank;
  }

  /** 谱里说 node 这个局面哪边赢；没说的是 null */
  winner(node: number): Stone | null {
    const next = this.tree.nextStone(node);
    const other = next === 'black' ? 'white' : 'black';
    const kids = this.tree.moveChildren(node);
    if (kids.some((c) => this.wins(c))) return next;
    return this.wins(node) || (kids.length > 0 && kids.every((c) => this.marks.get(c) === StepMark.Lose || this.marks.get(c) === StepMark.Strong)) ? other : null;
  }

  /** 棋盘下面的一句话：刚下的是骗招就说怎么看出上当；有蓝点就说蓝点是什么 */
  hint(node: number): string {
    const kids = this.tree.moveChildren(node).flatMap((c) => this.marks.get(c) ?? []);
    if (this.marks.get(node) === StepMark.Trap) return kids.includes(StepMark.Lose) ? '这手是骗招，应在标「败」的点就上当了' : '这手是骗招';
    if (!kids.includes(StepMark.None)) return '';
    return node === this.top ? '蓝点是能选的白 4' : '蓝点是能走的点，还没分出胜负';
  }

  /** node 后面标出来的点：谱里的和算出来的一样标；玩家自己随手下的不标 */
  labels(node: number): (Point & { text?: string; tone: 'plain' | 'good' | 'bad' })[] {
    return this.tree.moveChildren(node).flatMap((c) => {
      const m = this.marks.get(c);
      const p = this.tree.point(c);
      if (m === undefined || !p) return [];
      if (m >= StepMark.Rank) return [{ ...p, text: rankText({ rank: m - StepMark.Rank, prime: false }), tone: 'good' as const }];
      return [{ ...p, text: TEXT[m], tone: m === StepMark.Win ? ('good' as const) : m === StepMark.Lose ? ('bad' as const) : ('plain' as const) }];
    });
  }
}
