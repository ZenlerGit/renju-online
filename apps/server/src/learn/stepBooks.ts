import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { type BookVerdict, cellToPoint, lockKeyOf, pointToCell, stepBack, stepKey, StepMark, stepTurns, toCoord, type ShelfExtra, type ShelfOpening, type ShelfState, type StepBookRow, type StepCount, type StepMove, type StepState } from '@renju/core';
import { posReader, type PosRow } from './stepFile.ts';

/**
 * 一步一问的谱库：数据目录 learn/step/<开局>.<时间>.db，一个开局一份，只读。
 *   meta book：{ title, stones 前三手, made 导出时间, entries 每个白 4 的打点, count 收了多少（可以没有） }
 *   blk：局面键 → 结论（0 不知道、1 黑胜、2 白胜）、该走的一手（225 没有）、谱里的下一手（每个 2 字节：点、标记，研究多的在前），压缩成块，存法见 stepFile.ts
 *   note：局面键 → 注释
 * 黑白两边的点都在里面。能不能问，看盘面上有哪些打点的五个子、哪些白 4 的四个子，它们开没开放；换次序也绕不过锁。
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
  count?: StepCount;
  /** 每个打点谱里写的胜败，用到时才查 */
  verdicts?: BookVerdict[];
  ids: string[];
  /** 每个打点的五个子在 8 个方向上的位置 */
  turned: number[][][];
  pos: (key: bigint) => PosRow | undefined;
  note: StatementSync;
  db: DatabaseSync;
  file: string;
  bytes: number;
  /** 每个白 4：四个子在 8 个方向上的位置 */
  fours: number[][][];
  /** 按发布的目录算好的状态，目录换了重算 */
  gate?: { shelf: ShelfOpening; gates: Gates };
}

/** 一个白 4 或者打点给不给看；key 是目录里的键 */
interface Gate {
  state: ShelfState;
  lock: string | null;
  key: string;
}

/** 给不给看：谱库里每个打点、目录里有而谱库没编号的打点、每个白 4；whole 是目录里没列的白 4 */
interface Gates {
  points: Gate[];
  more: (Gate & { turned: number[][] })[];
  fours: Gate[];
  whole: boolean;
}
const HIDE: Gate = { state: 'hide', lock: null, key: '' };

/** 盘面上摆着哪几个的子：turned 是每个在 8 个方向上的位置，和 list 一一对应 */
function on(turned: number[][][], list: Gate[], cells: readonly number[]): Gate[] {
  const stone = new Map(cells.map((c, i) => [c, i % 2]));
  return list.filter((_, i) => turned[i]!.some((t) => t.every((c, k) => stone.get(c) === k % 2)));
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

  /** 每个开局的白 4 和打点，目录拿去补上骨架里没有的 */
  extras(): ShelfExtra[] {
    return [...this.books.values()].map((b) => {
      const verdicts = (b.verdicts ??= b.entries.map((e) => {
        const mark = this.row(b, e.cells.slice(0, 4)).get(e.cells[4]!);
        return mark === StepMark.Win ? 'win' : mark === StepMark.Lose || mark === StepMark.Strong ? 'lose' : 'unknown';
      }));
      const fours = new Map<string, ShelfExtra['fours'][number]>();
      b.entries.forEach((e, i) => {
        const f = fours.get(e.w4) ?? { at: cellToPoint(e.cells[3]!), points: [] };
        fours.set(e.w4, f);
        f.points.push({ at: cellToPoint(e.cells[4]!), rank: e.rank, verdict: verdicts[i]! });
      });
      return { stones: b.stones.map(cellToPoint), fours: [...fours.values()] };
    });
  }

  /** 目录里这个开局的哪些打点能点进去：有谱库就都能，谱里没有后续的由玩家那边算 */
  points(o: ShelfOpening): string[] {
    return this.books.has(o.title) ? o.fours.flatMap((f) => f.points.flatMap((p) => (p.state === 'open' || p.state === 'lock' ? [p.key] : []))) : [];
  }

  count(title: string): StepCount | undefined {
    return this.books.get(title)?.count;
  }

  /** 按棋谱学习的目录问一步。unlocked 要用到时才查 */
  ask(o: ShelfOpening, cells: readonly number[], unlocked: () => readonly string[]): StepAnswer {
    const b = this.books.get(o.title);
    return b ? this.answer(b, this.shelfGates(b, o), cells, unlocked) : null;
  }

  /** 按新手必学里的打点问一步；打点在目录里锁着、敬请期待的，这里也一样。不在新手必学里的当没有 */
  askStarter(title: string, o: ShelfOpening | undefined, cells: readonly number[], picks: ReadonlySet<string>, unlocked: () => readonly string[]): StepAnswer {
    const b = this.books.get(title);
    if (!b) return null;
    const shelf = o && this.shelfGates(b, o).points;
    const points = b.ids.map((id, i): Gate => {
      const g = shelf?.[i] ?? HIDE;
      return !picks.has(id) ? HIDE : g.state === 'hide' ? { ...g, state: 'open' } : g;
    });
    const got = this.answer(b, { points, more: [], fours: b.fours.map(() => HIDE), whole: false }, cells, unlocked);
    return got === 'lock' && on(b.turned, points, cells).every((g) => g.state === 'hide') ? null : got;
  }

  /** 谱里这个局面的下一手：点 → 标记；没写标记的、标了胜的，走完那个局面有结论就照结论 */
  private row(b: Book, cells: readonly number[]): Map<number, number> {
    const { key, turns } = stepKey(cells);
    const row = b.pos(key);
    const marks = new Map<number, number>();
    if (!row) return marks;
    const win = cells.length % 2 ? 2 : 1;
    const add = (cell: number, mark: number) => {
      for (const at of stepBack(cell, turns)) if (!cells.includes(at) && !marks.has(at)) marks.set(at, mark);
    };
    for (let i = 2; i < row.length; i += 2) add(row[i]!, row[i + 1]!);
    for (const [at, m] of marks) {
      if (m === StepMark.Open) marks.set(at, StepMark.None);
      if (m !== StepMark.None && m !== StepMark.Win) continue;
      const s = b.pos(stepKey([...cells, at]).key)?.[0];
      if (s) marks.set(at, s === win ? StepMark.Win : StepMark.Lose);
    }
    if (row[1] !== 225 && row[0]) add(row[1]!, row[0] === win ? StepMark.Win : StepMark.Lose);
    return marks;
  }

  private answer(b: Book, gates: Gates, cells: readonly number[], unlocked: () => readonly string[]): StepAnswer {
    const mine = [...gates.points, ...gates.more, ...gates.fours].some((g) => g.state === 'lock') ? new Set(unlocked()) : null;
    const open = (g: Gate) => g.state === 'open' || (g.state === 'lock' && !!g.lock && !!mine?.has(g.lock));
    if (cells.length < 5) {
      if (!on([stepTurns(b.stones)], [HIDE], cells).length) return null;
      const marks = this.start(b, gates, open, cells, on(b.fours, gates.fours, cells));
      return marks.size ? { moves: [...marks].map(([at, mark]) => ({ at, mark })), note: '' } : null;
    }
    // 走在开放的打点里就给；不在列出来的打点里，看白 4 开没开放
    const points = [...on(b.turned, gates.points, cells), ...on(gates.more.map((g) => g.turned), gates.more, cells)];
    if (!points.some(open)) {
      const fours = on(b.fours, gates.fours, cells);
      if (points.length) return 'lock';
      if (fours.length ? !fours.some(open) : !gates.whole) return fours.length ? 'lock' : null;
    }
    const marks = this.row(b, cells);
    if (!marks.size) return null;
    const note = (b.note.get(stepKey(cells).key) as { t: string } | undefined)?.t ?? '';
    return { moves: [...marks].map(([at, mark]) => ({ at, mark })), note };
  }

  /** 前三手、前四手：列出来的白 4 和打点按各自给不给看标，其余的照谱标 */
  private start(b: Book, gates: Gates, open: (g: Gate) => boolean, cells: readonly number[], fours: Gate[]): Map<number, number> {
    const n = cells.length;
    const book = this.row(b, cells);
    const moves = new Map<number, number>();
    const hidden = new Set<number>();
    // 黑 1 黑 3、白 2 白 4 可以换着看：对称的白 4，两边的打点都标
    const fits = (t: number[]) => cells.every((c, k) => c === t[k] || (k % 2 === 0 ? c === t[2 - k] : n === 4 && c === t[4 - k]));
    b.entries.forEach((e, i) => {
      const g = gates.points[i]!;
      for (const t of b.turned[i]!) {
        const at = t[n]!;
        if (!fits(t)) continue;
        if (g.state === 'hide') {
          hidden.add(at);
          continue;
        }
        const plain = book.get(at) ?? StepMark.None;
        const mark = g.state === 'soon' ? (n === 4 ? StepMark.Soon : plain) : !open(g) ? StepMark.Locked : n === 4 && e.state !== 'none' ? StepMark.Rank + e.rank : plain;
        // 白 4 只要有一个打点能进就不锁
        const had = moves.get(at);
        moves.set(at, had === undefined || had === StepMark.Locked ? mark : had);
      }
    });
    // 谱库没编号的打点：开放的照谱标，锁着的、敬请期待的标出来，隐藏的不给
    if (n === 4)
      for (const g of gates.more)
        for (const t of g.turned) {
          if (open(g) || !fits(t) || moves.has(t[4]!)) continue;
          if (g.state === 'hide') hidden.add(t[4]!);
          else moves.set(t[4]!, g.state === 'lock' ? StepMark.Locked : StepMark.Soon);
        }
    if (n === 4 && fours.length ? fours.some(open) : gates.whole) for (const [at, mark] of book) if (!moves.has(at) && !hidden.has(at)) moves.set(at, mark);
    return moves;
  }

  /** 每个打点、每个白 4 在目录里的状态；目录里找不到就当隐藏 */
  private shelfGates(b: Book, o: ShelfOpening): Gates {
    if (b.gate?.shelf !== o) {
      const at = new Map<bigint, Gate>();
      const mine = new Set(b.entries.map((e) => stepKey(e.cells).key));
      const more: Gates['more'] = [];
      for (const f of o.fours) {
        const four = [...o.stones, f.at].map(pointToCell);
        at.set(stepKey(four).key, { state: f.state, lock: lockKeyOf(o, f), key: f.key });
        for (const p of f.points) {
          const cells = [...four, pointToCell(p.at)];
          const { key } = stepKey(cells);
          const g: Gate = { state: p.state, lock: lockKeyOf(o, f, p), key: p.key };
          at.set(key, g);
          if (!mine.has(key)) more.push({ ...g, turned: stepTurns(cells) });
        }
      }
      b.gate = { shelf: o, gates: { points: b.entries.map((e) => at.get(stepKey(e.cells).key) ?? HIDE), more, fours: b.fours.map((t) => at.get(stepKey(t[0]!).key) ?? HIDE), whole: o.state === 'open' } };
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
    const { title, stones, made, entries, count } = JSON.parse(meta.v) as Pick<Book, 'title' | 'stones' | 'made' | 'entries' | 'count'>;
    const states: StepState[] = ['ok', 'author', 'gap', 'none'];
    if (!TITLE.test(title) || stones.length !== 3 || !entries.length || !entries.every((e) => e.cells.length === 5 && e.cells.every((c) => c >= 0 && c < 225) && states.includes(e.state))) throw new Error('格式不对');
    const pos = posReader(db);
    return { title, stones, made, entries, ...(count ? { count } : {}), ids: entries.map((e) => `${title}/${e.w4}/${toCoord(cellToPoint(e.cells[4]!))}`), turned: entries.map((e) => stepTurns(e.cells)), fours: [...new Map(entries.map((e) => [stepKey(e.cells.slice(0, 4)).key, stepTurns(e.cells.slice(0, 4))])).values()], pos, note: db.prepare('SELECT t FROM note WHERE k=?'), db, file, bytes: statSync(file).size };
  } catch (e) {
    db.close();
    throw e;
  }
}
