import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bookReply, branchState, bookRoot, cutBook, isSoon, KIFU_ROOT, KifuTree, landOn, movesFromString, packBook, saysOf, unpackBook, verdictOf, voiceKey } from '../src/index.ts';
import { checkPack } from '../src/learn/index.ts';

const sample = JSON.parse(readFileSync(new URL('../../../docs/学习包样例/花月第一课.json', import.meta.url), 'utf8'));
const src = [{ from: 'own', name: '测试', use: 'ok' }];
const lesson = (steps: unknown[]) => ({ format: 'renju-learn', version: 1, items: [{ kind: 'lesson', id: 'l-t', title: '测试', cover: 'h8', steps, source: src }] });
const errorsOf = (steps: unknown[]) => checkPack(lesson(steps)).items.flatMap((i) => i.errors).join('\n');

describe('学习包检查', () => {
  it('样例全过', () => {
    const r = checkPack(sample);
    expect(r.error).toBeNull();
    expect(r.items.flatMap((i) => i.errors)).toEqual([]);
    expect(saysOf(sample).size).toBeGreaterThan(10);
  });
  it('写错的都说得出哪里错', () => {
    expect(checkPack({ format: 'x' }).error).toContain('不是学习包');
    expect(errorsOf([{ beats: [{ say: '话', drop: 'h8' }] }])).toContain('bh8 wh9');
    expect(errorsOf([{ beats: [{ say: '话', pos: 'h8h9' }, { say: '话', drop: 'bh8' }] }])).toContain('第 2 句：H8 上已经有子了');
    expect(errorsOf([{ beats: [{ say: '话', pos: 'h8h9' }], ask: { kind: 'point', good: 'h9' } }])).toContain('答案 H9 上已经有子了');
    expect(errorsOf([{ beats: [{ say: '话', pos: 'h8h9' }], ask: { kind: 'point', good: 'i9', also: 'i9j7' } }])).toContain('I9 在答案里写了两次');
    expect(errorsOf([{ beats: [{ say: '话', pos: 'b:g8i8h7h9;w:a1c1e1g1' }], ask: { kind: 'point', good: 'h8' } }])).toContain('H8 是禁手');
    expect(errorsOf([{ beats: [{ say: '话', pos: 'h8h9' }], ask: { kind: 'choose', options: [{ text: '甲' }, { text: '乙' }] } }])).toContain('哪个选项是对的');
    expect(errorsOf([{ beats: [{ say: '话', pos: 'h8h9' }], ask: { kind: 'point', good: 'i9', rest: [{ say: '话', drop: 'wa1' }] } }])).toContain('rest 的讲法对 A1');
  });
  it('话改了，语音文件名就变', () => {
    expect(voiceKey('黑下 H8。')).toBe(voiceKey(' 黑下  H8。 '));
    expect(voiceKey('黑下 H8。')).not.toBe(voiceKey('黑下 H9。'));
    expect(voiceKey('a')).toMatch(/^[0-9a-f]{16}$/);
  });
});

const add = (t: KifuTree, line: string) => {
  let c = KIFU_ROOT;
  for (const p of movesFromString(line)) c = t.moveAt(c, p) >= 0 ? t.moveAt(c, p) : t.addMove(c, p);
  return c;
};
const lines = (t: KifuTree) => {
  const out: string[] = [];
  for (let i = 0; i < t.size; i++) if (t.isMove(i) && !t.moveChildren(i).length) out.push(t.moveKey(i) + (t.isLocked(i) ? '锁' : ''));
  return out.sort();
};

describe('开局谱分段', () => {
  const tree = new KifuTree();
  for (const l of ['h8h9i9i8j7', 'h8h9i9i8j6', 'h8h9i9h1g1', 'h8h9i9h10g10', 'h8h9i9h10g9']) add(tree, l);
  tree.setBoardText(tree.find(movesFromString('h8h9i9i8')), '花缅');
  tree.addLabel(tree.find(movesFromString('h8h9')), { x: 0, y: 0 }, '强');

  it('写出再读回来一样，切开再接上也一样', () => {
    const cut = tree.find(movesFromString('h8h9i9h10'));
    const t = new KifuTree();
    unpackBook(t, KIFU_ROOT, packBook(tree, KIFU_ROOT, { cuts: new Set([cut]) }).bytes);
    expect(lines(t)).toContain('h8h9i9h10');
    unpackBook(t, t.find(movesFromString('h8h9i9h10')), packBook(tree, cut).bytes);
    expect(lines(t)).toEqual(lines(tree));
    expect(t.boardText(t.find(movesFromString('h8h9i9i8')))).toBe('花缅');
    expect(t.boardText(t.labelChildren(t.find(movesFromString('h8h9')))[0]!)).toBe('强');
  });

  it('批注跟着节点走，切开的段里也有；锁定的点不带批注', () => {
    const c = new KifuTree();
    for (const l of ['h8h9i9i8j7', 'h8h9i9h10g9']) add(c, l);
    const say = (k: string, t: string) => c.setComment(c.find(movesFromString(k)), t);
    say('h8h9i9', '花月');
    say('h8h9i9i8j7', '黑必胜');
    say('h8h9i9h10g9', '花月');
    say('h8h9i9i8', '锁着的批注');
    const cut = c.find(movesFromString('h8h9i9h10'));
    const t = new KifuTree();
    unpackBook(t, KIFU_ROOT, packBook(c, KIFU_ROOT, { cuts: new Set([cut]) }).bytes);
    unpackBook(t, t.find(movesFromString('h8h9i9h10')), packBook(c, cut).bytes);
    const note = (k: string) => t.comment(t.find(movesFromString(k)));
    expect([note('h8h9i9'), note('h8h9i9i8j7'), note('h8h9i9h10g9'), note('h8h9')]).toEqual(['花月', '黑必胜', '花月', '']);
    const l = new KifuTree();
    unpackBook(l, KIFU_ROOT, packBook(c, KIFU_ROOT, { states: { '': 'open', h8h9i9i8: 'lock' } }).bytes);
    expect(l.isLocked(l.find(movesFromString('h8h9i9i8')))).toBe(true);
    expect(l.comment(l.find(movesFromString('h8h9i9')))).toBe('花月');
    expect(l.comment(l.find(movesFromString('h8h9i9i8')))).toBe('');
  });

  it('隐藏的不写，锁定的只留一个点，h1 和 h10 不会混', () => {
    const view = (states: Record<string, 'open' | 'lock' | 'hide'>) => {
      const t = new KifuTree();
      unpackBook(t, KIFU_ROOT, packBook(tree, KIFU_ROOT, { states }).bytes);
      return lines(t);
    };
    expect(view({})).toEqual([]);
    expect(view({ '': 'open' })).toEqual(lines(tree));
    expect(view({ '': 'open', h8h9i9h1: 'hide' })).toEqual(['h8h9i9h10g10', 'h8h9i9h10g9', 'h8h9i9i8j6', 'h8h9i9i8j7']);
    expect(view({ '': 'open', h8h9i9h10: 'lock' })).toEqual(['h8h9i9h10锁', 'h8h9i9h1g1', 'h8h9i9i8j6', 'h8h9i9i8j7']);
    expect(view({ h8h9i9i8: 'open' })).toEqual(['h8h9i9i8j6', 'h8h9i9i8j7']);
    expect(view({ h8h9i9i8: 'open', h8h9i9i8j7: 'lock' })).toEqual(['h8h9i9i8j6', 'h8h9i9i8j7锁']);
    expect(branchState({ '': 'open', h8h9: 'lock' }, 'h8h9i9')).toBe('lock');
  });

  it('大谱自动切段，每段接回去不多不少', () => {
    const big = new KifuTree();
    for (let a = 0; a < 6; a++) for (let b = 0; b < 40; b++) for (let c = 0; c < 15; c++) add(big, `h8h9i9${'abcdef'[a]}1${'abcdefghijklmno'[b % 15]}${2 + (b % 5)}${'abcdefghijklmno'[c]}15`);
    const cuts = cutBook(big, 50, 400);
    expect(cuts.size).toBeGreaterThan(1);
    const t = new KifuTree();
    unpackBook(t, KIFU_ROOT, packBook(big, KIFU_ROOT, { cuts }).bytes);
    for (const c of cuts) unpackBook(t, t.find(big.moves(c)), packBook(big, c).bytes);
    expect(t.size).toBe(big.size);
    expect(lines(t)).toEqual(lines(big));
  });

  it('bookRoot 接得上，换次序走到头会接回有后续的地方', () => {
    const { tree: t, at } = bookRoot('h8h9');
    expect(t.moveKey(at)).toBe('h8h9');
    const x = new KifuTree();
    add(x, 'h8h9i9i8j7a1');
    const end = add(x, 'j7h9i9i8h8');
    expect(x.moveKey(landOn(x, end))).toBe('h8h9i9i8j7');
  });
});

describe('开局：只有结论的分支', () => {
  const tree = new KifuTree();
  const add = (key: string, text = '') => {
    let at = KIFU_ROOT;
    for (const p of movesFromString(key)) at = tree.moveAt(at, p) >= 0 ? tree.moveAt(at, p) : tree.addMove(at, p);
    if (text) tree.setBoardText(at, text);
    return at;
  };
  const soon = add('h8h9i9g7f7', '胜');
  add('h8h9i9g7f6', '平');
  add('h8h9i9g8f7', '平');
  add('h8h9i9g8f6', '负');
  add('h8h9i9i8j7', '胜');
  add('h8h9i9i8j7a1');

  it('结论取黑棋最好的一手，走到头才算敬请期待', () => {
    expect(isSoon(tree, soon)).toBe(true);
    expect(isSoon(tree, add('h8h9i9i8j7'))).toBe(false);
    expect(verdictOf(tree, add('h8h9i9g7'))).toBe('win');
    expect(verdictOf(tree, add('h8h9i9g8'))).toBe('balance');
    expect(verdictOf(tree, add('h8h9i9g8f6'))).toBe('lose');
    expect(verdictOf(tree, add('h8h9i9'))).toBeNull();
  });

  it('跟谱练时对方只走有后续变化的分支', () => {
    for (const r of [0, 0.5, 0.99]) expect(bookReply(tree, add('h8h9i9'), new Set(), () => r)).toBe(add('h8h9i9i8'));
  });
});
