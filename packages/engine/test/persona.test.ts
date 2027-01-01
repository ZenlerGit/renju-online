import { describe, expect, it } from 'vitest';
import { getRule, otherStone, positionToBoard, type Position, type Stone } from '@renju/core';
import { bookKey, bookMoves } from '../src/persona/book.ts';
import { Kill } from '../src/persona/kill.ts';
import { personaLost, personaMove, readPersonaModel, type PersonaModel } from '../src/persona/play.ts';
import { personaThinkMs } from '../src/persona/think.ts';
import { Vcf } from '../src/vcf.ts';

const DIM = 16;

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

  it('冲四活三的杀看得见：两个活二交在一点下成双活三', () => {
    const pos = at('freestyle', [[5, 7], [0, 0], [6, 7], [0, 2], [7, 5], [0, 4], [7, 6], [14, 14]]);
    const kill = new Kill(pos);
    expect(kill.find('black', 7, 1e5)).toBeNull();
    expect(kill.findThreat('black', 3, 5_000, 5_000)).not.toBeNull();
    expect(kill.forcing(7 * 15 + 7, 'black')).toEqual({ four: false, three: true });
    const one = new Kill(at('freestyle', [[5, 7], [0, 0], [6, 7], [0, 2], [14, 10], [14, 14]]));
    expect(one.findThreat('black', 3, 5_000, 5_000)).toBeNull();
  });

  it('爱下的开局多下；冲四习惯越大越爱白冲四', () => {
    const m = model();
    const count = (pos: Position, style: { openings?: string[]; four?: number }, hit: (x: number, y: number) => boolean) => {
      const random = seeded(11);
      let n = 0;
      for (let i = 0; i < 200; i++) {
        const { move } = personaMove(pos, m, { level: 5, tricky: 0, ...style }, random)!;
        if (hit(move.x, move.y)) n++;
      }
      return n;
    };
    // 黑 1 天元、白 2 在正上方：黑 3 斜贴黑 1、紧贴白 2 是花月
    const start = at('freestyle', [[7, 7], [7, 6]]);
    const flower = (x: number, y: number) => y === 6 && Math.abs(x - 7) === 1;
    expect(count(start, { openings: ['花月'] }, flower)).toBeGreaterThan(count(start, {}, flower) * 2);
    // 黑三连一头被挡：在 (6,7) 或 (7,7) 就是冲四
    const three = at('freestyle', [[3, 7], [2, 7], [4, 7], [4, 9], [5, 7], [6, 9]]);
    const four = (x: number, y: number) => y === 7 && (x === 6 || x === 7);
    expect(count(three, { four: 3 }, four)).toBeGreaterThan(count(three, { four: 0 }, four) * 3);
  });

  it('白冲的四：只成一个四、没别的用处才算；带活三、占对方要点的不算', () => {
    const idle = new Kill(at('freestyle', [[3, 7], [2, 7], [4, 7], [13, 0], [5, 7], [0, 14]]));
    expect(idle.idleFour(7 * 15 + 6, 'black')).toBe(true);
    const withThree = new Kill(at('freestyle', [[3, 7], [2, 7], [4, 7], [13, 0], [5, 7], [0, 14], [6, 8], [14, 3], [6, 9], [14, 9]]));
    expect(withThree.idleFour(7 * 15 + 6, 'black')).toBe(false);
  });

  it('输定了看得出：四三挡不住、活四挡不住；自己有五、还挡得住的不算', () => {
    // 黑有一条一头被挡的三和一个活二，交在 (6,7) 上成四三
    const fork: [number, number][] = [[3, 7], [2, 7], [4, 7], [13, 0], [5, 7], [0, 14], [6, 8], [14, 3], [6, 9], [14, 9]];
    expect(personaLost(at('freestyle', fork, 'white'), 5_000)).toBeNull();
    const two: [number, number][] = [...fork, [6, 5], [0, 0], [7, 5], [0, 2], [8, 5], [0, 4]];
    expect(personaLost(at('freestyle', two, 'white'), 5_000)).toBe('soon');
    const four: [number, number][] = [[4, 7], [0, 0], [5, 7], [0, 2], [6, 7], [0, 4], [7, 7]];
    expect(personaLost(at('freestyle', four), 5_000)).toBe('now');
    expect(personaLost(at('freestyle', [[4, 7], [4, 9], [5, 7], [5, 9], [6, 7], [6, 9], [0, 0], [7, 9], [7, 7]]), 5_000)).toBeNull();
  });

  it('悔掉的点不再下；下着吃过亏的开局少下', () => {
    const first = [7 * 15 + 7, 7 * 15 + 8];
    const { key, turn } = bookKey(first, 2);
    const a = 6 * 15 + 8, b = 8 * 15 + 9;
    const m = model({ [key]: [turn(a), 50, 50, turn(b), 50, 50] });
    const pos = at('freestyle', [[7, 7], [8, 7]]);
    const count = (more: object) => {
      const random = seeded(9);
      let n = 0;
      for (let i = 0; i < 200; i++) if (personaMove(pos, m, { level: 5, tricky: 0, ...more }, random)!.move.x === 8) n++;
      return n;
    };
    expect(count({ avoid: [a, 8 * 15 + 8] })).toBe(0);
    expect(count({ lesson: (c: number) => (c % 15 === 8 ? -0.4 : 0) })).toBeLessThan(count({}) * 0.7);
  });

  it('前几手和必挡的手快，越难选越慢，不超过棋钟', () => {
    const mean = (kind: 'think' | 'block', hard: number, ply: number, limit = Infinity) => {
      const random = seeded(4);
      const all = Array.from({ length: 400 }, () => personaThinkMs({ kind, hard }, ply, 5, limit, random));
      expect(Math.max(...all)).toBeLessThanOrEqual(limit);
      return all.reduce((x, y) => x + y, 0) / all.length;
    };
    const hard = mean('think', 0.9, 40);
    expect(hard).toBeGreaterThan(mean('think', 0.2, 40) * 2);
    expect(hard).toBeGreaterThan(mean('think', 0.9, 8) * 1.3);
    expect(mean('think', 0.9, 2)).toBeLessThan(hard / 3);
    expect(mean('block', 0, 40)).toBeLessThan(hard / 3);
    mean('think', 1, 60, 8_000);
  });

  it('模型文件里的强弱表格式不对不收', () => {
    expect(readPersonaModel({ black: side, white: side, book: {}, levels: [{}] })).toBeNull();
    expect(readPersonaModel({ black: side, white: side, book: {} })!.levels).toHaveLength(9);
  });

  it('带局面分那份的模型：格式不对不收；强弱表开了看一步也照样下出合法的点', () => {
    const value = { index: [], flat: nums(1), vec: nums(DIM), bias: nums(DIM), out: nums(DIM, () => 1), ply: nums(16) };
    expect(readPersonaModel({ black: side, white: side, book: {}, value: { black: value, white: { ...value, vec: nums(3) } } })).toBeNull();
    const m = readPersonaModel({ black: side, white: side, book: {}, value: { black: value, white: value } })!;
    expect(m.value).not.toBeNull();
    m.levels = m.levels.map((l) => ({ ...l, look: 6, lookWeight: 1 }));
    const pos = at('renju', [[7, 7], [8, 8], [6, 8], [8, 6], [9, 7]]);
    const got = personaMove(pos, m, { level: 9, tricky: 0 }, seeded(5))!.move;
    expect(pos.stones.some((t) => t.x === got.x && t.y === got.y)).toBe(false);
  });
});
