import { describe, expect, it } from 'vitest';
import { movesFromString } from '@renju/core';
import { createHost, type FromWorker, type RapfiArgs } from '../src/engine/host.ts';
import { canonicalPositionKey, transformPoint, untransformPoint } from '../src/engine/symmetry.ts';
import { studyUrl } from '../src/studyUrl.ts';

describe('复盘换棋盘大小', () => {
  it('旋转、镜像都在棋盘里转，转完还是同一个局面；大小不同不算同一个局面', () => {
    const moves = movesFromString('a1b2c4', 6);
    const key = canonicalPositionKey('renju', moves, [], 6).key;
    for (let t = 0; t < 8; t++) {
      const turned = moves.map((p) => transformPoint(p, t, 6));
      expect(turned.every((p) => p.x >= 0 && p.x < 6 && p.y >= 0 && p.y < 6)).toBe(true);
      expect(turned.map((p) => untransformPoint(p, t, 6))).toEqual(moves);
      expect(canonicalPositionKey('renju', turned, [], 6).key).toBe(key);
    }
    expect(canonicalPositionKey('renju', moves, [], 7).key).not.toBe(key);
  });

  it('网址：15 路不写大小', () => {
    expect(studyUrl(movesFromString('h8i9'), 2, 'renju')).toBe('/study?code=h8i9&rule=renju&at=2');
    expect(studyUrl(movesFromString('c4', 6), 1, 'freestyle', movesFromString('a1', 6), 6)).toBe('/study?code=c4&rule=freestyle&at=1&ban=a1&size=6');
    expect(studyUrl([], 0, 'renju', [], 9)).toBe('/study?rule=renju&size=9');
  });

  it('大小变了才让引擎重开棋盘，换回 15 路也会重开', async () => {
    const sent: string[] = [];
    let ready = () => {};
    const started = new Promise<void>((ok) => (ready = ok));
    let out: RapfiArgs['onReceiveStdout'] = () => {};
    const host = createHost((m: FromWorker) => m.type === 'ready' && ready(), async () => async (args) => {
      out = args.onReceiveStdout;
      return { sendCommand: (c) => (sent.push(c), c.startsWith('YXNBEST') && out('0,0')) };
    });
    host.handle({ type: 'init', files: {}, config: '', ruleCode: 4, memoryMb: 64 });
    await started;
    for (const size of [15, 6, 6, 15]) host.handle({ type: 'analyze', id: 1, size, board: ['1,1,2'], nbest: 1, nodes: 0, maxMs: 100 });
    expect(sent.filter((c) => c.startsWith('START'))).toEqual(['START 15', 'START 6', 'START 15']);
  });
});
