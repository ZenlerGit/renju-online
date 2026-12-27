import { afterEach, describe, expect, it, vi } from 'vitest';

/** 假的 App 桥：下载、念都等测试自己回话 */
class FakeSpeech {
  installed = false;
  downloads: number[] = [];
  spoken: [number, string, number][] = [];
  stops = 0;
  has = () => this.installed;
  download = (id: number) => void this.downloads.push(id);
  speak = (id: number, _name: string, text: string, speed: number) => void this.spoken.push([id, text, speed]);
  stop = () => void this.stops++;
  out(id: number, type: 'progress' | 'done' | 'exit', text = '') {
    (globalThis as unknown as { __renjuSpeech: (id: number, type: string, text: string) => void }).__renjuSpeech(id, type, text);
  }
}

/** 系统朗读：记下念了什么，马上念完 */
function fakeSystem() {
  const said: string[] = [];
  vi.stubGlobal('speechSynthesis', {
    getVoices: () => [{ lang: 'zh-CN' }],
    speak: (u: { text: string; onend: () => void }) => {
      said.push(u.text);
      queueMicrotask(() => u.onend());
    },
    cancel: () => {},
  });
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    class {
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    },
  );
  return said;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// 每条测试重新导入，模块里「下载失败过」的记号不会带到下一条
async function load() {
  vi.resetModules();
  return import('../src/speech.ts');
}

afterEach(() => void vi.unstubAllGlobals());

describe('朗读', () => {
  it('坐标：离线模型的字母换成中文念法，系统朗读只把 J 换成勾', async () => {
    const { spokenOffline, spokenSystem } = await load();
    expect(spokenOffline('黑棋下H8，白棋挡J10。')).toBe('黑棋下艾尺8，白棋挡勾10。');
    expect(spokenSystem('黑棋下H8，白棋挡J10。')).toBe('黑棋下H8，白棋挡勾10。');
    expect(spokenOffline('HELLO8 不是坐标')).toBe('HELLO8 不是坐标');
  });

  it('App 里先下模型再念，念完返回', async () => {
    const { speak, MODEL } = await load();
    const bridge = new FakeSpeech();
    vi.stubGlobal('RenjuSpeech', bridge);
    const loaded: number[] = [];
    let finished = false;
    const p = speak('下H8', 1.2, (n) => loaded.push(n)).then(() => (finished = true));
    bridge.out(bridge.downloads[0]!, 'progress', '262144');
    bridge.out(bridge.downloads[0]!, 'done');
    await tick();
    expect(loaded).toEqual([262144]);
    expect(bridge.spoken).toEqual([[expect.any(Number), '下艾尺8', 1.2]]);
    expect(finished).toBe(false);
    bridge.out(bridge.spoken[0]![0], 'done');
    await p;
    expect(MODEL).toMatch(/^[a-z0-9-]+$/);
  });

  it('下载失败就用系统朗读，这次打开网页不再试', async () => {
    const { speak } = await load();
    const said = fakeSystem();
    const bridge = new FakeSpeech();
    vi.stubGlobal('RenjuSpeech', bridge);
    const p = speak('下J10');
    bridge.out(bridge.downloads[0]!, 'exit', '网站回了 404');
    await p;
    expect(said).toEqual(['下勾10']);
    await speak('再来');
    expect(bridge.downloads).toHaveLength(1);
    expect(said).toEqual(['下勾10', '再来']);
  });

  it('念的时候被打断不换系统朗读；没有 App 桥直接用系统朗读', async () => {
    const { speak, hush } = await load();
    const said = fakeSystem();
    const bridge = new FakeSpeech();
    bridge.installed = true;
    vi.stubGlobal('RenjuSpeech', bridge);
    const p = speak('一句话');
    await tick();
    hush();
    bridge.out(bridge.spoken[0]![0], 'exit');
    await p;
    expect(bridge.stops).toBe(1);
    expect(said).toEqual([]);

    vi.stubGlobal('RenjuSpeech', undefined);
    await speak('浏览器里');
    expect(said).toEqual(['浏览器里']);
  });
});
