import { describe, expect, it } from 'vitest';
import { checkAnswerTree, cutLine, endsInFive, judgeVcf, leafPaths, nodesOnPath, ownFrom, playNode, stripMarks, treeVerdict, type TreeNode } from '../src/answerTree.ts';
import { parsePositionCode } from '../src/customPuzzle.ts';
import { vcfJudgeOf } from '../src/funPuzzle.ts';
import { movesFromString } from '../src/record.ts';

const pos = parsePositionCode('b:h8i8j8;w:a1')!;

describe('VCF 自动判', () => {
  it('活四、成五算对；不是冲四、冲完没赢、落在有子的点算错', () => {
    expect(judgeVcf(pos, 'renju', 'black', movesFromString('k8')).ok).toBe(true);
    expect(judgeVcf(pos, 'renju', 'black', movesFromString('a15'))).toEqual({ ok: false, reason: '第 1 手 A15：不是冲四' });
    expect(judgeVcf(pos, 'renju', 'black', movesFromString('h8')).reason).toContain('已经有子');
    expect(judgeVcf(pos, 'renju', 'black', []).ok).toBe(false);
  });
  it('冲四对方自动挡：挡点上再下算错，连着冲四成五算对', () => {
    // 黑 H8 I8 J8 + 白挡 G8：K8 冲四，白只能挡 L8
    const p = parsePositionCode('b:h8i8j8h9h10;w:g8a1')!;
    expect(judgeVcf(p, 'freestyle', 'black', movesFromString('k8l8')).reason).toContain('已经有子');
    expect(judgeVcf(p, 'freestyle', 'black', movesFromString('k8')).reason).toBe('冲完还没赢');
  });
  it('赢了以后只能补成五的那一手，再下别的算错', () => {
    expect(judgeVcf(pos, 'renju', 'black', movesFromString('k8l8')).ok).toBe(true);
    expect(judgeVcf(pos, 'renju', 'black', movesFromString('k8a15')).reason).toContain('多余');
    expect(judgeVcf(pos, 'renju', 'black', movesFromString('k8l8a15')).ok).toBe(false);
  });
  it('找杀法：四三、抓禁能找到，走一遍能赢；没有就是 null', () => {
    const find = (code: string, side: 'black' | 'white') => {
      const p = parsePositionCode(code)!;
      const line = vcfJudgeOf(p, 'renju').prove(side);
      if (line) expect(judgeVcf(p, 'renju', side, line).ok).toBe(true);
      return line;
    };
    expect(find('b:h8i8j8h9h10;w:g8a1', 'black')).toBeTruthy();
    expect(find('b:h8i8;w:a1', 'black')).toBeNull();
    expect(find('b:h8i8j8;w:a1', 'white')).toBeNull();
    // 白 E8 冲四，黑只能挡 F8，正好是长连禁手
    expect(judgeVcf(parsePositionCode('b:a8f9f10f11f7f6;w:b8c8d8')!, 'renju', 'white', movesFromString('e8')).reason).toBe('抓禁胜');
    expect(find('b:a8f9f10f11f7f6;w:b8c8d8', 'white')).toHaveLength(1);
  });
});

describe('VCT 答案树', () => {
  const tree: TreeNode[] = [{ at: 'k8', kids: [{ at: 'l8', kids: [{ at: 'k9' }] }, { at: 'g8' }] }];
  it('检查：坐标、有子的点、同一条路上重复、可以有几种攻法', () => {
    expect(checkAnswerTree(tree, pos, { marks: false })).toEqual(tree);
    expect(checkAnswerTree([{ at: 'h8' }], pos, { marks: false })).toBe('H8 已经有子了');
    expect(checkAnswerTree([{ at: 'k8', kids: [{ at: 'k8' }] }], pos, { marks: false })).toBe('K8 已经有子了');
    expect(checkAnswerTree([{ at: 'k8' }, { at: 'l8' }], pos, { marks: false })).toEqual([{ at: 'k8' }, { at: 'l8' }]);
    expect(checkAnswerTree([{ at: 'k8', kids: [{ at: 'l8' }, { at: 'l8' }] }], pos, { marks: false })).toBe('L8 重复了');
    expect(checkAnswerTree([{ at: 'K8', mark: 'bad' }], pos, { marks: false })).toEqual([{ at: 'k8' }]);
    expect(checkAnswerTree([{ at: 'z9' }], pos, { marks: false })).toBe('落子坐标不对');
    expect(checkAnswerTree('x', pos, { marks: false })).toBe('答案格式不对');
  });
  it('路线、叶子、去掉标记', () => {
    expect(leafPaths(tree)).toEqual([[0, 0, 0], [0, 1]]);
    expect(nodesOnPath(tree, [0, 1]).map((n) => n.at)).toEqual(['k8', 'g8']);
    expect(stripMarks([{ at: 'k8', mark: 'ok', kids: [{ at: 'l8', mark: 'add' }] }])).toEqual([{ at: 'k8', kids: [{ at: 'l8' }] }]);
  });
  it('连五了这一支就到头', () => {
    const p = parsePositionCode('b:h8i8j8;w:a1a2')!;
    expect(endsInFive(p, 'black', [{ at: 'k8' }, { at: 'l8' }, { at: 'g8' }])).toBe(true);
    expect(endsInFive(p, 'black', [{ at: 'k8' }, { at: 'l8' }])).toBe(false);
    expect(endsInFive(p, 'black', [])).toBe(false);
  });
  it('批改结果', () => {
    expect(treeVerdict(tree)).toBe('ok');
    expect(treeVerdict([{ at: 'k8', kids: [{ at: 'l8', mark: 'add' }] }])).toBe('partial');
    expect(treeVerdict([{ at: 'k8', kids: [{ at: 'l8', mark: 'bad' }, { at: 'g8', mark: 'add' }] }])).toBe('mixed');
    expect(treeVerdict([{ at: 'k8', mark: 'bad' }])).toBe('wrong');
    expect(treeVerdict([{ at: 'k8', mark: 'bad' }, { at: 'g8' }])).toBe('mixed');
  });
});

describe('一条变化一条变化地改答案树', () => {
  const chain = (...at: string[]): TreeNode[] => at.reduceRight<TreeNode[]>((kids, a) => [{ at: a, ...(kids.length ? { kids } : {}) }], []);
  const lines = (t: TreeNode[]) => leafPaths(t).map((p) => nodesOnPath(t, p).map((n) => n.at).join(' '));
  // 变化 1：a b c d e；变化 2 从第 4 手分出来：a b c f g
  const four = playNode(chain('a1', 'b1', 'c1', 'd1', 'e1'), [0, 0, 0], 3, { at: 'f1' });
  const two = playNode(four.tree, four.line, 4, { at: 'g1' });

  it('到头了接上，新防点另起一条，原来的变化不动', () => {
    expect(lines(two.tree)).toEqual(['a1 b1 c1 d1 e1', 'a1 b1 c1 f1 g1']);
    expect(two.line).toEqual([0, 0, 0, 1, 0]);
    expect(ownFrom(two.tree, two.line)).toBe(3);
  });
  it('下已经有的手只是走进去', () => {
    const r = playNode(two.tree, two.line, 3, { at: 'd1' });
    expect(r.tree).toEqual(two.tree);
    expect(r.line).toEqual([0, 0, 0, 0, 0]);
  });
  it('改自己独有的手：换掉它和后面的手', () => {
    const r = playNode(two.tree, two.line, 3, { at: 'h1' });
    expect(lines(r.tree)).toEqual(['a1 b1 c1 d1 e1', 'a1 b1 c1 h1']);
    expect(r.line).toEqual([0, 0, 0, 1]);
  });
  it('改共用的防点：只有这条变化换过去', () => {
    const r = playNode(two.tree, two.line, 1, { at: 'h1' });
    expect(lines(r.tree)).toEqual(['a1 b1 c1 d1 e1', 'a1 h1']);
    expect(nodesOnPath(r.tree, r.line).map((n) => n.at)).toEqual(['a1', 'h1']);
  });
  it('改共用的进攻手：也只有这条变化换过去', () => {
    expect(lines(playNode(two.tree, two.line, 2, { at: 'h1' }).tree)).toEqual(['a1 b1 c1 d1 e1', 'a1 b1 h1']);
  });
  it('删一条变化，共用的手留着；只剩一条时删光', () => {
    const one = cutLine(two.tree, two.line);
    expect(lines(one)).toEqual(['a1 b1 c1 d1 e1']);
    expect(cutLine(one, [0, 0, 0, 0, 0])).toEqual([]);
    expect(lines(cutLine(one, [0, 0, 0, 0, 0], 3))).toEqual(['a1 b1 c1']);
  });
});
