import { cellsToHex, cellToPoint, decodeAnswer, KIFU_ROOT, KifuFlag, KifuTree, NO_REPLY, pointToCell, StepFlag, VERDICT_MARK, type Point } from '@renju/core';
import { authHeaders } from '../identity.ts';

/** 一次最多等多久 */
const TIMEOUT_MS = 8000;

/**
 * 一步一问的谱：走到哪问到哪，问来的接在树上，只在内存里，关掉页面就没有了。
 * 停在轮到白下的局面问一次，白的防点和黑对每个防点的应手一起回来，玩家点了防点黑棋不用再等。
 */
export class StepBook {
  readonly tree = new KifuTree();
  /** 前三手下完 */
  readonly top: number;
  /** 问过的局面 → 注释 */
  private readonly asked = new Map<number, string>();
  private readonly asking = new Map<number, Promise<void>>();
  /** 白的防点（开头是黑的打点）→ 这一条的标记 */
  private readonly flags = new Map<number, number>();
  /** 谱停笔的局面 → 标记 */
  private readonly tails = new Map<number, number>();
  private readonly left = new Map<number, number>();
  private readonly url: string;

  /** starter：按新手必学挑的打点问，不然按棋谱学习的目录 */
  constructor(title: string, starter: boolean, stones: readonly Point[]) {
    this.url = `/learndata/step/${encodeURIComponent(title)}?${starter ? 'starter=1&' : ''}p=`;
    let at = KIFU_ROOT;
    for (const p of stones) at = this.tree.addMove(at, p);
    this.top = at;
  }

  /** 停在 node 要先问：轮到白下、还没问过，也不是谱停笔以后。黑连成五、锁着的、敬请期待的由页面先判断 */
  pending(node: number): boolean {
    return this.tree.nextStone(node) === 'white' && this.tree.moves(node).length >= 3 && !this.asked.has(node) && this.tailOf(node) === undefined;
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
    const cells = this.tree.moves(node).map(pointToCell);
    let r: Response;
    try {
      r = await fetch(this.url + cellsToHex(cells), { headers: authHeaders(), cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (r.status === 404) return void this.asked.set(node, '');
      if (r.status === 403) throw new Error('这里还没解锁');
      if (r.status === 429) throw new Error('走得太快了，歇一会儿再试');
      if (!r.ok) throw new Error();
      const { moves, note } = decodeAnswer(new Uint8Array(await r.arrayBuffer()));
      for (const m of moves) {
        const w = this.white(node, cellToPoint(m.at), !!(m.flags & StepFlag.Locked));
        this.left.set(w, m.left);
        const had = m.reply === NO_REPLY ? -1 : this.tree.moveAt(w, cellToPoint(m.reply));
        const b = m.reply === NO_REPLY ? w : had >= 0 ? had : this.tree.addMove(w, cellToPoint(m.reply));
        this.flags.set(w, m.flags);
        this.flags.set(b, m.flags);
        if (m.flags & StepFlag.Tail) this.tails.set(b, m.flags);
        if (m.flags & StepFlag.Soon) this.tree.setBoardText(b, VERDICT_MARK.win);
      }
      this.asked.set(node, note);
    } catch (e) {
      throw e instanceof Error && /[一-龥]/.test(e.message) ? e : new Error('网络不通，没问到这一步');
    }
  }

  private white(node: number, p: Point, locked: boolean): number {
    const had = this.tree.moveAt(node, p);
    return had >= 0 ? had : this.tree.addMove(node, p, locked ? KifuFlag.Locked : 0);
  }

  note(node: number): string {
    return this.asked.get(node) ?? '';
  }

  /** 走到 node 这一手的标记；谱外的是 0 */
  flagsOf(node: number): number {
    return this.flags.get(node) ?? 0;
  }

  /** node 在谱停笔的地方或者以后：停笔那一手的标记；不是就没有 */
  tailOf(node: number): number | undefined {
    for (let n = node; n !== this.top && n !== KIFU_ROOT; n = this.tree.parent(n)) if (this.tails.has(n)) return this.tails.get(n);
    return undefined;
  }

  /** 白这一手以后，黑最多还要几手连五；0 是不知道 */
  leftOf(white: number): number {
    return this.left.get(white) ?? 0;
  }
}
