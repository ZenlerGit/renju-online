import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { cellToPoint, lockKeyOf, pointToCell, stepBack, stepKey, StepMark, stepTurns, toCoord, type ShelfOpening, type ShelfState, type StepBookRow, type StepMove, type StepState } from '@renju/core';

/**
 * 一步一问的谱库：数据目录 learn/step/<开局>.<时间>.db，一个开局一份，只读。
 *   meta book：{ title, stones 前三手, made 导出时间, entries 每个白 4 的打点 }
 *   pos：局面键 → 结论（0 不知道、1 黑胜、2 白胜）、该走的一手（225 没有）、谱里的下一手（每个 2 字节：点、标记，研究多的在前）
 *   note：局面键 → 注释
 * 黑白两边的点都在里面。能不能问，看盘面上有没有哪个开放的打点的五个子；换次序也绕不过锁。
 */

interface Entry {
  w4: string;
  rank: number;
  cells: number[];
  state: StepState;
}

interface Book {
  title: string;
  stones: number[];
  made: number;
  entries: Entry[];
  ids: string[];
  /** 每个打点的五个子在 8 个方向上的位置 */
  turned: number[][][];
  pos: StatementSync;
  note: StatementSync;
  db: DatabaseSync;
  file: string;
  bytes: number;
  /** 按发布的目录算好的每个打点的状态，目录换了重算 */
  gate?: { shelf: ShelfOpening; gates: Gate[] };
}

/** 一个打点给不给看；key 是目录里的键 */
interface Gate {
  state: ShelfState;
  lock: string | null;
  key: string;
}

export type StepAnswer = { moves: StepMove[]; note: string } | 'lock' | null;

const TITLE = /^[一-龥]{2,4}$/;

export class StepBooks {
  private readonly dir: string;
  private readonly books = new Map<string, Book>();

  constructor(dir: string) {
    this.dir = dir;
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.db')).sort()) {
      try {
        this.use(open(join(dir, f)));
      } catch (e) {
        console.warn(`[learn] 打不开谱库 ${f}：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  close(): void {
    for (const b of this.books.values()) b.db.close();
    this.books.clear();
  }

  /** 换上这一份，同一个开局原来那份删掉 */
  private use(b: Book): void {
    const old = this.books.get(b.title);
    this.books.set(b.title, b);
    if (!old) return;
    old.db.close();
    rmSync(old.file, { force: true });
  }

  rows(): StepBookRow[] {
    return [...this.books.values()].map((b) => ({
      title: b.title,
      stones: b.stones.map(cellToPoint),
      made: b.made,
      bytes: b.bytes,
      entries: b.entries.map((e, i) => ({ id: b.ids[i]!, w4: e.w4, rank: e.rank, at4: cellToPoint(e.cells[3]!), at5: cellToPoint(e.cells[4]!), state: e.state })),
    }));
  }

  /** 目录里这个开局的哪些打点有谱库、给玩家看 */
  points(o: ShelfOpening): string[] {
    const b = this.books.get(o.title);
    return b ? this.shelfGates(b, o).flatMap((g, i) => (b.entries[i]!.state !== 'none' && (g.state === 'open' || g.state === 'lock') ? [g.key] : [])) : [];
  }

  /** 按棋谱学习的目录问一步。unlocked 要用到时才查 */
  ask(o: ShelfOpening, cells: readonly number[], unlocked: () => readonly string[]): StepAnswer {
    const b = this.books.get(o.title);
    return b ? this.answer(b, this.shelfGates(b, o), cells, unlocked) : null;
  }

  /** 按新手必学挑的打点问一步 */
  askStarter(title: string, cells: readonly number[], picks: ReadonlySet<string>): StepAnswer {
    const b = this.books.get(title);
    if (!b) return null;
    const got = this.answer(b, b.ids.map((id) => ({ state: picks.has(id) ? 'open' : 'hide', lock: null, key: '' })), cells, () => []);
    return got === 'lock' ? null : got;
  }

  private answer(b: Book, gates: readonly Gate[], cells: readonly number[], unlocked: () => readonly string[]): StepAnswer {
    const mine = gates.some((g) => g.state === 'lock') ? new Set(unlocked()) : null;
    const open = (g: Gate) => g.state === 'open' || (g.state === 'lock' && !!g.lock && !!mine?.has(g.lock));
    if (cells.length < 5) return this.start(b, gates, open, cells);
    const stone = new Map(cells.map((c, i) => [c, i % 2]));
    const on = b.turned.map((turns) => turns.some((t) => t.every((c, i) => stone.get(c) === i % 2)));
    if (!on.includes(true)) return null;
    if (!gates.some((g, i) => on[i] && b.entries[i]!.state !== 'none' && open(g))) return 'lock';
    const { key, turns } = stepKey(cells);
    const row = (b.pos.get(key) as { v: Uint8Array } | undefined)?.v;
    if (!row) return null;
    const win = cells.length % 2 ? 2 : 1;
    const marks = new Map<number, number>();
    for (let i = 2; i < row.length; i += 2) for (const at of stepBack(row[i]!, turns)) if (!stone.has(at)) marks.set(at, row[i + 1]!);
    // 谱里没写胜败的，看走完那个局面算过没有
    for (const [at, m] of marks) {
      if (m !== StepMark.None) continue;
      const s = (b.pos.get(stepKey([...cells, at]).key) as { v: Uint8Array } | undefined)?.v[0];
      if (s) marks.set(at, s === win ? StepMark.Win : StepMark.Lose);
    }
    if (row[1] !== 225 && row[0]) for (const at of stepBack(row[1]!, turns)) if (!stone.has(at) && !marks.has(at)) marks.set(at, row[0] === win ? StepMark.Win : StepMark.Lose);
    const note = (b.note.get(key) as { t: string } | undefined)?.t ?? '';
    return { moves: [...marks].map(([at, mark]) => ({ at, mark })), note };
  }

  /** 白 4 和黑 5 的打点：按哪些打点给看来列 */
  private start(b: Book, gates: readonly Gate[], open: (g: Gate) => boolean, cells: readonly number[]): StepAnswer {
    const n = cells.length;
    const moves = new Map<number, number>();
    b.entries.forEach((e, i) => {
      const g = gates[i]!;
      if (g.state === 'hide' || e.state === 'none') return;
      for (const t of b.turned[i]!) {
        if (!cells.every((c, k) => c === t[k] || (k % 2 === 0 && n > 2 && c === t[2 - k]))) continue;
        const mark = g.state === 'soon' ? (n === 4 ? StepMark.Soon : StepMark.None) : !open(g) ? StepMark.Locked : n === 4 ? StepMark.Rank + e.rank : StepMark.None;
        // 白 4 只要有一个打点能进就不锁
        const had = moves.get(t[n]!);
        moves.set(t[n]!, had === undefined || had === StepMark.Locked ? mark : had);
      }
    });
    return moves.size ? { moves: [...moves].map(([at, mark]) => ({ at, mark })), note: '' } : null;
  }

  /** 每个打点在目录里的状态；目录里找不到就当隐藏 */
  private shelfGates(b: Book, o: ShelfOpening): Gate[] {
    if (b.gate?.shelf !== o) {
      const at = new Map<bigint, Gate>();
      for (const f of o.fours) for (const p of f.points) at.set(stepKey([...o.stones, f.at, p.at].map(pointToCell)).key, { state: p.state, lock: lockKeyOf(o, f, p), key: p.key });
      b.gate = { shelf: o, gates: b.entries.map((e) => at.get(stepKey(e.cells).key) ?? { state: 'hide', lock: null, key: '' }) };
    }
    return b.gate.gates;
  }

  // ---------- 上传：一块一块接在临时文件后面，断了接着传；传全、查过才换上 ----------

  private part(id: string): string {
    return join(this.dir, '上传中', `${id}.part`);
  }

  /** 已经收到多少字节 */
  async received(id: string): Promise<number> {
    return stat(this.part(id)).then((s) => s.size, () => 0);
  }

  /** 收一块，返回一共收到多少；at 和已经收到的接不上就不收，让对方从返回的位置接着传 */
  private writing = new Set<string>();
  async receive(id: string, at: number, bytes: Uint8Array): Promise<number> {
    const have = await this.received(id);
    if (have !== at || this.writing.has(id)) return have;
    this.writing.add(id);
    try {
      await mkdir(join(this.dir, '上传中'), { recursive: true });
      await appendFile(this.part(id), bytes);
    } finally {
      this.writing.delete(id);
    }
    return this.received(id);
  }

  /** 传全了：查一遍再换上。有问题抛出原因，线上用的那份不动 */
  async finish(id: string, size: number): Promise<string> {
    const part = this.part(id);
    if ((await this.received(id)) !== size) throw new Error('文件没有传全，再传一次接着传');
    let book: Book | null = null;
    try {
      const bad = await checkFile(part);
      if (bad) throw new Error(bad);
      book = open(part);
    } catch (e) {
      await rm(part, { force: true });
      throw new Error(`谱库文件读不出来：${e instanceof Error ? e.message : String(e)}`);
    }
    const { title } = book;
    book.db.close();
    const file = join(this.dir, `${title}.${Date.now()}.db`);
    await rename(part, file);
    this.use(open(file));
    return title;
  }
}

/** 整个文件查一遍有没有坏；大文件要查几秒，放在另一个线程，不挡对局 */
function checkFile(file: string): Promise<string> {
  const code = "const{parentPort:p,workerData:f}=require('node:worker_threads');const{DatabaseSync:D}=require('node:sqlite');let r;try{const d=new D(f,{readOnly:true});r=Object.values(d.prepare('PRAGMA quick_check(1)').get())[0];d.close();r=r==='ok'?'':'文件坏了'}catch(e){r=String(e.message)}p.postMessage(r)";
  return new Promise((ok, no) => {
    const w = new Worker(code, { eval: true, workerData: file, execArgv: ['--no-warnings'] });
    w.once('message', ok);
    w.once('error', no);
  });
}

function open(file: string): Book {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const meta = db.prepare("SELECT v FROM meta WHERE k='book'").get() as { v: string };
    const { title, stones, made, entries } = JSON.parse(meta.v) as Pick<Book, 'title' | 'stones' | 'made' | 'entries'>;
    const states: StepState[] = ['ok', 'author', 'gap', 'none'];
    if (!TITLE.test(title) || stones.length !== 3 || !entries.length || !entries.every((e) => e.cells.length === 5 && e.cells.every((c) => c >= 0 && c < 225) && states.includes(e.state))) throw new Error('格式不对');
    const pos = db.prepare('SELECT v FROM pos WHERE k=?');
    return { title, stones, made, entries, ids: entries.map((e) => `${title}/${e.w4}/${toCoord(cellToPoint(e.cells[4]!))}`), turned: entries.map((e) => stepTurns(e.cells)), pos, note: db.prepare('SELECT t FROM note WHERE k=?'), db, file, bytes: statSync(file).size };
  } catch (e) {
    db.close();
    throw e;
  }
}
