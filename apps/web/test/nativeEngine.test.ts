import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromWorker, ToWorker } from '../src/engine/host.ts';
import { ENGINE_VERSION, nativeCores, nativeEngine, nativeFile, NativeFileError } from '../src/engine/native.ts';

/** 假的 App 桥：记下收到的命令，按 Rapfi 的样子回话 */
class FakeBridge {
  version = ENGINE_VERSION;
  config = '';
  sent: string[] = [];
  stopped: number[] = [];
  id = 0;
  starts = true;
  info = () => JSON.stringify({ version: this.version, cores: 8 });
  start = (id: number, config: string) => {
    this.id = id;
    this.config = config;
    if (!this.starts) queueMicrotask(() => this.out('没有权限', 'exit'));
  };
  send = (id: number, text: string) => {
    if (id !== this.id) return;
    this.sent.push(text);
    if (text.startsWith('START')) queueMicrotask(() => this.out('OK'));
  };
  stop = (id: number) => void this.stopped.push(id);
  downloads: [number, string][] = [];
  download = (id: number, name: string) => void this.downloads.push([id, name]);
  out(text: string, type: 'line' | 'progress' | 'done' | 'exit' = 'line', id = this.id) {
    (globalThis as unknown as { __renjuEngine: (id: number, type: string, text: string) => void }).__renjuEngine(id, type, text);
  }
}

const init: ToWorker = { type: 'init', files: {}, config: '[general]\ndefault_thread_num = 8\n', ruleCode: 0, memoryMb: 256, threads: 8 };
const analyze: ToWorker = { type: 'analyze', id: 5, size: 15, board: ['7,7,2'], nbest: 3, nodes: 0, maxMs: 1000 };

let bridge: FakeBridge;
beforeEach(() => {
  bridge = new FakeBridge();
  vi.stubGlobal('RenjuEngine', bridge);
});
afterEach(() => void vi.unstubAllGlobals());

function open() {
  const got: FromWorker[] = [];
  const errors: string[] = [];
  const ch = nativeEngine();
  ch.onmessage = (e) => void got.push(e.data);
  ch.onerror = (e) => void errors.push(e.message);
  ch.postMessage(init);
  return { ch, got, errors };
}

describe('安卓 App 的原生引擎', () => {
  it('没有桥、版本对不上时不用', () => {
    expect(nativeCores()).toBe(8);
    bridge.version = '1';
    expect(nativeCores()).toBe(0);
    vi.stubGlobal('RenjuEngine', undefined);
    expect(nativeCores()).toBe(0);
  });

  it('启动、分析、停止，命令和网页版一样', async () => {
    const { ch, got } = open();
    await vi.waitFor(() => expect(got).toEqual([{ type: 'ready' }]));
    expect(bridge.config).toContain('default_thread_num = 8');
    expect(bridge.sent).toContain(`INFO max_memory ${256 * 1024 * 1024}`);

    ch.postMessage(analyze);
    await vi.waitFor(() => expect(bridge.sent).toContain('YXNBEST 3'));
    expect(bridge.sent).toContain('YXBOARD\n7,7,2\nDONE');
    ch.postMessage({ type: 'stop' });
    await vi.waitFor(() => expect(bridge.sent.at(-1)).toBe('YXSTOP'));
    bridge.out('INFO SPEED 235000');
    bridge.out('别的引擎的话', 'exit', bridge.id + 1);
    bridge.out('8,8');
    expect(got.at(-1)).toMatchObject({ type: 'done', id: 5, speed: 235000, candidates: [{ move: { x: 8, y: 8 } }] });

    ch.terminate();
    expect(bridge.stopped).toEqual([bridge.id]);
  });

  it('下载权重：两个文件的消息不会串，报进度，失败说清楚', async () => {
    const seen: number[] = [];
    const a = nativeFile('a.lz4', (n) => seen.push(n));
    const b = nativeFile('b.lz4');
    const [[idA], [idB]] = bridge.downloads as [[number, string], [number, string]];
    bridge.out('1000', 'progress', idA);
    bridge.out('网站回了 404', 'exit', idB);
    bridge.out('2000', 'progress', idA);
    bridge.out('', 'done', idA);
    await a;
    expect(seen).toEqual([1000, 2000]);
    const err = await b.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NativeFileError);
    expect((err as Error).message).toContain('网站回了 404');
  });

  it('起不来就报错，好退回网页版', async () => {
    bridge.starts = false;
    bridge.send = () => undefined;
    const { got } = open();
    await vi.waitFor(() => expect(got).toEqual([{ type: 'error', message: '引擎启动失败：没有权限' }]));
  });

  it('算到一半进程没了，通知调用方', async () => {
    const { ch, got, errors } = open();
    await vi.waitFor(() => expect(got).toEqual([{ type: 'ready' }]));
    ch.postMessage(analyze);
    await vi.waitFor(() => expect(bridge.sent).toContain('YXNBEST 3'));
    bridge.out('原生引擎退出了（137）', 'exit');
    expect(errors).toEqual(['原生引擎退出了（137）']);
  });
});
