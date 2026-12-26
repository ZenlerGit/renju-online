import { describe, expect, it } from 'vitest';
import { activeDuoScheme, addDuoRound, applyAction, canUnban, createGame, currentTurn, defaultConfig, duoBans, duoPercent, duoStats, duoSeats, duoText, duoWalls, DUO_TEXT_GROUPS, DUO_TEXTS, fixDuoConfig, gradeGame, isAlternating, NEW_DUO_SCORE, positionBefore, type DuoBanRule, type DuoMove, type DuoOutcome, type GameAction, type GameState, type Point } from '../src/index.ts';

const a = { x: 7, y: 7 };
const b = { x: 8, y: 7 };
const sys = { x: 1, y: 1 };
const play = (rounds: DuoOutcome[], from = NEW_DUO_SCORE) => rounds.reduce((s, r) => addDuoRound(s, r), from);

describe('♥、🛡️ 和默契度', () => {
  it('连中三次换 🛡️，没猜中清零，队友没选点不影响', () => {
    expect(play(['hit', 'hit'])).toMatchObject({ hearts: 2, power: false });
    expect(play(['hit', 'none', 'hit', 'hit'])).toMatchObject({ hearts: 0, power: true, best: 3, total: 3 });
    expect(play(['hit', 'hit', 'miss', 'hit'])).toMatchObject({ hearts: 1, power: false, best: 2, hits: 3, total: 4 });
  });

  it('🛡️ 最多一个：♥ 停在满格，用掉后下一次猜中再换', () => {
    const full = play(['hit', 'hit', 'hit', 'hit', 'hit', 'hit', 'hit']);
    expect(full).toMatchObject({ hearts: 3, power: true });
    expect(play(['none', 'hit'], { ...full, power: false })).toMatchObject({ hearts: 0, power: true });
  });

  it('每手轮换选好点和猜', () => {
    expect([0, 1, 2, 3].map((n) => duoSeats(n))).toEqual([[0, 1], [1, 0], [0, 1], [1, 0]]);
  });

  it('默契度', () => {
    expect(duoPercent(NEW_DUO_SCORE)).toBeNull();
    expect(duoPercent(play(['hit', 'hit', 'miss']))).toBe(67);
  });
});

describe('从操作记录算成绩', () => {
  const mv = (duo: Partial<DuoMove>): GameAction => ({ type: 'move', by: 'x', ...a, at: 0, duo: { team: 0, star: a, guess: a, fakes: [], ...duo } });

  it('用掉 🛡️；两队分开', () => {
    const three = [mv({}), mv({}), mv({})];
    expect(duoStats(three).teams[0]).toMatchObject({ power: true, hearts: 0, hits: 3 });
    expect(duoStats([...three, { type: 'duoUnban', by: 'x', team: 0, ...b, at: 0 }]).teams[0]).toMatchObject({ power: false, hearts: 0, hits: 3, total: 3 });
    expect(duoStats([mv({ team: 1 })]).teams.map((t) => t.hits)).toEqual([0, 1]);
    expect(duoStats([mv({}), mv({})], 2).teams[0].power).toBe(true);
  });

  it('骗到：猜错并且猜的是对手放的干扰点', () => {
    const fakes = [{ ...b, by: 'foe' }];
    expect(duoStats([mv({ guess: b, fakes }), mv({ fakes }), mv({ guess: sys, fakes })]).fooled).toEqual({ foe: 1 });
    expect(duoStats([mv({ guess: b, fakes: [b] })]).fooled).toEqual({});
  });
});

describe('点错变禁点', () => {
  /** 甲执黑先下 */
  const start = (rule: DuoBanRule) => createGame({ ...defaultConfig(), duo: 'stir', teamSizes: [2, 2], duoBan: { scheme: 't', ...rule } }, [['a', 'b'], ['c', 'd']]);
  const by = (g: GameState) => currentTurn(g)!.userId;
  const miss = (g: GameState, p: Point) => applyAction(g, { type: 'duoMiss', by: by(g), at: 0, duo: { team: currentTurn(g)!.team, star: null, guess: p, fakes: [] } });
  const move = (g: GameState, x: number, y: number) => applyAction(g, { type: 'move', by: by(g), x, y, at: 0 });

  it('不落子，换对方走；对方下完还是白棋接着', () => {
    let g = miss(start({ who: 'both', rounds: 0 }), a);
    expect(g.moves).toEqual([]);
    expect(currentTurn(g)).toMatchObject({ team: 1, stone: 'white' });
    expect(() => move(g, 7, 7)).toThrow('duo-ban');
    g = move(g, 0, 0);
    expect(currentTurn(g)).toMatchObject({ team: 0, stone: 'black' });
    expect(() => move(g, 7, 7)).toThrow('duo-ban');
  });

  it('只禁自己、只禁对方', () => {
    const own = miss(start({ who: 'own', rounds: 0 }), a);
    expect(duoBans(own)).toEqual([{ ...a, stone: 'black' }]);
    expect(move(own, 7, 7).moves).toHaveLength(1);
    // 对方在这里落了子，就不再是禁点
    expect(duoBans(move(own, 7, 7))).toEqual([]);
    expect(() => move(move(own, 0, 0), 7, 7)).toThrow('duo-ban');
    const foe = miss(start({ who: 'foe', rounds: 0 }), a);
    expect(duoBans(foe)).toEqual([{ ...a, stone: 'white' }]);
    expect(() => move(foe, 7, 7)).toThrow('duo-ban');
    expect(move(move(foe, 0, 0), 7, 7).moves).toHaveLength(2);
    // 双方先后在同一处点错
    expect(duoBans(miss(own, a))).toEqual([{ ...a, stone: 'both' }]);
  });

  it('几个回合：双方各走这么多手以后解除', () => {
    let g = miss(start({ who: 'both', rounds: 2 }), a);
    for (const [i, left] of [2, 2, 1, 1].entries()) {
      expect(duoBans(g)).toEqual([{ ...a, stone: 'both', left }]);
      g = move(g, i * 2, 0);
    }
    expect(duoBans(g)).toEqual([]);
    expect(move(g, 7, 7).moves).toHaveLength(5);
  });

  it('🛡️ 消除禁点不占一手，对方走过一手、又轮到自己时才能下', () => {
    const g = miss(start({ who: 'both', rounds: 0 }), a);
    let after = applyAction(g, { type: 'duoUnban', by: 'c', team: 1, ...a, at: 0, next: true });
    expect(currentTurn(after)).toEqual(currentTurn(g));
    expect(duoBans(after)).toEqual([{ ...a, stone: 'both', left: 1, opening: true }]);
    expect(duoWalls(g)).toEqual([a]);
    expect(duoWalls(after)).toEqual([]);
    expect(() => move(after, 7, 7)).toThrow('duo-ban');
    after = move(after, 0, 0);
    expect(() => move(after, 7, 7)).toThrow('duo-ban');
    after = move(after, 2, 0);
    expect(duoBans(after)).toEqual([]);
    expect(move(after, 7, 7).moves).toHaveLength(3);
  });

  it('早先的棋谱里 🛡️ 马上生效，照样能重放', () => {
    const g = applyAction(miss(start({ who: 'both', rounds: 0 }), a), { type: 'duoUnban', by: 'c', team: 1, ...a, at: 0 });
    expect(move(g, 7, 7).moves).toHaveLength(1);
  });

  it('下回合本来就解除的、已经消除过的，不能再用 🛡️ 消', () => {
    expect(canUnban({ ...a, stone: 'both' })).toBe(true);
    expect(canUnban({ ...a, stone: 'both', left: 2 })).toBe(true);
    expect(canUnban({ ...a, stone: 'both', left: 1 })).toBe(false);
    expect(canUnban({ ...a, stone: 'both', left: 1, opening: true })).toBe(false);
  });

  it('只有双方整局都不能下的点算墙', () => {
    expect(duoWalls(miss(start({ who: 'both', rounds: 3 }), a))).toEqual([]);
    const own = miss(start({ who: 'own', rounds: 0 }), a);
    expect(duoWalls(own)).toEqual([]);
    expect(duoWalls(miss(own, a))).toEqual([a]);
  });

  it('剩下的空点全是禁点算和棋', () => {
    let g = start({ who: 'both', rounds: 0 });
    for (let i = 0; i < 225; i++) g = miss(g, { x: i % 15, y: Math.floor(i / 15) });
    expect(g.result).toEqual({ kind: 'draw', reason: 'board-full' });
  });

  it('方案：坏的丢掉，选中的没了用第一套，都没了用出厂的', () => {
    const c = fixDuoConfig({ schemes: [{ id: 'x', name: ' 甲 ', who: 'own', rounds: 9 }, { id: 'x', who: 'foe' }, { id: 'y', who: 'nobody' }], scheme: 'gone' });
    expect(c.schemes).toEqual([{ id: 'x', name: '甲', who: 'own', rounds: 4 }]);
    expect(activeDuoScheme(c).id).toBe('x');
    expect(activeDuoScheme(fixDuoConfig({}))).toMatchObject({ who: 'both', rounds: 0 });
  });

  it('同色连下的棋谱：整盘分析按每手的颜色算', () => {
    const moves = [{ x: 7, y: 7, stone: 'black' }, { x: 8, y: 7, stone: 'white' }, { x: 0, y: 0, stone: 'white' }, { x: 6, y: 6, stone: 'black' }] as const;
    expect(isAlternating(moves)).toBe(false);
    expect([0, 1, 2, 3, 4].map((k) => positionBefore('freestyle', moves, k).toMove)).toEqual(['black', 'white', 'white', 'black', 'white']);
    const e = (w: number) => ({ x: 1, y: 1, w });
    const r = gradeGame(moves, [e(0.5), e(0.5), e(0.8), e(0.6), e(0.1)], 0, { mistake: 0.15, dubious: 0.08, goodGap: 0.2, keyMoves: 5 });
    expect(r.curve.map((v) => Math.round(v * 10))).toEqual([5, 5, 2, 6, 9]);
    // 白 2 之后还是白走，局面更好，不算失误；白 3 从 80% 掉到 40%
    expect(r.keys).toMatchObject([{ i: 2, kind: 'mistake', side: 1, before: 0.8, after: 0.4 }]);
  });
});

describe('双人成棋的提示文案', () => {
  it('只存改过的；不能留空的清空就用出厂的，能留空的清空就不显示', () => {
    const { texts } = fixDuoConfig({ texts: { star: ' 帮{棋}找个好地方 ', fake: DUO_TEXTS.fake.text, guess: '  ', starSub: '', nope: 'x', hit: 3 } });
    expect(texts).toEqual({ star: '帮{棋}找个好地方', starSub: '' });
    expect(duoText(texts, 'star', 'black')).toBe('帮黑棋找个好地方');
    expect(duoText(texts, 'starSub', 'black')).toBe('');
    expect(duoText(texts, 'guess', 'white')).toBe('队友给白棋选了哪个？');
  });

  it('换占位；不认识的原样留着', () => {
    expect(duoText({}, 'watchPick', 'white')).toBe('白棋在选好点，黑棋在制造障碍');
    expect(duoText({}, 'banOneN', 'black', { 回合: 3 })).toBe('黑棋 3 回合不能下这里');
    expect(duoText({ hit: '{什么}' }, 'hit')).toBe('{什么}');
  });

  it('每条文案在后台都能改到，且只出现一次', () => {
    expect(DUO_TEXT_GROUPS.flatMap((g) => g.keys).sort()).toEqual(Object.keys(DUO_TEXTS).sort());
  });
});
