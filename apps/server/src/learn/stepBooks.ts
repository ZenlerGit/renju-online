import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { cellToPoint, lockKeyOf, NO_REPLY, packStep, pointToCell, readStep, stepKey, StepFlag, toCoord, type ShelfOpening, type ShelfState, type StepBookRow, type StepMove, type StepState } from '@renju/core';

/**
 * 一步一问的谱库：数据目录 learn/step/<开局>.<时间>.db，一个开局一份，只读。
 *   meta book：{ title, stones 前三手, made 导出时间, entries 每个白 4 的打点 }
 *   mask：编号 → 从哪几个 entries 走得到（十六进制的位）
 *   pos：局面键 → mask 编号、防点（packStep 的格式）    note：局面键 → 注释
 * 能不能问，看局面是从哪几个打点走到的，里面有一个开放的就给；换次序也绕不过锁。
 */

interface Entry {
  w4: string;
  rank: number;
  cells: number[];
  state: StepState;
  left: number;
}

interface Book {
  title: string;
  stones: number[];
  made: number;
  entries: Entry[];
  ids: string[];
  masks: bigint[];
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
    if (cells.length % 2 === 0) return null;
    const mine = gates.some((g) => g.state === 'lock') ? new Set(unlocked()) : null;
    const open = (g: Gate) => g.state === 'open' || (g.state === 'lock' && !!g.lock && !!mine?.has(g.lock));
    const here = stepKey(cells);
    if (cells.length === b.stones.length) {
      const root = stepKey(b.stones);
      if (root.key !== here.key) return null;
      const moves = b.entries.flatMap((e, i): StepMove[] => {
        const g = gates[i]!;
        if (g.state === 'hide' || e.state === 'none') return [];
        const locked = g.state === 'lock' && !open(g);
        return [{ at: e.cells[3]!, reply: locked ? NO_REPLY : e.cells[4]!, flags: locked ? StepFlag.Locked : (g.state === 'soon' ? StepFlag.Soon : 0) | (e.state === 'author' ? StepFlag.Unproven : e.state === 'gap' ? StepFlag.Gap : 0), left: locked || !e.left ? 0 : e.left + 1 }];
      });
      return { moves: readStep(packStep(moves, root.turns), here.turn), note: '' };
    }
    const row = b.pos.get(here.key) as { m: number; v: Uint8Array } | undefined;
    if (!row) return null;
    const mask = b.masks[row.m] ?? 0n;
    if (!gates.some((g, i) => (mask >> BigInt(i)) & 1n && open(g))) return 'lock';
    const notes = [cells.slice(0, -1), cells].map((c, i) => (b.note.get(i ? here.key : stepKey(c).key) as { t: string } | undefined)?.t ?? '');
    return { moves: readStep(row.v, here.turn), note: notes.filter(Boolean).join('\n') };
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
    const masks: bigint[] = [];
    for (const r of db.prepare('SELECT id, v FROM mask').all() as { id: number; v: string }[]) masks[r.id] = BigInt(`0x${r.v}`);
    const pos = db.prepare('SELECT m, v FROM pos WHERE k=?');
    return { title, stones, made, entries, ids: entries.map((e) => `${title}/${e.w4}/${toCoord(cellToPoint(e.cells[4]!))}`), masks, pos, note: db.prepare('SELECT t FROM note WHERE k=?'), db, file, bytes: statSync(file).size };
  } catch (e) {
    db.close();
    throw e;
  }
}
