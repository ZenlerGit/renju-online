import { describe, expect, it } from 'vitest';
import { getRule, otherStone, positionToBoard, type Position, type Stone } from '@renju/core';
import { bookKey, bookMoves } from '../src/persona/book.ts';
import { Kill } from '../src/persona/kill.ts';
import { DIM } from '../src/persona/net.ts';
import { personaMove, readPersonaModel, type PersonaModel } from '../src/persona/play.ts';
import { Vcf } from '../src/vcf.ts';

/** 每次跑都一样的随机数 */
const seeded = (s: number) => () => ((s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x80000000);
const nums = (n: number, f: (i: number) => number = () => 0) => Buffer.from(Int16Array.from({ length: n }, (_, i) => f(i) * 500).buffer).toString('base64');
const side = { index: [], flat: nums(1), slope: nums(1), vec: nums(DIM), far: nums(87, (i) => -(i % 29) / 4), mid: nums(8), bias: nums(DIM), tilt: nums(DIM), out: nums(DIM) };
const model = (book = {}): PersonaModel => readPersonaModel({ black: side, white: side, book })!;
const at = (rule: Position['rule'], moves: [number, number][], toMove?: Stone): Position => ({ rule, stones: moves.map(([x, y], i) => ({ x, y, stone: i % 2 ? 'white' : 'black' })), toMove: toMove ?? (moves.length % 2 ? 'white' : 'black') });

describe('分身', () => {
  it.each(['freestyle', 'renju'] as const)('看杀和原来的求解器一致：%s', (rule) => {
    const random = seeded(7);
    let found = 0;
    for (let n = 0; n < 120; n++) {
      const cells = new Set<number>();
      while (cells.size < 26) cells.add((4 + Math.floor(random() * 7)) * 15 + 4 + Math.floor(random() * 7));
      const pos = at(rule, [...cells].map((c) => [c % 15, Math.floor(c / 15)]));
      const full = positionToBoard(pos);
      if (pos.stones.some((p) => getRule('freestyle').isWin(full, p.x, p.y, p.stone))) continue; // 已经分出胜负
      const old = new Vcf(rule, pos.stones);
      const kill = new Kill(pos);
      for (const s of ['black', 'white'] as const) {
        expect(kill.fives(s)).toEqual(old.fivePoints(s).map((p) => p.y * 15 + p.x));
        const a = kill.find(s, 3, 1e6);
        const b = old.solve(s, 3, 1e6);
        expect(a).toBe(b && b.y * 15 + b.x);
        if (a !== null) found++;
      }
    }
    expect(found).toBeGreaterThan(10);
  });

  it('能成五就成五，对方要成五就挡，禁手不下', () => {
    const four: [number, number][] = [[3, 7], [3, 8], [4, 7], [4, 8], [5, 7], [5, 8], [6, 7]];
    const m = model();
    expect(personaMove(at('freestyle', [...four, [0, 0]]), m, { level: 1, tricky: 0 })!.move.y).toBe(7);
    expect(personaMove(at('freestyle', four), m, { level: 1, tricky: 0 })!.move).toMatchObject({ y: 7 });
    const random = seeded(3);
    for (let g = 0; g < 4; g++) {
      const pos = at('renju', [[7, 7]]);
      while (pos.stones.length < 60) {
        const { move } = personaMove(pos, m, { level: 9, tricky: 1 }, random)!;
        const b = positionToBoard(pos);
        expect(b.isEmpty(move.x, move.y) && !getRule('renju').forbidden(b, move.x, move.y, pos.toMove)).toBe(true);
        b.place(move.x, move.y, pos.toMove);
        if (getRule('renju').isWin(b, move.x, move.y, pos.toMove)) break;
        pos.stones.push({ ...move, stone: pos.toMove });
        pos.toMove = otherStone(pos.toMove);
      }
    }
  });

  it('开局照库下，换个方向也认得；爱骗招的多走少见但赢得多的点', () => {
    const first = [7 * 15 + 7, 7 * 15 + 8];
    const { key, turn } = bookKey(first, 2);
    const book = { [key]: [turn(6 * 15 + 8), 90, 50, turn(8 * 15 + 9), 10, 70] };
    const turned = [7 * 15 + 7, 6 * 15 + 7];
    expect(bookMoves(book, turned).length).toBeGreaterThanOrEqual(2);
    const m = model(book);
    const rare = (tricky: number) => {
      const random = seeded(5);
      let n = 0;
      for (let i = 0; i < 300; i++) if (personaMove(at('freestyle', [[7, 7], [8, 7]]), m, { level: 5, tricky }, random)!.move.x === 9) n++;
      return n;
    };
    expect(rare(3)).toBeGreaterThan(rare(0) * 2);
  });

  it('模型文件格式不对不收', () => {
    expect(readPersonaModel(null)).toBeNull();
    expect(readPersonaModel({ black: side, white: { ...side, vec: nums(3) }, book: {} })).toBeNull();
    expect(readPersonaModel({ black: side, white: side, book: { a: [1, 2] } })).toBeNull();
  });
});
