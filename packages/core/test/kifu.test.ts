import { describe, expect, it } from 'vitest';
import { importKifu, KIFU_ROOT, KifuTree, labelTone, parseCoord, parseRenLib, parseSgf, splitComment, type Point } from '../src/index.ts';

const P = (c: string): Point => parseCoord(c)!;

/** GBK 编码（测试里只用到这几个字） */
const GBK: Record<string, number[]> = { 标: [0xb1, 0xea], 题: [0xcc, 0xe2], 正: [0xd5, 0xfd], 文: [0xce, 0xc4] };

/** 按 RenLib 3.04 的写法拼一份谱：每个节点 [坐标字节, 标志, ...扩展, ...文字] */
function lib(nodes: { at: string | null; flags: number; comment?: string; label?: string }[]): Uint8Array {
  const out = [0xff, 0x52, 0x65, 0x6e, 0x4c, 0x69, 0x62, 0xff, 3, 4, ...Array(10).fill(0xff)];
  const text = (s: string) => {
    const b = [...s].flatMap((ch) => GBK[ch] ?? [ch.charCodeAt(0)]);
    b.push(0);
    if (b.length % 2) b.push(0);
    return b;
  };
  for (const n of nodes) {
    const p = n.at ? P(n.at) : null;
    out.push(p ? p.y * 16 + p.x + 1 : 0, n.flags | (n.comment ? 0x08 : 0) | (n.label ? 0x01 : 0));
    if (n.label) out.push(0, 1);
    if (n.comment) out.push(...text(n.comment));
    if (n.label) out.push(...text(n.label));
  }
  return Uint8Array.from(out);
}

describe('打谱树', () => {
  it('轮次、路径、着法串、试下', () => {
    const t = new KifuTree();
    const a = t.addMove(KIFU_ROOT, P('h8'));
    const b = t.addMove(a, P('i9'));
    expect(t.stone(a)).toBe('black');
    expect(t.stone(b)).toBe('white');
    expect(t.nextStone(b)).toBe('black');
    expect(t.moveKey(b)).toBe('h8i9');
    expect(t.path(b)).toEqual([KIFU_ROOT, a, b]);
    expect(t.moveAt(a, P('i9'))).toBe(b);
    expect(t.find([P('h8'), P('i9')])).toBe(b);
    expect(t.find([P('h8'), P('j10')])).toBe(-1);
    // 棋盘文字不换手
    const l = t.addLabel(b, P('j10'), 'a');
    expect(t.nextStone(l)).toBe('black');
    expect(t.moveChildren(b)).toEqual([]);
    expect(t.labelChildren(b)).toEqual([l]);
  });

  it('导出再读回来一样', () => {
    const t = new KifuTree();
    let c = KIFU_ROOT;
    for (let i = 0; i < 200; i++) c = t.addMove(c, { x: i % 15, y: Math.floor(i / 15) });
    t.setComment(c, '末端');
    const back = KifuTree.fromData(t.toData());
    expect(back.size).toBe(t.size);
    expect(back.moveKey(c)).toBe(t.moveKey(c));
    expect(back.comment(c)).toBe('末端');
  });
});

describe('RenLib .lib', () => {
  // 根(说明) → h8 → i9 → 分叉 { j10(注释, 末端) , i10 → 虚手 o1 → h10(棋盘文字 a, 末端) }
  const bytes = lib([
    { at: null, flags: 0, comment: 'about' },
    { at: 'h8', flags: 0 },
    { at: 'i9', flags: 0 },
    { at: 'j10', flags: 0x80 | 0x40, comment: '标题\b正文' },
    { at: 'i10', flags: 0 },
    { at: 'o1', flags: 0 },
    { at: 'h10', flags: 0x40, label: 'a' },
  ]);

  it('分支、注释、棋盘文字、虚手', () => {
    const { tree: t, stats } = parseRenLib(bytes);
    expect(stats.moves).toBe(6);
    expect(stats.virtual).toBe(1);
    expect(t.comment(KIFU_ROOT)).toBe('about');
    const i9 = t.find([P('h8'), P('i9')]);
    expect(t.moveChildren(i9).map((c) => t.moveKey(c))).toEqual(['h8i9j10', 'h8i9i10']);
    const j10 = t.moveAt(i9, P('j10'));
    expect(splitComment(t.comment(j10))).toEqual({ title: '标题', body: '正文' });
    const end = t.find([P('h8'), P('i9'), P('i10'), P('o1'), P('h10')]);
    expect(t.boardText(end)).toBe('a');
    expect(t.stone(end)).toBe('black');
    expect(t.isVirtual(t.parent(end))).toBe(true);
    expect(t.moves(end).filter((m) => !m.virtual).length).toBe(4);
  });

  it('不是谱的文件报错', () => {
    expect(() => parseRenLib(new Uint8Array([1, 2, 3, 4]))).toThrow();
  });
});

describe('SGF 和坐标串', () => {
  it('SGF 的变化、注释、标签', () => {
    const { tree: t, title } = parseSgf('(;GN[测试]SZ[15];B[hh]C[天元];W[ig]LB[jf:A]CR[if](;B[jf])(;B[ie]))');
    expect(title).toBe('测试');
    const h8 = t.moveAt(KIFU_ROOT, P('h8'));
    expect(t.comment(h8)).toBe('天元');
    const i9 = t.moveAt(h8, P('i9'));
    expect(t.moveChildren(i9).length).toBe(2);
    expect(t.labelChildren(i9).map((c) => t.boardText(c)).sort()).toEqual(['A', '○']);
  });

  it('按文件自动认格式', () => {
    expect(importKifu(lib([{ at: 'h8', flags: 0x40 }]), 'x.lib').format).toBe('lib');
    expect(importKifu(new TextEncoder().encode('(;B[hh])')).format).toBe('sgf');
    const m = importKifu(new TextEncoder().encode('h8i9j10'));
    expect(m.format).toBe('moves');
    expect(m.tree.moveKey(m.tree.lineEnd(KIFU_ROOT))).toBe('h8i9j10');
    expect(() => importKifu(new TextEncoder().encode('随便写的字'))).toThrow();
  });

  it('棋盘文字的好坏', () => {
    expect(labelTone('a')).toBe('good');
    expect(labelTone('败')).toBe('bad');
    expect(labelTone('e')).toBe('plain');
  });
});
