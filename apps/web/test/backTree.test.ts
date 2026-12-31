import { describe, expect, it } from 'vitest';
import { parentOf } from '../src/backTree.ts';

describe('返回层级', () => {
  it('房间的上一层是首页，不管有没有房间里的参数', () => {
    expect(parentOf('/r/123456')).toBe('/');
    expect(parentOf('/r/123456?g=abc')).toBe('/');
  });
  it('残局一层层往外：做题 → 山路 → 宝塔 → 残局首页 → 首页', () => {
    expect(parentOf('/endgame?s=vcf_practice&lv=3&p=17')).toBe('/endgame?s=vcf_practice&lv=3');
    expect(parentOf('/endgame?s=vcf_practice&lv=3')).toBe('/endgame?s=vcf_practice');
    expect(parentOf('/endgame?s=vcf_practice')).toBe('/endgame');
    expect(parentOf('/endgame?s=sanshou&set=k1&p=3')).toBe('/endgame?s=sanshou&set=k1');
    expect(parentOf('/endgame?s=sanshou&set=k1')).toBe('/endgame?s=sanshou');
    expect(parentOf('/endgame?s=sanshou')).toBe('/endgame');
    expect(parentOf('/endgame')).toBe('/');
  });
  it('VCF 页回残局首页', () => {
    expect(parentOf('/vcf')).toBe('/endgame');
  });
  it('学习和自己出题的层级', () => {
    expect(parentOf('/learn/c/12')).toBe('/learn/basics');
    expect(parentOf('/learn/basics')).toBe('/learn');
    expect(parentOf('/learn/book/d4')).toBe('/learn/book/all');
    expect(parentOf('/learn/book/all')).toBe('/learn/book');
    expect(parentOf('/learn/starter/%E8%8A%B1%E6%9C%88')).toBe('/learn/book');
    expect(parentOf('/learn')).toBe('/');
    expect(parentOf('/p/20261226')).toBe('/plaza');
    expect(parentOf('/p/new')).toBe('/plaza');
    expect(parentOf('/p/20261226/answers')).toBe('/p/20261226');
    expect(parentOf('/plaza')).toBe('/');
  });
  it('首页没有上一层', () => {
    expect(parentOf('/')).toBeNull();
  });
  it('复盘推演不按参数一个个退，直接回练习', () => {
    expect(parentOf('/study?code=hh&rule=freestyle&at=2&size=13')).toBe('/practice');
    expect(parentOf('/study?rule=freestyle')).toBe('/practice');
  });
});
