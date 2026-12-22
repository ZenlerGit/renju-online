import { describe, expect, it } from 'vitest';
import { createErrorReporter, type ErrorInfo } from '../src/engine/debug.ts';

/** 报错收集：同一条 10 秒内只发一次，一页最多 20 条，发的时候不能抛错影响页面 */
function setup() {
  let t = 0;
  const sent: ErrorInfo[] = [];
  const report = createErrorReporter((d) => sent.push(d), () => t);
  return { report, sent, advance: (ms: number) => (t += ms) };
}

describe('报错去重和限次', () => {
  it('同一条错误 10 秒内只发一次，过了 10 秒再发', () => {
    const { report, sent, advance } = setup();
    const e = { message: 'boom', file: 'a.js', line: 3 };
    report(e);
    advance(9_999);
    report(e);
    expect(sent).toHaveLength(1);
    advance(1);
    report(e);
    expect(sent).toHaveLength(2);
  });

  it('消息、文件或行号不同算不同的错误，各自发', () => {
    const { report, sent } = setup();
    report({ message: 'boom', file: 'a.js', line: 3 });
    report({ message: 'boom', file: 'a.js', line: 4 });
    report({ message: 'bang', file: 'a.js', line: 3 });
    expect(sent).toHaveLength(3);
  });

  it('一页最多发 20 条，超过的不发', () => {
    const { report, sent, advance } = setup();
    for (let i = 0; i < 30; i++) {
      report({ message: `e${i}` });
      advance(20_000);
    }
    expect(sent).toHaveLength(20);
  });

  it('被去重挡掉的不计入 20 条上限', () => {
    const { report, sent } = setup();
    for (let i = 0; i < 50; i++) report({ message: 'same' });
    expect(sent).toHaveLength(1);
  });

  it('堆栈只留前 5 行、消息截到 300 字', () => {
    const { report, sent } = setup();
    const stack = Array.from({ length: 12 }, (_, i) => `    at f${i}`).join('\n');
    report({ message: 'x'.repeat(500), stack });
    expect(sent[0]?.stack?.split('\n')).toHaveLength(5);
    expect(sent[0]?.message).toHaveLength(300);
  });

  it('发送函数抛错时不影响调用方', () => {
    const report = createErrorReporter(() => {
      throw new Error('network');
    });
    expect(() => report({ message: 'boom' })).not.toThrow();
  });
});
