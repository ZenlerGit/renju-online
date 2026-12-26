import { describe, expect, it } from 'vitest';
import { applyOpening, autoOpeningAction, createOpening, openingDone, openingStep, OpeningError, pickNextPoints, type OpeningState } from '../src/opening.ts';
import { applyConfigPatch, defaultConfig, normalizeConfig, PICK_IDS, RULE_CHOICES, type OpeningId } from '../src/config.ts';
import { applyAction, createGame, currentTurn } from '../src/game.ts';
import { DEFAULT_EDGE_POINTS, DEFAULT_SITE_CONFIG, duoRules, fixEdgePoints, normalizeSiteConfig, openingDisplayName, ruleMethods, ruleOptionName, ruleReady, selectableRules, symmetricPoints } from '../src/site.ts';
import { matchOpeningLabel, STANDARD_OPENING_LABELS, standardOpeningStones } from '../src/openings-label.ts';
import { parseCoord, toCoord } from '../src/board.ts';

const P = (x: number, y: number) => ({ x, y });
const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof OpeningError ? e.code : String(e);
  }
  return null;
};

describe('边角开局', () => {
  const allowed = [parseCoord('H2')!, parseCoord('B8')!];
  it('黑第一手只能下在给定的点上，下完开局就结束', () => {
    const s = createOpening('edge', 1, allowed);
    expect(openingStep(s)).toMatchObject({ kind: 'place', team: 1, count: 1 });
    expect(code(() => applyOpening(s, 1, { type: 'place', points: [P(7, 7)] }))).toBe('opening-bad-area');
    const done = applyOpening(s, 1, { type: 'place', points: [parseCoord('B8')!] });
    expect(openingDone(done)).toBe(true);
    expect(done.moves).toEqual([parseCoord('B8')]);
  });
  it('机器人从给定的点里挑', () => {
    const s = createOpening('edge', 0, allowed);
    const a = autoOpeningAction(s, () => 0.9);
    expect(a?.type === 'place' && allowed.some((p) => p.x === a.points[0]!.x && p.y === a.points[0]!.y)).toBe(true);
  });
  it('对局里第一手由先手方下在边角点，之后照常轮流', () => {
    const cfg = { ...defaultConfig(), opening: 'edge' as OpeningId, edgePoints: allowed };
    let g = createGame(cfg, [['a'], ['b']]);
    expect(currentTurn(g)?.opening).toMatchObject({ kind: 'place' });
    g = applyAction(g, { type: 'opening', by: 'a', action: { type: 'place', points: [parseCoord('H2')!] }, at: 0 }, false);
    expect(g.opening && !openingDone(g.opening) ? 'still' : 'done').toBe('done');
    expect(currentTurn(g)?.userId).toBe('b');
  });
  it('出厂点：无禁 28 个、有禁 24 个，都对称', () => {
    expect(DEFAULT_EDGE_POINTS.freestyle).toHaveLength(28);
    expect(DEFAULT_EDGE_POINTS.renju).toHaveLength(24);
    expect(DEFAULT_EDGE_POINTS.freestyle.map((p) => toCoord(p))).toContain('N10');
    expect(DEFAULT_EDGE_POINTS.renju.map((p) => toCoord(p))).toContain('L12');
    expect(symmetricPoints(parseCoord('H2')!)).toHaveLength(4);
  });
  it('后台存的点清理：棋盘外、重复的丢掉', () => {
    expect(fixEdgePoints({ freestyle: [P(1, 1), P(1, 1), P(20, 1), { x: 'a' }], renju: [] })).toEqual({ freestyle: [P(1, 1)], renju: [] });
  });
});

describe('坂田', () => {
  it('先手摆三手，对方在 7×7、9×9 内下第 4、5 手，先手再选颜色', () => {
    let s: OpeningState = createOpening('sakata', 0);
    s = applyOpening(s, 0, { type: 'place', points: [P(7, 7), P(7, 6), P(8, 5)] });
    expect(openingStep(s)).toMatchObject({ kind: 'place', team: 1, count: 2, area: [7, 9] });
    expect(code(() => applyOpening(s, 1, { type: 'place', points: [P(11, 7), P(4, 4)] }))).toBe('opening-bad-area');
    s = applyOpening(s, 1, { type: 'place', points: [P(9, 9), P(3, 3)] });
    expect(openingStep(s)).toMatchObject({ kind: 'color', team: 0 });
    s = applyOpening(s, 0, { type: 'color', stone: 'white' });
    expect(openingDone(s)).toBe(true);
    expect(s.blackTeam).toBe(1);
    expect(s.moves).toHaveLength(5);
  });
  it('前三手要是 26 种开局的位置', () => {
    const s = createOpening('sakata', 0);
    expect(code(() => applyOpening(s, 0, { type: 'place', points: [P(7, 7), P(7, 6), P(10, 5)] }))).toBe('opening-bad-area');
  });
});

describe('指定开局', () => {
  it('26 种 id 都能摆出来，摆出的就是那种开局（8 种对称都认）', () => {
    expect(PICK_IDS).toEqual(STANDARD_OPENING_LABELS.map((x) => x.id));
    for (const id of PICK_IDS) {
      for (let t = 0; t < 8; t++) {
        const stones = standardOpeningStones(id, t)!;
        expect(stones[0]).toEqual(P(7, 7));
        const moves = stones.map((p, i) => ({ ...p, stone: i % 2 === 0 ? ('black' as const) : ('white' as const) }));
        expect(matchOpeningLabel(moves, STANDARD_OPENING_LABELS)?.id).toBe(id);
      }
    }
  });
  it('房主勾选的开局：只收认识的 id，一个都没有就不改', () => {
    const base = defaultConfig();
    expect(applyConfigPatch(base, { picks: ['direct-4', 'xx', 'indirect-7'] }).picks).toEqual(['direct-4', 'indirect-7']);
    expect(applyConfigPatch(base, { picks: [] }).picks).toBeUndefined();
  });
  it('黑方自己摆前三手，只收勾选的开局（转过、翻过的也收），不交换', () => {
    const s = createOpening('pick', 0, [], ['direct-4', 'xx']);
    expect(s.picks).toEqual(['direct-4']);
    expect(openingStep(s)).toMatchObject({ kind: 'place', team: 0, count: 3, picks: ['direct-4'] });
    // 勾选外的开局（浦月）不收
    expect(code(() => applyOpening(s, 0, { type: 'place', points: standardOpeningStones('indirect-1')! }))).toBe('opening-bad-area');
    for (let t = 0; t < 8; t++) {
      const done = applyOpening(s, 0, { type: 'place', points: standardOpeningStones('direct-4', t)! });
      expect(openingDone(done)).toBe(true);
    }
    // 没勾就是 26 种都能摆
    expect(createOpening('pick', 0).picks).toEqual(PICK_IDS);
  });
  it('边摆边提示：下一颗能下的点', () => {
    expect(pickNextPoints(['direct-4'], [])).toEqual([P(7, 7)]);
    // 直指的白 2 在天元上下左右
    expect(pickNextPoints(['direct-4'], [P(7, 7)])).toHaveLength(4);
    expect(pickNextPoints(['indirect-1'], [P(7, 7)])).toHaveLength(4);
    expect(pickNextPoints(PICK_IDS, [P(7, 7)])).toHaveLength(8);
    expect(pickNextPoints(['direct-4'], [P(7, 7), P(7, 6)]).length).toBeGreaterThan(0);
  });
  it('机器人摆的是勾选的一种', () => {
    const s = createOpening('pick', 1, [], ['indirect-7']);
    const a = autoOpeningAction(s)!;
    const done = applyOpening(s, 1, a);
    const moves = done.moves.map((p, i) => ({ ...p, stone: i % 2 === 0 ? ('black' as const) : ('white' as const) }));
    expect(matchOpeningLabel(moves, STANDARD_OPENING_LABELS)?.id).toBe('indirect-7');
  });
  it('对局里先走开局流程', () => {
    const cfg = { ...defaultConfig(), rule: 'renju' as const, opening: 'pick' as OpeningId, picks: ['direct-4'] };
    const g = createGame(cfg, [['a'], ['b']]);
    expect(g.opening?.stage).toBe('place3');
    expect(currentTurn(g)?.opening).toMatchObject({ kind: 'place', picks: ['direct-4'] });
  });
});

describe('三层规则', () => {
  it('旧的平衡开局读成 AI 随机 5 手', () => {
    expect(normalizeConfig({ ...defaultConfig(), opening: 'balancedFree' as OpeningId }).opening).toBe('random5');
  });
  it('分组里按开局方式分第二层，AI 随机和比赛规则有第三层', () => {
    const renju = DEFAULT_SITE_CONFIG.rules.filter((r) => r.group === '有禁手');
    const methods = ruleMethods(renju);
    expect(methods.map((m) => m.name)).toEqual(['有禁手', 'AI 随机', '有禁边角', '有禁指定', '比赛规则']);
    expect(methods[1]!.rules.map(ruleOptionName)).toEqual(['先下 5 手', '先下 3 手']);
    expect(methods[4]!.rules.map((r) => r.key)).toEqual(['rif', 'sakata', 'taraguchi10', 'yamaguchi', 'soosorv8']);
    const fun = ruleMethods(DEFAULT_SITE_CONFIG.rules.filter((r) => r.group === '趣味'));
    expect(fun.map((m) => [m.name, m.rules.length])).toEqual([['反向五子棋', 1], ['连六', 1]]);
  });
  it('开局方式的名字可改：多条规则的方式显示改后的名字，只有一条的显示规则名；旧配置读成出厂名', () => {
    const renju = DEFAULT_SITE_CONFIG.rules.filter((r) => r.group === '有禁手');
    const names = { ...DEFAULT_SITE_CONFIG.openingNames, random: '机选', match: '赛事' };
    const methods = ruleMethods(renju, names);
    expect(methods.find((m) => m.key === 'random')!.name).toBe('机选');
    expect(methods.find((m) => m.key === 'match')!.name).toBe('赛事');
    expect(methods.find((m) => m.key === 'free')!.name).toBe(renju.find((r) => r.opening === 'none')!.name);
    expect(openingDisplayName({ openingNames: names }, 'random5')).toBe('机选 5 手');
    expect(openingDisplayName({ openingNames: names }, 'none')).toBe('自由');
    expect(normalizeSiteConfig({}).openingNames).toEqual(DEFAULT_SITE_CONFIG.openingNames);
    expect(normalizeSiteConfig({ openingNames: { free: ' 无尽手 ', edge: '' } }).openingNames).toMatchObject({ free: '无尽手', edge: '边角' });
  });
  it('库里没有对应手数的开局时不列 AI 随机；没标点不列边角', () => {
    const site = { ...DEFAULT_SITE_CONFIG, rules: DEFAULT_SITE_CONFIG.rules.map((r) => ({ ...r, enabled: true })), balancedCounts: { freestyle: { 3: 0, 5: 2 }, renju: { 3: 1, 5: 0 } }, edgePoints: { freestyle: [], renju: DEFAULT_EDGE_POINTS.renju } };
    const keys = selectableRules(site).map((r) => r.key);
    expect(keys).toContain('freeRandom5');
    expect(keys).not.toContain('freeRandom3');
    expect(keys).toContain('renjuRandom3');
    expect(keys).not.toContain('renjuRandom5');
    expect(keys).not.toContain('freeEdge');
    expect(ruleReady(site, { rule: 'renju', opening: 'edge' })).toBe(true);
  });
  it('旧版本的规则列表换成出厂的，保留同 key 的启用和名字', () => {
    const old = { rules: [{ ...DEFAULT_SITE_CONFIG.rules.find((r) => r.key === 'rif')!, name: '我的 RIF', enabled: false }, { key: 'balancedFree', group: '无禁手', name: '无禁平衡', rule: 'freestyle', opening: 'balancedFree', desc: '', enabled: true, steps: [], showForbidden: false }] };
    const site = normalizeSiteConfig(old);
    expect(site.rules.map((r) => r.key)).toEqual(RULE_CHOICES.map((c) => c.key));
    expect(site.rules.find((r) => r.key === 'rif')).toMatchObject({ name: '我的 RIF', enabled: false });
    expect(site.edgePoints.freestyle).toHaveLength(28);
  });
  it('连六：出厂关着，后台关掉的换列表后也还是关着，建房里没有', () => {
    expect(DEFAULT_SITE_CONFIG.rules.find((r) => r.key === 'six')?.enabled).toBe(false);
    const six = { ...DEFAULT_SITE_CONFIG.rules.find((r) => r.key === 'six')!, enabled: false };
    const site = normalizeSiteConfig({ rules: [six, { ...DEFAULT_SITE_CONFIG.rules[0]!, enabled: true }] });
    expect(site.rules.find((r) => r.key === 'six')?.enabled).toBe(false);
    expect(selectableRules(site).map((r) => r.key)).not.toContain('six');
  });
  it('双人成棋是趣味里的一种开局方式，第三层是对战、闯关', () => {
    const site = { ...DEFAULT_SITE_CONFIG, rules: DEFAULT_SITE_CONFIG.rules.map((r) => ({ ...r, enabled: true })) };
    const fun = [...duoRules(['stir', 'pick3']), ...selectableRules(site)].filter((r) => r.group === '趣味');
    const methods = ruleMethods(fun);
    const duo = methods.find((m) => m.key === 'duo')!;
    expect(duo.name).toBe('双人成棋');
    expect(duo.rules.map(ruleOptionName)).toEqual(['对战（2 对 2）', '闯关（两人打机器人）']);
  });
});
