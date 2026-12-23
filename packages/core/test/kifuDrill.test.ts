import { describe, expect, it } from 'vitest';
import { bookMoves, bookReply, KIFU_ROOT, KifuFlag, KifuTree, parseCoord, rejoinBook, skipVirtual, type Point } from '../src/index.ts';

const P = (c: string): Point => parseCoord(c)!;
function line(t: KifuTree, coords: string[], flags = 0, from = KIFU_ROOT): number {
  let c = from;
  for (const s of coords) {
    const hit = t.moveAt(c, P(s));
    c = hit >= 0 ? hit : t.addMove(c, P(s), flags);
  }
  return c;
}

describe('跟谱练', () => {
  it('机器人按谱应，没练过的变化优先；玩家试下的不算谱', () => {
    const t = new KifuTree();
    const a = line(t, ['h8']);
    const b = line(t, ['h8', 'i9']);
    const c = line(t, ['h8', 'h9']);
    line(t, ['h8', 'a1'], KifuFlag.User);
    expect(bookMoves(t, a)).toEqual([b, c]);
    expect(bookReply(t, a, new Set([b]), () => 0)).toBe(c);
    expect(bookReply(t, a, new Set([b, c]), () => 0)).toBe(b);
    expect(bookReply(t, b, new Set())).toBe(-1);
  });

  it('只有虚手时跳过去；虚手后面没有着法就停在原地', () => {
    const t = new KifuTree();
    const a = line(t, ['h8']);
    const v = t.addMove(a, P('a1'), KifuFlag.Virtual);
    expect(skipVirtual(t, a)).toBe(a);
    t.addMove(v, P('i9'));
    expect(skipVirtual(t, a)).toBe(v);
  });

  it('换了次序走成谱里的局面就接回去，颜色不对的不算', () => {
    const t = new KifuTree();
    const book = line(t, ['h8', 'i9', 'j10', 'g7']);
    const other = line(t, ['h8', 'g7', 'j10', 'i9'], KifuFlag.User);
    expect(rejoinBook(t, other)).toBe(book);
    expect(rejoinBook(t, line(t, ['j10', 'g7', 'i9', 'h8'], KifuFlag.User))).toBe(-1);
    expect(rejoinBook(t, line(t, ['h8', 'g7'], KifuFlag.User))).toBe(-1);
  });
});
