import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WRONG_PUZZLES_LIMIT, beijingDay, emptyPuzzleProgress } from '@renju/core';

const storeMap = new Map<string, string>();
const mockLocalStorage = {
  getItem: (k: string) => storeMap.get(k) ?? null,
  setItem: (k: string, v: string) => { storeMap.set(k, v); },
  removeItem: (k: string) => { storeMap.delete(k); },
  clear: () => { storeMap.clear(); },
};

describe('puzzleProgress', () => {
  beforeEach(() => {
    storeMap.clear();
    vi.stubGlobal('localStorage', mockLocalStorage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('migrates legacy eg_* keys once and removes them', async () => {
    storeMap.set('eg_solved', JSON.stringify(['p1', 'p2']));
    storeMap.set('eg_best_level', '3');
    storeMap.set('eg_best_score', '180');
    storeMap.set('eg_ans_quota_by_lvl', JSON.stringify({ '1': 2 }));
    storeMap.set('eg_ans_correct_by_lvl', JSON.stringify({ '1': 5 }));
    storeMap.set('eg_ans_seen', JSON.stringify(['p1']));

    const { loadPuzzleProgress } = await import('../src/endgame/progress.ts');
    const p = await loadPuzzleProgress(Date.UTC(2026, 11, 20, 4, 0, 0));

    expect(p.solved).toEqual(['p1', 'p2']);
    expect(p.bestLevel).toBe(3);
    expect(p.bestScore).toBe(180);
    expect(p.answerQuota).toEqual({ '1': 2 });
    expect(p.answerCorrect).toEqual({ '1': 5 });
    expect(p.answerSeen).toEqual(['p1']);
    expect(storeMap.get('eg_solved')).toBeUndefined();
    expect(storeMap.get('eg_best_level')).toBeUndefined();
    expect(storeMap.get('eg_best_score')).toBeUndefined();
    expect(storeMap.get('eg_ans_quota_by_lvl')).toBeUndefined();
    expect(storeMap.get('eg_ans_correct_by_lvl')).toBeUndefined();
    expect(storeMap.get('eg_ans_seen')).toBeUndefined();
  });

  it('resets today counts when Beijing date changes', async () => {
    const { normalizePuzzleDay } = await import('../src/endgame/progress.ts');
    const day1 = Date.UTC(2026, 11, 20, 15, 59, 0); // 北京时间 2026-12-20 23:59
    const day2 = Date.UTC(2026, 11, 20, 16, 0, 0);  // 北京时间 2026-12-21 00:00

    const p = emptyPuzzleProgress(day1);
    p.todayTried = 5;
    p.todayCorrect = 3;
    p.totalTried = 20;
    p.totalCorrect = 15;

    expect(normalizePuzzleDay(p, day1).todayTried).toBe(5);
    const next = normalizePuzzleDay(p, day2);
    expect(next.day).toBe(beijingDay(day2));
    expect(next.todayTried).toBe(0);
    expect(next.todayCorrect).toBe(0);
    expect(next.totalTried).toBe(20);
    expect(next.totalCorrect).toBe(15);
  });

  it('records wrong puzzles up to the limit and marks them solved on a correct solve', async () => {
    const { applyPuzzleSolved, applyPuzzleWrong } = await import('../src/endgame/progress.ts');
    let p = emptyPuzzleProgress(1000);
    for (let i = 0; i < WRONG_PUZZLES_LIMIT + 10; i++) {
      p = applyPuzzleWrong(p, { id: `w-${i}` }, 1000 + i);
    }
    expect(p.wrong).toHaveLength(WRONG_PUZZLES_LIMIT);
    expect(p.wrong[0]?.id).toBe(`w-${WRONG_PUZZLES_LIMIT + 9}`);

    const target = p.wrong[0]!.id;
    const after = applyPuzzleSolved(p, target, 9999);
    expect(after.wrong).toHaveLength(WRONG_PUZZLES_LIMIT);
    expect(after.wrong.find((x) => x.id === target)?.solved).toBe(true);
    // 又做错：回到最前面、变回没解开
    const again = applyPuzzleWrong(after, { id: target }, 10_000);
    expect(again.wrong[0]).toMatchObject({ id: target, at: 10_000 });
    expect(again.wrong[0]?.solved).toBeUndefined();
    expect(after.solved).toContain(target);
    expect(after.todayCorrect).toBe(1);
    expect(after.totalCorrect).toBe(1);
  });

  const fav = (id: string, savedAt: number) => ({ id: `puzzle:${id}`, kind: 'puzzle', puzzleId: id, level: 1, title: `题 ${id}`, savedAt, updatedAt: savedAt });

  it('moves favorite puzzles into the wrong book once and keeps other favorites', async () => {
    const game = { id: 'game:g1', kind: 'game', gameId: 'g1', roomId: '100001', number: 1, title: '对局', savedAt: 1, updatedAt: 1 };
    storeMap.set('renju.favorites', JSON.stringify([fav('a', 5), game, fav('b', 9)]));
    storeMap.set('renju.puzzleProgress', JSON.stringify([{ ...emptyPuzzleProgress(), solved: ['a'], wrong: [{ id: 'b', at: 7 }] }]));
    const { loadPuzzleProgress } = await import('../src/endgame/progress.ts');
    const { getStore } = await import('../src/store/index.ts');
    const p = await loadPuzzleProgress();
    expect(p.wrong).toEqual([
      { id: 'b', at: 7, added: true },
      { id: 'a', at: 5, added: true, title: '题 a', solved: true },
    ]);
    expect((await getStore().favorites.list()).map((x) => x.id)).toEqual(['game:g1']);
    expect((await loadPuzzleProgress()).wrong).toEqual(p.wrong);
  });

  it('leaves favorites that do not fit in the wrong book where they are', async () => {
    const wrong = Array.from({ length: WRONG_PUZZLES_LIMIT - 1 }, (_, i) => ({ id: `w${i}`, at: i }));
    storeMap.set('renju.favorites', JSON.stringify([fav('a', 5), fav('b', 9)]));
    storeMap.set('renju.puzzleProgress', JSON.stringify([{ ...emptyPuzzleProgress(), wrong }]));
    const { loadPuzzleProgress } = await import('../src/endgame/progress.ts');
    const { getStore } = await import('../src/store/index.ts');
    expect((await loadPuzzleProgress()).wrong).toHaveLength(WRONG_PUZZLES_LIMIT);
    expect(await getStore().favorites.list()).toHaveLength(1);
  });
});
