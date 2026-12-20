import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { EngineError } from './types.ts';

/**
 * 与五子棋 AI 引擎进程通信（Piskvork 协议：一行一条文本命令）。
 * 同一时间只跑一个请求；进程意外退出后下一次请求自动重启。
 */
export interface PiskvorkOptions {
  command: string;
  args?: string[];
  cwd?: string;
  /** 进程启动后要先发的命令（START、INFO …），每次（重）启动都会发 */
  init?: string[];
  /** 调试：收到的每一行 */
  onLine?: (line: string) => void;
}

type Waiter = { match: (line: string) => boolean; resolve: (lines: string[]) => void; reject: (e: Error) => void; lines: string[] };

export class PiskvorkProcess {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private waiter: Waiter | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private stderr = '';
  private closed = false;
  private readonly opts: PiskvorkOptions;

  constructor(opts: PiskvorkOptions) {
    this.opts = opts;
  }

  get running(): boolean {
    return !!this.proc;
  }

  /**
   * 发送若干行命令，收集输出直到 until(line) 为真（包含该行）。
   * 超时会结束整个进程（引擎卡死时最可靠的办法），下次请求重启。
   */
  request(lines: string[], until: (line: string) => boolean, timeoutMs: number): Promise<string[]> {
    const run = () => this.run(lines, until, timeoutMs);
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async run(lines: string[], until: (line: string) => boolean, timeoutMs: number): Promise<string[]> {
    if (this.closed) throw new EngineError('unavailable', '引擎已关闭');
    const fresh = !this.proc;
    if (fresh) this.start();
    const all = fresh && this.opts.init?.length ? [...this.opts.init, ...lines] : lines;
    return new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        this.kill();
        reject(new EngineError('timeout', `引擎 ${timeoutMs}ms 内没有回应`));
      }, timeoutMs);
      this.waiter = {
        match: until,
        lines: [],
        resolve: (out) => {
          clearTimeout(timer);
          resolve(out);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      };
      try {
        this.proc!.stdin.write(all.join('\n') + '\n');
      } catch (e) {
        this.waiter.reject(new EngineError('crashed', String(e)));
        this.waiter = null;
      }
    });
  }

  private start(): void {
    let proc: ChildProcessWithoutNullStreams;
    try {
      proc = spawn(this.opts.command, this.opts.args ?? [], { cwd: this.opts.cwd, stdio: 'pipe', windowsHide: true });
    } catch (e) {
      throw new EngineError('unavailable', `无法启动引擎：${String(e)}`);
    }
    this.proc = proc;
    this.stderr = '';
    proc.stdin.on('error', () => undefined);
    proc.stderr.on('data', (d) => (this.stderr = (this.stderr + String(d)).slice(-2000)));
    createInterface({ input: proc.stdout }).on('line', (raw) => {
      const line = raw.trim();
      if (!line) return;
      this.opts.onLine?.(line);
      const w = this.waiter;
      if (!w) return;
      w.lines.push(line);
      if (w.match(line)) {
        this.waiter = null;
        w.resolve(w.lines);
      }
    });
    const fail = (why: string) => {
      if (this.proc !== proc) return;
      this.proc = null;
      const w = this.waiter;
      this.waiter = null;
      w?.reject(new EngineError(why.startsWith('spawn') ? 'unavailable' : 'crashed', `${why}${this.stderr ? `：${this.stderr.trim()}` : ''}`));
    };
    proc.on('error', (e) => fail(`spawn 失败：${e.message}`));
    proc.on('exit', (code, signal) => fail(`引擎退出（code ${code}, signal ${signal}）`));
  }

  private kill(): void {
    const p = this.proc;
    this.proc = null;
    if (!p) return;
    try {
      p.stdin.end('END\n');
    } catch {
      /* 已退出 */
    }
    p.kill();
  }

  close(): void {
    this.closed = true;
    this.waiter?.reject(new EngineError('unavailable', '引擎已关闭'));
    this.waiter = null;
    this.kill();
  }
}
