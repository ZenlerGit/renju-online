import { describe, expect, it } from 'vitest';
import { onlyBlock, sureMove } from '../src/learn/finish.ts';

/** 谱停笔以后不用引擎接着下 */
const moves = (s: string) => s.split(' ').map((m, i) => ({ x: m.charCodeAt(0) - 65, y: 15 - Number(m.slice(1)), stone: i % 2 ? ('white' as const) : ('black' as const) }));
const at = (s: string) => ({ x: s.charCodeAt(0) - 65, y: 15 - Number(s.slice(1)) });

describe('谱停笔以后', () => {
  it('黑冲四，白只有一处能挡；黑没有四就没有', () => {
    expect(onlyBlock(moves('H8 G8 I8 A1 J8 A3 K8'))).toEqual(at('L8'));
    expect(onlyBlock(moves('H8 A15 I8 A1 J8'))).toBeNull();
  });
  it('黑活三没人挡就冲成四；白要连五黑先挡', () => {
    expect([at('G8'), at('K8'), at('F8'), at('L8')]).toContainEqual(sureMove(moves('H8 A15 I8 A1 J8 A3')));
    expect(sureMove(moves('H8 A15 O1 B15 O3 C15 M1 D15'))).toEqual(at('E15'));
  });
  it('白替黑占住冲四的第一手；看不出来是 null', () => {
    expect(sureMove(moves('H8 A15 I8 A1 J8'))).not.toBeNull();
    expect(sureMove(moves('H8 H9 I9'))).toBeNull();
  });
});
