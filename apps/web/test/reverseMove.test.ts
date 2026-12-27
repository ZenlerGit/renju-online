import { afterEach, describe, expect, it, vi } from 'vitest';
import { WEIGHT_SIZE } from '@renju/engine/reverse';

type Msg = { data: unknown };

/** 在同一个线程里跑真正的 reverse.worker.ts */
class InlineWorker {
  onmessage: ((e: Msg) => void) | null = null;
  private readonly scope: { postMessage: (m: unknown) => void; onmessage: ((e: Msg) => void) | null } = { postMessage: (data) => this.onmessage?.({ data }), onmessage: null };
  private readonly loaded: Promise<unknown>;
  constructor() {
    vi.stubGlobal('self', this.scope);
    this.loaded = import('../src/engine/reverse.worker.ts');
  }
  postMessage(data: unknown): void {
    void this.loaded.then(() => this.scope.onmessage!({ data }));
  }
  terminate(): void {}
}

describe('反向五子棋机器人', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  const start = async (bytes: number) => {
    vi.stubGlobal('Worker', InlineWorker);
    vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(bytes)));
    return (await import('../src/engine/reverse.ts')).reverseMove;
  };
  const moves = [{ x: 7, y: 7 }, { x: 5, y: 5 }];

  it('问后台线程的引擎，连着问也各有各的回答', async () => {
    const reverseMove = await start(WEIGHT_SIZE * 4);
    const [a, b] = await Promise.all([reverseMove(moves, 4, 1000), reverseMove([...moves, { x: 9, y: 9 }], 4, 1000)]);
    for (const r of [a, b]) {
      expect(r!.winrate).toBeGreaterThan(0);
      expect(r!.winrate).toBeLessThan(1);
      expect(moves).not.toContainEqual(r!.move);
    }
  });

  it('简单、中等让着下，也守强制着法', async () => {
    const reverseMove = await start(WEIGHT_SIZE * 4);
    // 黑在 H8–K8 有四颗、左边被堵：白只能挡 L8
    const four = [[7, 7], [6, 7], [8, 7], [0, 0], [9, 7], [14, 0], [10, 7]].map(([x, y]) => ({ x: x!, y: y! }));
    for (const level of [2, 3] as const) expect((await reverseMove(four, level, 1000))!.move).toEqual({ x: 11, y: 7 });
  });

  it('开头两手：天元，再贴着它', async () => {
    const reverseMove = await start(100);
    expect((await reverseMove([], 3, 1000))!.move).toEqual({ x: 7, y: 7 });
    const { x, y } = (await reverseMove([{ x: 0, y: 0 }], 3, 1000))!.move;
    expect([[1, 0], [0, 1], [1, 1]]).toContainEqual([x, y]);
  });

  it('没有分数文件：返回 null，换简易算法', async () => {
    expect(await (await start(100))(moves, 5, 1000)).toBeNull();
  });
});
