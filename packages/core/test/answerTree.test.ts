import { describe, expect, it } from 'vitest';
import { checkAnswerTree, endsInFive, judgeVcf, leafPaths, nodesOnPath, stripMarks, treeVerdict, type TreeNode } from '../src/answerTree.ts';
import { parsePositionCode } from '../src/customPuzzle.ts';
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
});

describe('VCT 答案树', () => {
  const tree: TreeNode[] = [{ at: 'k8', kids: [{ at: 'l8', kids: [{ at: 'k9' }] }, { at: 'g8' }] }];
  it('检查：坐标、有子的点、同一条路上重复、进攻方只走一手', () => {
    expect(checkAnswerTree(tree, pos, { marks: false })).toEqual(tree);
    expect(checkAnswerTree([{ at: 'h8' }], pos, { marks: false })).toBe('H8 已经有子了');
    expect(checkAnswerTree([{ at: 'k8', kids: [{ at: 'k8' }] }], pos, { marks: false })).toBe('K8 已经有子了');
    expect(checkAnswerTree([{ at: 'k8' }, { at: 'l8' }], pos, { marks: false })).toBe('每种防法下面只能接一手');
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
  });
});
