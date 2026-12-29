import { expect, it } from 'vitest';
import { StepMark } from '@renju/core';
import { StepBook } from '../src/learn/stepBook.ts';

it('一步一问：从谱里看这个局面哪边赢，走错了就换成另一边', () => {
  const book = new StepBook('花月', false, [{ x: 7, y: 7 }, { x: 7, y: 6 }, { x: 8, y: 6 }]);
  const { tree, top } = book;
  const at = (n: number) => tree.moveAt(top, { x: n, y: 0 });
  expect(book.winner(top)).toBeNull();
  book.put(top, [{ at: 0, mark: StepMark.Lose }, { at: 1, mark: StepMark.Strong }]);
  expect(book.winner(top)).toBe('black');
  book.put(at(0), [{ at: 2, mark: StepMark.Lose }, { at: 3, mark: StepMark.Rank + 1 }]);
  expect(book.winner(at(0))).toBe('black');
  book.put(tree.moveAt(at(0), { x: 2, y: 0 }), [{ at: 4, mark: StepMark.Win }]);
  expect(book.winner(tree.moveAt(at(0), { x: 2, y: 0 }))).toBe('white');
  book.put(at(1), [{ at: 5, mark: StepMark.None }, { at: 6, mark: StepMark.Lose }]);
  expect(book.winner(at(1))).toBeNull();
});

it('一步一问：骗招下完说应在哪会上当，标了胜败又有蓝点时说蓝点是什么', () => {
  const book = new StepBook('寒星', false, [{ x: 7, y: 7 }, { x: 7, y: 6 }, { x: 7, y: 5 }]);
  const { tree, top } = book;
  book.put(top, [{ at: 0, mark: StepMark.Trap }, { at: 1, mark: StepMark.None }]);
  expect(book.hint(top)).toContain('蓝点');
  const trap = tree.moveAt(top, { x: 0, y: 0 });
  expect(book.hint(trap)).toBe('这手是骗招');
  book.put(trap, [{ at: 2, mark: StepMark.Lose }, { at: 3, mark: StepMark.None }]);
  expect(book.hint(trap)).toContain('上当');
  book.put(tree.moveAt(top, { x: 1, y: 0 }), [{ at: 4, mark: StepMark.None }]);
  expect(book.hint(tree.moveAt(top, { x: 1, y: 0 }))).toBe('蓝点是能走的点，还没分出胜负');
  book.put(tree.moveAt(tree.moveAt(top, { x: 1, y: 0 }), { x: 4, y: 0 }), [{ at: 5, mark: StepMark.Win }]);
  expect(book.hint(tree.find([...tree.moves(top), { x: 1, y: 0 }, { x: 4, y: 0 }]))).toBe('');
});
