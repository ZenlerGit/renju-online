import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Board, getRule, parseCoord, otherStone } from '@renju/core';
import { SanshouPool, recognize, setKey } from '../src/sanshouPool.ts';
import type { Store } from '../src/db.ts';

// 内容不在仓库里：读仓库外的内容目录（环境变量 RENJU_CONTENT，默认仓库旁边的 renju-content），没有就跳过要用它的测试
const BASE = join(process.env.RENJU_CONTENT ?? resolve(import.meta.dirname, '../../../../renju-content'), 'sanshou/puzzles.json');
const HAS_BASE = existsSync(BASE);
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function fakeStore(): Store {
  const meta = new Map<string, string>();
  return { getMeta: (k: string) => meta.get(k) ?? null, setMeta: (k: string, v: string) => void meta.set(k, v) } as unknown as Store;
}

/** 玩家端看到的：题集列表 + 每个题集的题 */
function pub(p: SanshouPool) {
  const sets = (JSON.parse(p.file('index.json')!) as { sets: { name: string; key: string }[] }).sets;
  return { sets, puzzles: sets.flatMap((s) => (JSON.parse(p.file(`set-${setKey(s.name)}.json`)!) as { puzzles: unknown[] }).puzzles) };
}

function pool() {
  const dir = mkdtempSync(join(tmpdir(), 'sanshou-'));
  dirs.push(dir);
  return new SanshouPool(fakeStore(), dir, BASE);
}

const KAIBAO = [
  ['H8,1', 'H9,2', 'I8,1', 'J8,2'],
  ['★★', 'H8,1', 'I9,2', 'J10,1'],
  [],
];

describe('三手胜题库', () => {
  it('识别开宝题集：先手看子数，星级从 ★ 读，难度和题目要求从文件名猜', () => {
    const r = recognize(KAIBAO, '三手胜9-高级题.json');
    if ('error' in r) throw new Error(r.error);
    expect(r.format).toBe('kaibao');
    expect(r.meta).toMatchObject({ set: '三手胜9-高级题', goal: '三手胜', winIn: 3, difficulty: '高级' });
    expect(r.items[0]!.puzzle).toMatchObject({ side: 'black', black: ['H8', 'I8'], white: ['H9', 'J8'], stars: null });
    expect(r.items[1]!.puzzle).toMatchObject({ side: 'white', stars: 2 });
    expect(r.items[2]!.error).toBe('空题');
    const edited = recognize(KAIBAO, 'x.json', { goal: '五手胜', winIn: null } as never);
    if ('error' in edited) throw new Error(edited.error);
    expect(edited.items[0]!.puzzle).toMatchObject({ goal: '五手胜', winIn: 5 });
  });

  it('识别 lfz084 题集：stones 黑白交替，mode 67 是三手胜、64 是 VCT', () => {
    const r = recognize({ link: 'https://x', defaultSettings: { title: '白先胜测试' }, puzzles: [{ side: 2, mode: 67, stones: 'H8H9I8' }, { side: 2, mode: 64, stones: 'H8H9I8J8K8' }] }, 'a.json');
    if ('error' in r) throw new Error(r.error);
    expect(r.format).toBe('lfz084');
    expect(r.meta.set).toBe('白先胜测试');
    expect(r.items[0]!.puzzle).toMatchObject({ side: 'white', black: ['H8', 'I8'], white: ['H9'], goal: '三手胜', winIn: 3, link: 'https://x' });
    expect(r.items[1]!.puzzle).toMatchObject({ goal: 'VCT', winIn: null });
  });

  it('认不出的文件、坏坐标、已有五连都不收', () => {
    expect(recognize({ foo: 1 }, 'x.json')).toHaveProperty('error');
    const r = recognize([['Z99,1'], ['H8,1', 'H8,2'], ['A1,1', 'B1,1', 'C1,1', 'D1,1', 'E1,1', 'A2,2', 'B2,2', 'C2,2', 'D2,2', 'E3,2']], 'x.json');
    if ('error' in r) throw new Error(r.error);
    expect(r.items.map((i) => i.error)).toEqual(['有认不出的内容', '坐标不对或有重复的点', '盘面上已经有五连']);
  });

  it.skipIf(!HAS_BASE)('基础题库全部读进来，没有坏题', () => {
    const s = pool().stats();
    expect(s.baseDropped).toEqual([]);
    expect(s.total).toBeGreaterThan(2600);
    expect(s.sets[0]).toMatchObject({ name: '三手胜1-入门题', count: 30, on: true, goals: ['三手胜'], difficulties: ['入门'] });
  });

  it.skipIf(!HAS_BASE)('基础题库的答案每手都合法，最后进攻方连五，或者冲四后黑棋只剩禁手点能挡', () => {
    const rule = getRule('renju');
    const bad: string[] = [];
    for (const p of pub(pool()).puzzles as { id: string; side: 'black' | 'white'; black: string[]; white: string[]; answer: string[] }[]) {
      if (!p.answer.length) continue;
      const board = new Board();
      for (const c of p.black) board.place(parseCoord(c)!.x, parseCoord(c)!.y, 'black');
      for (const c of p.white) board.place(parseCoord(c)!.x, parseCoord(c)!.y, 'white');
      let won = false;
      const legal = p.answer.every((c, i) => {
        const { x, y } = parseCoord(c)!;
        const stone = i % 2 === 0 ? p.side : otherStone(p.side);
        if (won || !board.isEmpty(x, y) || rule.forbidden(board, x, y, stone)) return false;
        board.place(x, y, stone);
        won = rule.isWin(board, x, y, stone);
        return !won || stone === p.side;
      });
      const fives: boolean[] = [];
      for (let y = 0; !won && y < 15; y++) {
        for (let x = 0; x < 15; x++) {
          if (!board.isEmpty(x, y)) continue;
          board.place(x, y, 'white');
          const five = rule.isWin(board, x, y, 'white');
          board.remove(x, y);
          if (five) fives.push(rule.forbidden(board, x, y, 'black') !== null);
        }
      }
      const blocked = p.side === 'white' && p.answer.length % 2 === 1 && fives.length > 0 && fives.every(Boolean);
      if (!legal || !(won || blocked)) bad.push(p.id);
    }
    expect(bad).toEqual([]);
  });

  it.skipIf(!HAS_BASE)('上传：新题加入；同一局面带答案就补到原题上，旋转过的不补；删掉上传的题集', async () => {
    const p = pool();
    const first = p.setPuzzles('三手胜1-入门题')[0]!;
    const flip = (c: string) => 'ABCDEFGHIJKLMNO'[14 - 'ABCDEFGHIJKLMNO'.indexOf(c[0]!)]! + c.slice(1);
    const data = {
      set: '我的题',
      puzzles: [
        { black: ['H8', 'I8'], white: ['H9', 'J8'] },
        { black: first.black, white: first.white, answer: ['H10', 'H11', 'H12'], explain: '先活三' },
        { black: first.black.map(flip), white: first.white.map(flip), answer: ['H10'] },
      ],
    };
    const c = p.check(data, 'mine.json');
    if ('error' in c) throw new Error(c.error);
    expect(c.items.map((i) => i.status)).toEqual(['ok', 'update', 'dup']);
    const rot = p.check([{ black: first.black.map(flip), white: first.white.map(flip), answer: ['H10'] }], 'rot.json');
    if ('error' in rot) throw new Error(rot.error);
    expect(rot.items[0]).toMatchObject({ status: 'dup' });
    expect(rot.items[0]!.reason).toContain('旋转');
    expect(await p.add(data, 'mine.json')).toEqual({ added: 1, updated: 1, skipped: 1 });
    const view = pub(p) as { sets: { name: string }[]; puzzles: { id: string; set: string; answer: string[]; explain: string }[] };
    expect(view.sets.map((s) => s.name)).toContain('我的题');
    expect(view.puzzles.find((x) => x.id === first.id)).toMatchObject({ set: '三手胜1-入门题', answer: ['H10', 'H11', 'H12'], explain: '先活三' });
    expect(await p.removeSet('我的题')).toEqual({ removed: 1 });
    expect(p.stats().sets.map((s) => s.name)).not.toContain('我的题');
    expect(p.setPuzzles('三手胜1-入门题')[0]!.explain).toBe('先活三');
  });

  it.skipIf(!HAS_BASE)('后台关掉的题集玩家端看不到，顺序按后台排', () => {
    const p = pool();
    p.apply({ sets: { '三手胜1-入门题': { on: false } }, order: ['三手胜2-初级题', '三手胜3-中级题'] });
    const view = pub(p) as { sets: { name: string }[]; puzzles: { set: string }[] };
    expect(view.sets[0]!.name).toBe('三手胜2-初级题');
    expect(view.sets.map((s) => s.name)).not.toContain('三手胜1-入门题');
    expect(view.puzzles.some((x) => x.set === '三手胜1-入门题')).toBe(false);
  });

  it('每天看答案的次数：默认 10，后台能改，乱填不收', () => {
    const p = pool();
    const limit = () => (JSON.parse(p.file('index.json')!) as { answersPerDay: number }).answersPerDay;
    expect(limit()).toBe(10);
    p.apply({ answersPerDay: 3 });
    expect(limit()).toBe(3);
    p.apply({ order: [] });
    expect(limit()).toBe(3);
    expect(() => p.apply({ answersPerDay: -1 })).toThrow();
  });

  it.skipIf(!HAS_BASE)('题集分类：没填自动分，后台填了按填的，只改开关不丢分类', () => {
    const p = pool();
    const group = (name: string) => (pub(p) as unknown as { sets: { name: string; group: string }[] }).sets.find((s) => s.name === name)!.group;
    expect(group('三手胜1-入门题')).toBe('三手胜');
    expect(group('入门-五手詰')).toBe('五手胜');
    expect(group('坂田吾朗追诘胜-黑先')).toBe('综合');
    expect(group('发阳论')).toBe('超难题');
    p.apply({ sets: { 棋谱控高级题: { on: true, group: '高难题' } } });
    expect(group('棋谱控高级题')).toBe('高难题');
    p.apply({ sets: { 棋谱控高级题: { on: true } } });
    expect(group('棋谱控高级题')).toBe('高难题');
  });

  it('做棋题：收下判断、选点和变化，和同一局面的三手胜题分开算，内容不对的不收', async () => {
    const p = pool();
    const pos = { black: ['H8', 'I8'], white: ['H9', 'J8'] };
    const quiz = { judge: 'build', options: [{ at: 'H7', score: 100 }, { at: 'G7', score: 40 }], lines: [{ title: '对方不理会', moves: ['h7', '-', 'H6'] }], bad: [{ at: 'G7', text: '慢了' }] };
    const file = (q: unknown, answer = ['H7']) => ({ set: '做棋', goal: '做棋', puzzles: [{ ...pos, answer, explain: '成活二', quiz: q }] });
    await p.add({ set: '普通', puzzles: [pos] }, 'a.json');
    expect(await p.add(file(quiz), 'b.json')).toMatchObject({ added: 1, updated: 0 });
    const old = pub(p).puzzles as { set: string; quiz?: unknown }[];
    expect(old.find((x) => x.set === '普通')!.quiz).toBeUndefined();
    expect(old.find((x) => x.set === '做棋')!.quiz).toMatchObject({ judge: 'build', lines: [{ moves: ['H7', '-', 'H6'] }] });
    expect(p.stats().sets.find((x) => x.name === '做棋')!.group).toBe('做棋');
    // 再传一次改过的，换成新的内容
    expect(await p.add(file({ ...quiz, judge: 'guard' }), 'b.json')).toMatchObject({ added: 0, updated: 1 });
    expect((pub(p).puzzles as { set: string; quiz?: unknown }[]).find((x) => x.set === '做棋')!.quiz).toMatchObject({ judge: 'guard' });
    const status = (q: unknown, answer?: string[]) => (p.check(file(q, answer), 'c.json') as { items: { status: string }[] }).items[0]!.status;
    expect(status({ ...quiz, judge: 'x' })).toBe('bad');
    expect(status(quiz, [])).toBe('bad');
    expect(status(quiz, ['H8'])).toBe('bad');
    expect(status({ ...quiz, options: [{ at: 'G7', score: 100 }] })).toBe('bad');
    expect(status({ ...quiz, lines: [{ title: '', moves: ['H7', 'H7'] }] })).toBe('bad');
  });
});
