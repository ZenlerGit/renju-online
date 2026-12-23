import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_CONFIG, parseCoord, type Point } from '@renju/core';
import type { AnalyzeProgress } from '../src/engine/analyze.ts';

/**
 * 什么时候不等算满就停：用假的原生引擎一层一层报结果，看网页有没有叫它停，以及算的过程中报上来的候选点。
 */

let sent: string[] = [];
let id = 0;
const say = (text: string) => (globalThis as unknown as { __renjuEngine: (id: number, t: string, text: string) => void }).__renjuEngine(id, 'line', text);

/** 引擎算完一层：几个候选点和它们的分数 */
function layer(depth: number, evals: [string, string][]): void {
  evals.forEach(([at, ev], i) => {
    const p = parseCoord(at)!;
    for (const l of [`INFO PV ${i}`, `INFO DEPTH ${depth}`, `INFO EVAL ${ev}`, 'INFO WINRATE 0.6', `INFO BESTLINE ${p.x},${p.y}`, 'INFO PV DONE']) say(l);
  });
  say(`MESSAGE Depth ${depth}-${depth + 9} | Eval ${evals[0]![1]} | Time 1ms | x`);
}

beforeEach(() => {
  sent = [];
  vi.resetModules();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', { origin: 'http://localhost', pathname: '/' });
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(DEFAULT_SITE_CONFIG)));
  vi.stubGlobal('RenjuEngine', {
    info: () => JSON.stringify({ version: '250615', cores: 8 }),
    download: (n: number) => queueMicrotask(() => (globalThis as unknown as { __renjuEngine: (id: number, t: string, text: string) => void }).__renjuEngine(n, 'done', '')),
    start: (n: number) => void (id = n),
    send: (_: number, text: string) => {
      sent.push(text);
      if (text.startsWith('START')) queueMicrotask(() => say('OK'));
      if (text === 'YXSTOP') queueMicrotask(() => say('8,8'));
    },
    stop: () => undefined,
  });
});

afterEach(() => void vi.unstubAllGlobals());

const MOVES = ['H8', 'H9', 'I9'].map((c) => parseCoord(c) as Point);

async function begin(stopWhen: 'win' | 'sure', nbest = 1) {
  const { engineCandidates } = await import('../src/engine/analyze.ts');
  const seen: AnalyzeProgress[] = [];
  const result = engineCandidates('renju', MOVES, { nodes: 0, maxSeconds: 60, nbest, stopWhen }, (p) => seen.push(p));
  await vi.waitFor(() => expect(sent.some((t) => t.startsWith('YXNBEST'))).toBe(true));
  return { result, seen, stopped: async () => (await new Promise((r) => setTimeout(r, 5)), sent.includes('YXSTOP')) };
}

describe('引擎什么时候停', () => {
  it('必胜后再算 2 层还是必胜就停', async () => {
    const { result, stopped } = await begin('win');
    layer(10, [['I7', '120']]);
    layer(11, [['I7', '+M31']]);
    layer(12, [['I7', '+M29']]);
    expect(await stopped()).toBe(false);
    layer(13, [['I7', '+M29']]);
    expect(await stopped()).toBe(true);
    expect((await result)[0]!.move).toEqual({ x: 8, y: 8 });
  });

  it('中间掉回没分出胜负，要重新数', async () => {
    const { result, stopped } = await begin('win');
    layer(11, [['I7', '+M31']]);
    layer(12, [['I7', '500']]);
    layer(13, [['I7', '+M31']]);
    layer(14, [['I7', '+M31']]);
    expect(await stopped()).toBe(false);
    say('8,8');
    await result;
  });

  it('要输的一方：下棋接着算，复盘就停', async () => {
    const play = await begin('win');
    for (const d of [10, 11, 12, 13, 14]) layer(d, [['I7', '-M20']]);
    expect(await play.stopped()).toBe(false);
    say('8,8');
    await play.result;
    sent = [];
    const review = await begin('sure');
    for (const d of [10, 11, 12]) layer(d, [['I7', '-M20']]);
    expect(await review.stopped()).toBe(true);
    await review.result;
  });

  it('每算完一层就报候选点，好的在前', async () => {
    const { result, seen } = await begin('sure', 3);
    layer(9, [['I7', '90'], ['G7', '150'], ['J10', '-20']]);
    const last = seen.at(-1)!;
    expect(last.kind === 'think' && last.points?.map((p) => `${p.x},${p.y}`)).toEqual(['6,8', '8,8', '9,5']);
    say('8,8');
    await result;
  });
});
