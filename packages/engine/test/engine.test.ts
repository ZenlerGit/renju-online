import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { positionFromMoves, type Point, type Position } from '@renju/core';
import { boardLines, EngineService, parseCandidates, parseEval, RapfiEngine, rankMoves, SimpleEngine } from '../src/index.ts';

const FAKE = fileURLToPath(new URL('./fake-engine.mjs', import.meta.url));

// RapfiEngine 用 command 启动；用一个包装把 node + 脚本 + 模式拼起来
class RapfiEngineWith extends RapfiEngine {
  constructor(mode: string) {
    super({ command: process.execPath, cwd: '.' });
    // @ts-expect-error 测试里替换启动参数
    this.proc.opts.args = [FAKE, mode];
  }
}

const P = (x: number, y: number): Point => ({ x, y });
const pos = (moves: Point[], rule: 'freestyle' | 'renju' = 'freestyle'): Position => positionFromMoves(rule, moves);

describe('协议解析', () => {
  it('局面按“轮到的一方 = 1”给出', () => {
    expect(boardLines(pos([P(7, 7), P(8, 8), P(6, 6)]))).toEqual(['7,7,2', '8,8,1', '6,6,2']);
  });
  it('必胜/必败分数', () => {
    expect(parseEval('+M5')).toEqual({ eval: 29995, mate: 5 });
    expect(parseEval('-M12')).toEqual({ eval: -29988, mate: -12 });
    expect(parseEval('-153')).toEqual({ eval: -153 });
  });
  it('同一候选以最后一层为准，去重', () => {
    const lines = ['INFO PV 0', 'INFO DEPTH 3', 'INFO EVAL 10', 'INFO WINRATE 0.5', 'INFO BESTLINE 7,7', 'INFO PV DONE',
      'INFO PV 0', 'INFO DEPTH 8', 'INFO EVAL 50', 'INFO WINRATE 0.6', 'INFO BESTLINE 7,8 7,9', 'INFO PV DONE',
      'INFO PV 1', 'INFO DEPTH 8', 'INFO EVAL 20', 'INFO WINRATE 0.55', 'INFO BESTLINE 7,8', 'INFO PV DONE', '7,8'];
    const c = parseCandidates(lines);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ move: P(7, 8), depth: 8, winrate: 0.6, pv: [P(7, 8), P(7, 9)] });
  });
});

describe('Rapfi 进程（用假引擎）', () => {
  it('走棋与多点分析', async () => {
    const e = new RapfiEngineWith('ok');
    const r = await e.suggest(pos([P(7, 7)]), { timeMs: 100 });
    expect(r.move).not.toEqual(P(7, 7));
    expect(r.winrate).toBeCloseTo(0.7);
    const a = await e.analyze(pos([P(7, 7)]), { timeMs: 100, nbest: 3 });
    expect(a.candidates).toHaveLength(3);
    expect(a.candidates.map((c) => c.depth)).toEqual([9, 9, 9]);
    e.close();
  });
  it('崩溃后下次请求自动重启', async () => {
    const e = new RapfiEngineWith('crash');
    await expect(e.suggest(pos([]), { timeMs: 100 })).rejects.toMatchObject({ code: 'crashed' });
    // @ts-expect-error 换成正常模式再试
    e.proc.opts.args[1] = 'ok';
    await expect(e.suggest(pos([]), { timeMs: 100 })).resolves.toMatchObject({ move: P(7, 7) });
    e.close();
  });
  it('不回应就超时', async () => {
    const e = new RapfiEngineWith('hang');
    // @ts-expect-error 缩短首启宽限，测试快一点
    e.budget = () => 300;
    await expect(e.suggest(pos([]), { timeMs: 10 })).rejects.toMatchObject({ code: 'timeout' });
    e.close();
  });
  it('程序不存在', async () => {
    const e = new RapfiEngine({ command: 'definitely-not-a-real-engine-xyz' });
    await expect(e.suggest(pos([]), { timeMs: 10 })).rejects.toBeTruthy();
    e.close();
  });
});

describe('简易 AI', () => {
  const ai = new SimpleEngine();
  it('能成五就成五', async () => {
    // 黑 7,7 8,7 9,7 10,7；白在别处；轮到黑
    const p = pos([P(7, 7), P(0, 0), P(8, 7), P(0, 2), P(9, 7), P(0, 4), P(10, 7), P(14, 14)]);
    const r = await ai.suggest(p);
    expect([P(6, 7), P(11, 7)]).toContainEqual(r.move);
  });
  it('对方冲四必须挡', async () => {
    // 白 3,3 4,3 5,3 6,3（左边 2,3 被黑占），轮到黑
    const p = pos([P(2, 3), P(3, 3), P(10, 10), P(4, 3), P(12, 12), P(5, 3), P(13, 1), P(6, 3)]);
    expect((await ai.suggest(p)).move).toEqual(P(7, 3));
  });
  it('对方活三要挡', async () => {
    const p = pos([P(10, 10), P(5, 5), P(12, 1), P(6, 5), P(1, 12), P(7, 5)]);
    const m = (await ai.suggest(p)).move;
    expect([P(4, 5), P(8, 5), P(3, 5), P(9, 5)]).toContainEqual(m);
  });
  it('有禁手时黑棋不走禁手（三三）', () => {
    // 黑 7,7 8,7 / 7,8 7,9 → 6,7? 构造：横 7,7 8,7，竖 9,8 9,9，交点 9,7 为三三
    const p = pos([P(7, 7), P(0, 0), P(8, 7), P(0, 14), P(9, 8), P(14, 0), P(9, 9), P(14, 14)], 'renju');
    expect(rankMoves(p).some((m) => m.x === 9 && m.y === 7)).toBe(false);
    expect(rankMoves({ ...p, rule: 'freestyle' }).some((m) => m.x === 9 && m.y === 7)).toBe(true);
  });
  it('空棋盘下天元', async () => {
    expect((await ai.suggest(pos([]))).move).toEqual(P(7, 7));
  });
});

describe('引擎服务', () => {
  it('没有 Rapfi 时用简易 AI', async () => {
    const s = new EngineService();
    expect((await s.botMove(pos([]), 5)).engine).toBe('simple');
    expect((await s.analyze(pos([P(7, 7)]))).engine).toBe('simple');
  });
  it('入门级不调用 Rapfi', async () => {
    const s = new EngineService({ rapfi: new RapfiEngineWith('ok') });
    expect((await s.botMove(pos([P(7, 7)]), 1)).engine).toBe('simple');
    s.close();
  });
  it('困难用 Rapfi；分析结果缓存', async () => {
    let calls = 0;
    const s = new EngineService({ rapfi: new RapfiEngineWith('ok'), log: () => calls++ });
    expect((await s.botMove(pos([P(7, 7)]), 4)).engine).toBe('rapfi');
    const a1 = await s.analyze(pos([P(7, 7), P(8, 8)]));
    const a2 = await s.analyze(pos([P(7, 7), P(8, 8)]));
    expect(a1.engine).toBe('rapfi');
    expect(a2).toBe(a1);
    expect(calls).toBe(0);
    s.close();
  });
  it('入门、简单、中等只用简易算法；困难只在胜率差不多的点里随机', async () => {
    const s = new EngineService({ rapfi: new RapfiEngineWith('ok'), random: () => 0.99 });
    for (const lv of [1, 2, 3] as const) expect((await s.botMove(pos([P(7, 7)]), lv)).engine).toBe('simple');
    // 假引擎的三个候选胜率 0.7 / 0.6 / 0.5，差得多，困难也只走最好的
    const m = await s.botMove(pos([P(7, 7)]), 4);
    expect(m.engine).toBe('rapfi');
    expect(m.winrate).toBeCloseTo(0.7);
    s.close();
  });
  it('趣味规则不用强引擎，困难、大师也退回简易算法', async () => {
    const s = new EngineService({ rapfi: new RapfiEngineWith('ok') });
    expect((await s.botMove(positionFromMoves('six', [P(7, 7)]), 5)).engine).toBe('simple');
    expect((await s.analyze(positionFromMoves('reverse', [P(7, 7)]))).engine).toBe('simple');
    s.close();
  });
  it('Rapfi 给出不合法的点就换简易 AI', async () => {
    const s = new EngineService({ rapfi: new RapfiEngineWith('illegal'), log: () => undefined });
    const m = await s.botMove(pos([P(7, 7)]), 5);
    expect(m.engine).toBe('simple');
    expect(m.move).not.toEqual(P(7, 7));
    s.close();
  });
  it('Rapfi 崩溃时机器人照样走棋，连续出错后暂停使用', async () => {
    const s = new EngineService({ rapfi: new RapfiEngineWith('crash'), log: () => undefined });
    for (let i = 0; i < 3; i++) expect((await s.botMove(pos([P(7, 7)]), 4)).engine).toBe('simple');
    expect(s.strongAvailable).toBe(false);
    s.close();
  });
  it('局面分析：排队、一次一个、进度回调、缓存', async () => {
    const s = new EngineService({ rapfi: new RapfiEngineWith('ok'), deepIdleMs: 10 });
    const events: string[] = [];
    const p1 = s.deepAnalyze(pos([P(7, 7)]), { timeMs: 50 }, { queued: (n) => events.push('q1:' + n), started: () => events.push('s1') });
    const p2 = s.deepAnalyze(pos([P(7, 7), P(8, 8)]), { timeMs: 50 }, { queued: (n) => events.push('q2:' + n), started: () => events.push('s2') });
    const [a1, a2] = await Promise.all([p1, p2]);
    // 第二个入队时第一个正在算：前面有 1 个；按顺序开始
    expect(events).toContain('q1:0');
    expect(events).toContain('q2:1');
    expect(events.indexOf('s1')).toBeLessThan(events.indexOf('s2'));
    expect(a1.engine).toBe('rapfi');
    expect(a2.candidates.length).toBeGreaterThan(0);
    expect(await s.deepAnalyze(pos([P(7, 7)]), { timeMs: 50 })).toBe(a1);
    expect(s.deepPending).toBe(0);
    s.close();
  });
  it('局面分析：没有 Rapfi 时用简易 AI', async () => {
    const s = new EngineService();
    expect((await s.deepAnalyze(pos([P(7, 7)]))).engine).toBe('simple');
    s.close();
  });
  it('机器人走棋插队到分析前面', async () => {
    const s = new EngineService({ rapfi: new RapfiEngineWith('ok') });
    const order: string[] = [];
    const a = s.analyze(pos([P(7, 7)])).then(() => order.push('a1'));
    const b = s.analyze(pos([P(7, 7), P(8, 8)])).then(() => order.push('a2'));
    const c = s.botMove(pos([P(7, 7), P(8, 8), P(9, 9)]), 4).then(() => order.push('bot'));
    await Promise.all([a, b, c]);
    expect(order).toEqual(['a1', 'bot', 'a2']);
    s.close();
  });
});
