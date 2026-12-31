import { describe, expect, it } from 'vitest';
import type { Point, ShelfOpening, StepBookRow } from '@renju/core';
import { changeStarter, starterLinks, starterRows, starterState } from '../src/pages/admin/starterLinks.ts';

/** 后台新手必学：谱库的打点对到目录上，和完整棋谱一起改 */
const pt = (s: string): Point => ({ x: s.charCodeAt(0) - 65, y: 15 - Number(s.slice(1)) });
const turn = (p: Point): Point => ({ x: 14 - p.y, y: p.x });
const shelf = { key: 'd4', title: '花月', stones: ['H8', 'H9', 'I9'].map(pt), fours: [{ key: 'd4/甲', at: pt('G7'), points: [{ key: 'd4/甲/1', at: pt('F8') }, { key: 'd4/甲/2', at: pt('F3') }] }] } as unknown as ShelfOpening;
const entry = (id: string, at5: string, rank: number, state: string) => ({ id, w4: '甲', rank, at4: pt('G7'), at5: pt(at5), state });
const book = { title: '花月', stones: shelf.stones, entries: [entry('一', 'F8', 1, 'author'), entry('二', 'F3', 2, 'ok'), entry('三', 'A1', 1, 'none')] } as unknown as StepBookRow;

describe('新手必学对到目录', () => {
  it('朝向不同也对得上，目录里没有的不算', () => {
    const turned = { ...book, stones: book.stones.map(turn), entries: book.entries.map((e) => ({ ...e, at4: turn(e.at4), at5: turn(e.at5) })) };
    for (const b of [book, turned]) expect([...starterLinks(shelf, b)].map(([k, e]) => [k, e.id])).toEqual([['d4/甲/1', '一'], ['d4/甲/2', '二']]);
  });
  it('两个白 4 走到同一个局面，各对各的', () => {
    // 黑 G8 H8 I8 左右对称，白 4 下 G9 和 I9 得到的局面一样
    const stones = ['H8', 'H9', 'I8'].map(pt);
    const at5 = 'G8';
    const o = { stones, fours: [{ key: 'a', at: pt('I9'), points: [{ key: 'a/1', at: pt(at5) }] }, { key: 'b', at: pt('G9'), points: [{ key: 'b/1', at: pt(at5) }] }] } as unknown as ShelfOpening;
    const b = { stones, entries: [{ ...entry('左', at5, 1, 'ok'), at4: pt('G9') }, { ...entry('右', at5, 1, 'ok'), at4: pt('I9') }] } as unknown as StepBookRow;
    expect([...starterLinks(o, b)].map(([k, e]) => [k, e.id])).toEqual([['a/1', '右'], ['b/1', '左']]);
  });
  it('每个白 4 用一打；勾过别的就用勾过的', () => {
    const links = starterLinks(shelf, book);
    const ids = (picks: string[]) => starterRows(links, new Set(picks)).map((r) => r.points.map((p) => p.entry.id));
    expect(ids([])).toEqual([['一']]);
    expect(ids(['二'])).toEqual([['二']]);
  });
  it('改状态：完整棋谱的那个打点跟着变，隐藏就从新手必学里去掉', () => {
    const rows = starterRows(starterLinks(shelf, book), new Set());
    const point = rows[0]!.points[0]!;
    expect(starterState({ d4: 'open' }, new Set(), point)).toBe('hide');
    const lock = changeStarter({ d4: 'open' }, ['别的'], rows, 'lock');
    expect(lock).toEqual({ states: { d4: 'open', 'd4/甲/1': 'lock' }, picks: ['别的', '一'] });
    expect(starterState(lock.states, new Set(lock.picks), point)).toBe('lock');
    expect(changeStarter(lock.states, lock.picks, rows, 'open')).toEqual({ states: { d4: 'open' }, picks: ['别的', '一'] });
    expect(changeStarter(lock.states, lock.picks, rows, 'hide')).toEqual({ states: { d4: 'open', 'd4/甲/1': 'hide' }, picks: ['别的'] });
    expect(starterState({}, new Set(['一']), point)).toBe('open');
  });
});
