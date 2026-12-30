/**
 * 反向五子棋引擎自己对弈调分数：自己下一批棋 → 用这些棋调分数 → 新旧对打，新的赢得多才换上 → 再来。
 * node scripts/reverse/train.ts [存放文件夹] [同时下几盘 4] [每手看几个局面 1500]
 * 每 5 版另外和 5 版以前的打一场，等级分只按这一场算（换版时那场是挑出来的，会偏高）。
 * 打包成一个文件给训练文件夹用：npx esbuild scripts/reverse/train.ts --bundle --platform=node --format=esm --outfile=<文件夹>/训练.mjs
 * 随时可以停（Ctrl+C，或在文件夹里放一个 停止.txt）；再运行接着调。
 */
import { fork, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CELLS, MATE, ReverseBoard, ReverseEngine, SCALE, WEIGHT_SIZE, expand, type Side } from '../../packages/engine/src/reverse.ts';

/** 一盘：m 每手的格子，y 每手之前轮到的一方的胜率（千分数，-1 = 这手不拿来调），w 谁赢（0 黑 1 白 -1 和） */
interface Game {
  m: number[];
  y: number[];
  w: number;
}
interface Job {
  id: number;
  black: string;
  white: string;
  nodes: number;
  opening: number[];
  /** 自己对弈时偶尔随便下一手，让局面多样 */
  noise: number;
}

const load = (file: string) => {
  const b = readFileSync(file);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
const save = (file: string, w: Float32Array) => writeFileSync(file, new Uint8Array(w.buffer, w.byteOffset, w.byteLength));
const chance = (score: number) => (score >= MATE - 500 ? 1 : score <= 500 - MATE ? 0 : 1 / (1 + Math.exp(-score / SCALE)));

function play(job: Job, engineOf: (file: string, slot: number) => ReverseEngine): Game {
  const engines = [engineOf(job.black, 0), engineOf(job.white, 1)] as const;
  const boards = [...new Set(engines)].map((e) => e.board);
  for (const e of new Set(engines)) e.reset();
  const m: number[] = [];
  const seen: number[] = [];
  const loose: boolean[] = [];
  let w = -1;
  while (m.length < CELLS) {
    const me = (m.length % 2) as Side;
    const b = engines[me].board;
    let c: number;
    if (m.length < job.opening.length) {
      c = job.opening[m.length]!;
      seen.push(-1);
      loose.push(true);
    } else {
      const free = b.forced(me, new Int16Array(CELLS)) < 0;
      const r = engines[me].think(me, { nodes: job.nodes });
      c = r.move;
      seen.push(chance(r.score));
      const wild = free && Math.random() < job.noise;
      loose.push(!free);
      if (wild) {
        const near = Array.from({ length: CELLS }, (_, i) => i).filter((i) => !b.cells[i] && m.some((q) => Math.abs((q % 15) - (i % 15)) <= 2 && Math.abs(Math.floor(q / 15) - Math.floor(i / 15)) <= 2));
        c = near[Math.floor(Math.random() * near.length)] ?? c;
        // 乱下的这手以后的结果，不能算到前面的局面头上
        wilds.add(m.length);
      }
    }
    const five = b.makesFive(c, me);
    for (const x of boards) x.place(c, me);
    m.push(c);
    if (five) {
      w = 1 - me;
      break;
    }
  }
  // 从后往前：目标 = 一半看搜索的分，一半看后来的结果
  const y = new Array<number>(m.length).fill(-1);
  let later = w < 0 ? 0.5 : w === 0 ? 1 : 0; // 黑的胜率
  for (let i = m.length - 1; i >= 0; i--) {
    if (seen[i]! < 0) continue;
    const now = i % 2 ? 1 - seen[i]! : seen[i]!;
    if (wilds.has(i)) later = now;
    else later = later * 0.95 + now * 0.05;
    const t = now * 0.5 + later * 0.5;
    if (!loose[i]) y[i] = Math.round((i % 2 ? 1 - t : t) * 1000);
  }
  wilds.clear();
  for (let i = m.length - 1; i >= 0; i--) for (const x of boards) x.remove(m[i]!, (i % 2) as Side);
  return { m, y, w };
}
const wilds = new Set<number>();

if (process.send) {
  // ── 下棋的子进程 ──
  setPriority(constants.priority.PRIORITY_LOW);
  const cache = new Map<string, ReverseEngine>();
  process.on('message', (job: Job) => {
    const game = play(job, (file, slot) => {
      // 同一份分数自己对弈时黑白共用一个引擎
      const key = `${file}|${job.black === job.white ? 0 : slot}`;
      let e = cache.get(key);
      if (!e) {
        if (cache.size >= 4) cache.clear();
        e = new ReverseEngine(load(file));
        cache.set(key, e);
      }
      return e;
    });
    process.send!({ id: job.id, game });
  });
  process.on('disconnect', () => process.exit(0));
} else await main();

async function main(): Promise<void> {
  setPriority(constants.priority.PRIORITY_LOW);
  const dir = process.argv[2] ?? 'D:/zProject/反向五子棋训练';
  const workers = Number(process.argv[3] ?? 4);
  const baseNodes = Number(process.argv[4] ?? 1500);
  const at = (...p: string[]) => join(dir, ...p);
  for (const d of ['版本', '对局']) mkdirSync(at(d), { recursive: true });

  const lock = at('运行中.txt');
  if (existsSync(lock)) {
    try {
      process.kill(Number(readFileSync(lock, 'utf8')), 0);
      console.log('已经在跑了');
      process.exit(0);
    } catch {
      /* 上次没有正常退出 */
    }
  }
  writeFileSync(lock, String(process.pid));
  rmSync(at('停止.txt'), { force: true });
  for (const f of readdirSync(dir)) if (f.startsWith('对打用-')) rmSync(at(f));

  interface State {
    round: number;
    version: number;
    nodes: number;
    rejected: number;
    /** 每 5 版量一次，加起来的等级分 */
    elo: number;
    log: string[];
  }
  const stateFile = at('状态.json');
  const state: State = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { round: 0, version: 0, nodes: baseNodes, rejected: 0, elo: 0, log: [] };
  const versionFile = (v: number) => at('版本', `${String(v).padStart(4, '0')}.bin`);
  const curFile = at('正在调.bin');
  if (!existsSync(versionFile(0))) save(versionFile(0), new Float32Array(WEIGHT_SIZE));
  const cur = load(existsSync(curFile) ? curFile : versionFile(state.version));

  // ── 派活 ──
  const kids: ChildProcess[] = [];
  const waiting = new Map<number, { ok: (g: Game) => void; job: Job; kid: ChildProcess }>();
  const queue: { job: Job; ok: (g: Game) => void }[] = [];
  const idle: ChildProcess[] = [];
  let nextId = 0;
  const pump = () => {
    while (idle.length && queue.length) {
      const kid = idle.pop()!;
      const { job, ok } = queue.shift()!;
      waiting.set(job.id, { ok, job, kid });
      kid.send(job);
    }
  };
  const spawnKid = () => {
    const kid = fork(fileURLToPath(import.meta.url), [], { execArgv: ['--no-warnings'] });
    kids.push(kid);
    idle.push(kid);
    kid.on('message', (r: { id: number; game: Game }) => {
      const w = waiting.get(r.id)!;
      waiting.delete(r.id);
      idle.push(kid);
      w.ok(r.game);
      pump();
    });
    kid.on('exit', () => {
      kids.splice(kids.indexOf(kid), 1);
      const i = idle.indexOf(kid);
      if (i >= 0) idle.splice(i, 1);
      for (const [id, w] of waiting) {
        if (w.kid !== kid) continue;
        waiting.delete(id);
        queue.unshift(w);
      }
      spawnKid();
      pump();
    });
  };
  for (let i = 0; i < workers; i++) spawnKid();
  const run = (job: Omit<Job, 'id'>) =>
    new Promise<Game>((ok) => {
      queue.push({ job: { ...job, id: nextId++ }, ok });
      pump();
    });
  const randomOpening = (n: number) => {
    const out: number[] = [];
    while (out.length < n) {
      const c = (3 + Math.floor(Math.random() * 9)) * 15 + 3 + Math.floor(Math.random() * 9);
      if (!out.includes(c)) out.push(c);
    }
    return out;
  };

  const report = (now: string) => {
    writeFileSync(stateFile, JSON.stringify(state));
    writeFileSync(
      at('进度.md'),
      `# 反向五子棋引擎训练\n\n更新时间：${new Date().toLocaleString('zh-CN')}\n\n现在：${now}\n\n- 最好的一版：${state.version}（\`版本\\${String(state.version).padStart(4, '0')}.bin\`）\n- 量到第 ${state.version - (state.version % 5)} 版，比没调过的高约 ${Math.round(state.elo)} 等级分（每 5 版单独打一场，累加）\n- 每手看 ${state.nodes} 个局面，同时下 ${workers} 盘\n- 停：双击 \`停止.bat\`；接着跑：双击 \`开始.bat\`\n\n| 轮 | 黑胜/白胜/和 | 平均手数 | 误差 | 新版对旧版 | 结果 |\n|---:|---|---:|---:|---|---|\n${state.log.slice(-200).reverse().join('\n')}\n`,
    );
  };
  const quit = () => {
    save(curFile, cur);
    writeFileSync(stateFile, JSON.stringify(state));
    rmSync(lock, { force: true });
    for (const k of kids) {
      k.removeAllListeners('exit');
      k.kill();
    }
    console.log('已停止');
    process.exit(0);
  };
  for (const s of ['SIGINT', 'SIGBREAK', 'SIGHUP', 'SIGTERM'] as const) process.on(s, quit);
  setInterval(() => {
    if (!existsSync(at('停止.txt'))) return;
    rmSync(at('停止.txt'), { force: true });
    quit();
  }, 2000);

  // ── 调分数（Adam） ──
  const m1 = new Float64Array(WEIGHT_SIZE);
  const m2 = new Float64Array(WEIGHT_SIZE);
  let step = 0;
  const grad = new Float64Array(WEIGHT_SIZE);
  const LR = 0.1;
  const learn = (batch: { f: Int32Array; y: number }[]) => {
    grad.fill(0);
    for (const { f, y } of batch) {
      let v = 0;
      for (let i = 0; i < f.length; i++) v += cur[f[i]!]!;
      const d = (1 / (1 + Math.exp(-v / SCALE)) - y) / batch.length;
      for (let i = 0; i < f.length; i++) grad[f[i]!]! += d;
    }
    step++;
    const c1 = 1 - 0.9 ** step;
    const c2 = 1 - 0.999 ** step;
    for (let i = 0; i < WEIGHT_SIZE; i++) {
      const g = grad[i]!;
      if (g === 0 && m1[i] === 0) continue;
      m1[i] = 0.9 * m1[i]! + 0.1 * g;
      m2[i] = 0.999 * m2[i]! + 0.001 * g * g;
      cur[i]! -= (LR * m1[i]!) / c1 / (Math.sqrt(m2[i]! / c2) + 1e-7) + 1e-6 * cur[i]!;
    }
  };
  const replay = new ReverseBoard(expand(new Float32Array(WEIGHT_SIZE)));
  const samplesOf = (games: Game[]) => {
    const out: { f: Int32Array; y: number }[] = [];
    for (const g of games) {
      g.m.forEach((c, i) => {
        if (g.y[i]! >= 0) out.push({ f: replay.features((i % 2) as Side), y: g.y[i]! / 1000 });
        replay.place(c, (i % 2) as Side);
      });
      for (let i = g.m.length - 1; i >= 0; i--) replay.remove(g.m[i]!, (i % 2) as Side);
    }
    return out;
  };
  const shuffle = <T>(a: T[]) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  };
  const lossOf = (games: Game[]) => {
    let s = 0;
    const list = samplesOf(games);
    for (const { f, y } of list) {
      let v = 0;
      for (let i = 0; i < f.length; i++) v += cur[f[i]!]!;
      const p = Math.min(0.9999, Math.max(0.0001, 1 / (1 + Math.exp(-v / SCALE))));
      s -= y * Math.log(p) + (1 - y) * Math.log(1 - p);
    }
    return s / Math.max(1, list.length);
  };

  /** a 对 b 打 n 盘，同一个开局双方换先；返回 a 的得分率 */
  const match = async (a: string, b: string, n: number, title: string) => {
    let score = 0;
    let done = 0;
    await Promise.all(
      Array.from({ length: n / 2 }, () => randomOpening(4)).flatMap((opening) =>
        [0, 1].map(async (side) => {
          const g = await run({ black: side ? b : a, white: side ? a : b, nodes: state.nodes, opening, noise: 0 });
          score += g.w < 0 ? 0.5 : g.w === side ? 1 : 0;
          if (++done % 40 === 0) report(`${title} ${done}/${n}，得 ${score} 分`);
        }),
      ),
    );
    return score / n;
  };

  // ── 一轮一轮 ──
  const KEEP = 12;
  const GAMES = 800;
  console.log(`从第 ${state.version} 版开始，同时下 ${workers} 盘。停：在 ${dir} 里放一个 停止.txt`);
  while (true) {
    const round = state.round + 1;
    const best = versionFile(state.version);
    const file = at('对局', `${String(round).padStart(5, '0')}.jsonl`);
    // 接着跑时，这一轮已经下完的盘不重下
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const end = text.lastIndexOf('\n') + 1;
    if (end < text.length) writeFileSync(file, text.slice(0, end));
    const fresh: Game[] = text.slice(0, end).split('\n').filter(Boolean).map((l) => JSON.parse(l));
    let shown = 0;
    await Promise.all(
      Array.from({ length: Math.max(0, GAMES - fresh.length) }, async () => {
        const g = await run({ black: best, white: best, nodes: state.nodes, opening: randomOpening(2 + Math.floor(Math.random() * 6)), noise: 0.04 });
        appendFileSync(file, JSON.stringify(g) + '\n');
        fresh.push(g);
        if (Date.now() - shown > 30000) {
          shown = Date.now();
          report(`第 ${round} 轮，自己对弈 ${fresh.length}/${GAMES} 盘`);
        }
      }),
    );

    report(`第 ${round} 轮，调分数`);
    const files = readdirSync(at('对局')).filter((f) => f.endsWith('.jsonl')).sort();
    for (const f of files.slice(0, -KEEP)) rmSync(at('对局', f));
    const all = files.slice(-KEEP).flatMap((f) => readFileSync(at('对局', f), 'utf8').split('\n').filter(Boolean).map((l): Game => JSON.parse(l)));
    const held = fresh.slice(0, 60);
    const heldKeys = new Set(held.map((g) => g.m.join()));
    const pool = all.filter((g) => !heldKeys.has(g.m.join()));
    const passes = round <= 3 ? 6 : 3;
    for (let p = 0; p < passes; p++) {
      shuffle(pool);
      for (let i = 0; i < pool.length; i += 150) {
        const s = shuffle(samplesOf(pool.slice(i, i + 150)));
        for (let k = 0; k + 128 <= s.length; k += 256) learn(s.slice(k, k + 256));
        await new Promise((ok) => setImmediate(ok));
      }
    }
    save(curFile, cur);
    const loss = lossOf(held);

    // 新旧对打：同一个开局双方换先
    const trialFile = at(`对打用-${round}.bin`);
    save(trialFile, cur);
    const rate = await match(trialFile, best, 400, `第 ${round} 轮，新旧对打`);
    rmSync(trialFile, { force: true });
    const pass = rate >= 0.53;
    if (pass) {
      state.version++;
      state.rejected = 0;
      save(versionFile(state.version), cur);
      if (state.version % 5 === 0) {
        const r = await match(versionFile(state.version), versionFile(state.version - 5), 400, `第 ${state.version} 版对第 ${state.version - 5} 版`);
        state.elo += -400 * Math.log10(1 / Math.min(0.99, Math.max(0.01, r)) - 1);
      }
    } else if (++state.rejected >= 4) {
      // 几轮都没进步：每手多算一点，棋的质量高了再调
      state.nodes = Math.min(20000, Math.round(state.nodes * 1.5));
      state.rejected = 0;
    }
    state.round = round;
    const count = (w: number) => fresh.filter((g) => g.w === w).length;
    const plies = fresh.reduce((s, g) => s + g.m.length, 0) / fresh.length;
    state.log.push(`| ${round} | ${count(0)}/${count(1)}/${count(-1)} | ${plies.toFixed(0)} | ${loss.toFixed(4)} | ${(rate * 100).toFixed(0)}% | ${pass ? `换上第 ${state.version} 版` : '没换'} |`);
    report('准备下一轮');
    console.log(state.log.at(-1));
  }
}
