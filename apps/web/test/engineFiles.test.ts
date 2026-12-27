import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchEngineFile, hasMultiEngine, STALL_MS, TRIES } from '../src/engine/files.ts';

/** 下载引擎文件：半路没动静要自己重下，不能一直等 */

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
/** 先来几个字节，然后一直没动静，直到被掐断 */
const stalled = (signal: AbortSignal) =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array([1, 2]));
        signal.addEventListener('abort', () => c.error(new Error('断开')));
      },
    }),
  );
const whole = () => new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-type': 'application/octet-stream' } });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('下载引擎文件', () => {
  it('下到一半没动静：断开从头再下', async () => {
    fetchMock.mockImplementationOnce(async (_u, i) => stalled(i.signal!)).mockImplementation(async () => whole());
    const got = fetchEngineFile('model210901.bin');
    await vi.advanceTimersByTimeAsync(STALL_MS);
    expect([...new Uint8Array(await got)]).toEqual([1, 2, 3, 4]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('几次都不行就报错，不会一直等', async () => {
    fetchMock.mockImplementation(async (_u, i) => stalled(i.signal!));
    const got = fetchEngineFile('model210901.bin').catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(STALL_MS * TRIES);
    expect(await got).toContain('网络不通');
    expect(fetchMock).toHaveBeenCalledTimes(TRIES);
  });

  it('文件不在服务器上：直接报错，不重下', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 404 }));
    await expect(fetchEngineFile('model210901.bin')).rejects.toThrow('404');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('问有没有多线程版时断网：这次算没有，下次再问', async () => {
    vi.stubGlobal('crossOriginIsolated', true);
    fetchMock.mockRejectedValue(new Error('断网'));
    expect(await hasMultiEngine()).toBe(false);
    fetchMock.mockImplementation(async () => new Response('', { headers: { 'content-type': 'application/wasm' } }));
    expect(await hasMultiEngine()).toBe(true);
  });
});
