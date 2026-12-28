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
