import type { DatabaseSync } from 'node:sqlite';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * 谱库文件里局面的存法：表 blk，按局面键从小到大装成块，一块正好装满数据库的一页（4 KB，六百个局面上下），查一次只读一页；k 是块里第一个键。
 * 一块依次是：
 *   2 字节 这块有几个局面 n；1 字节 键的低位数 w；2 字节 高位段几个字节
 *   高位段：每个键减去 k 再去掉低 w 位，第 i 个键在第（高位 + i）个比特写 1
 *   低位段：每个键的低 w 位，挨着放
 *   剩下的压缩过：n 个「几个下一手」、n 个结论、n 个该走的一手、所有下一手的点、所有下一手的标记
 */

/** 一页放得下的一块最多几个字节 */
const PAGE = 4050;
/** 一块最多几个局面 */
const MOST = 4096;
const HEAD = 5;
/** 一块里键的跨度不超过这个，减完都是准确的整数 */
const SPAN = 2 ** 52;

/** 一个局面：结论、该走的一手（225 没有）、下一手（每个 2 字节：点、标记） */
export type PosRow = Uint8Array;

export function createPos(db: DatabaseSync): void {
  db.exec('CREATE TABLE blk(k INTEGER PRIMARY KEY, v BLOB)');
}

/** 写进去；rows 要按键从小到大，返回写了几个 */
export function writePos(db: DatabaseSync, rows: Iterable<readonly [bigint, PosRow]>): number {
  const put = db.prepare('INSERT INTO blk VALUES(?,?)');
  let first = 0n, last = -1n, total = 0;
  let offs: number[] = [], vals: PosRow[] = [];
  /** 一块大概装得下几个，跟着上一块调 */
  let fit = 500;
  /** 攒着的写出一块，装不下的留着 */
  const flush = () => {
    let n = Math.min(fit, offs.length), v = pack(offs.slice(0, n), vals.slice(0, n));
    while (v.length > PAGE && n > 1) {
      n = Math.max(1, Math.min(n - 1, Math.floor((n * PAGE * 0.985) / v.length)));
      v = pack(offs.slice(0, n), vals.slice(0, n));
    }
    if (n < offs.length || n === fit) fit = Math.min(MOST, Math.max(1, Math.floor((n * PAGE * 0.985) / v.length)));
    put.run(first, v);
    total += n;
    const base = offs[n];
    vals = vals.slice(n);
    offs = offs.slice(n);
    if (base === undefined) return;
    first += BigInt(base);
    offs = offs.map((x) => x - base);
  };
  for (const [k, v] of rows) {
    if (k <= last || v.length < 2 || v.length % 2) throw new Error(`局面 ${k} 顺序不对或者内容不对`);
    last = k;
    while (offs.length && (offs.length >= fit || Number(k - first) >= SPAN)) flush();
    if (!offs.length) first = k;
    offs.push(Number(k - first));
    vals.push(v);
  }
  while (offs.length) flush();
  return total;
}

function pack(offs: readonly number[], vals: readonly PosRow[]): Uint8Array {
  const n = offs.length;
  const top = offs[n - 1]!;
  const w = Math.max(0, Math.floor(Math.log2(Math.max(1, top / n))));
  const unit = 2 ** w;
  const highs = Buffer.alloc((Math.floor(top / unit) + n + 7) >> 3);
  const lows = Buffer.alloc((n * w + 7) >> 3);
  const moves = vals.reduce((a, v) => a + (v.length - 2) / 2, 0);
  const cols = Buffer.alloc(n * 3 + moves * 2);
  let m = n * 3;
  for (let i = 0; i < n; i++) {
    const h = Math.floor(offs[i]! / unit) + i;
    highs[h >> 3]! |= 1 << (h & 7);
    let low = offs[i]! % unit;
    for (let bit = i * w, left = w; left > 0; ) {
      const take = Math.min(8 - (bit & 7), left);
      const part = low % 2 ** take;
      lows[bit >> 3]! |= part << (bit & 7);
      low = (low - part) / 2 ** take;
      bit += take;
      left -= take;
    }
    const v = vals[i]!;
    cols[i] = (v.length - 2) / 2;
    cols[n + i] = v[0]!;
    cols[n * 2 + i] = v[1]!;
    for (let j = 2; j < v.length; j += 2, m++) {
      cols[m] = v[j]!;
      cols[m + moves] = v[j + 1]!;
    }
  }
  const head = Buffer.alloc(HEAD);
  head.writeUInt16LE(n, 0);
  head[2] = w;
  head.writeUInt16LE(highs.length, 3);
  return Buffer.concat([head, highs, lows, deflateRawSync(cols, { level: 9 })]);
}

interface Block {
  n: number;
  w: number;
  highs: Buffer;
  lows: Buffer;
  packed: Buffer;
}

function parse(v: Uint8Array): Block {
  const b = Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  const n = b.readUInt16LE(0), w = b[2]!, low = HEAD + b.readUInt16LE(3), end = low + ((n * w + 7) >> 3);
  return { n, w, highs: b.subarray(HEAD, low), lows: b.subarray(low, end), packed: b.subarray(end) };
}

function lowOf({ w, lows }: Block, i: number): number {
  let out = 0;
  for (let bit = i * w, got = 0; got < w; ) {
    const take = Math.min(8 - (bit & 7), w - got);
    out += ((lows[bit >> 3]! >> (bit & 7)) & ((1 << take) - 1)) * 2 ** got;
    bit += take;
    got += take;
  }
  return out;
}

/** 每个键的高位，依次给出 [第几个, 高位]，give 返回 true 就停 */
function eachHigh({ n, highs }: Block, give: (i: number, high: number) => boolean | void): void {
  for (let at = 0, i = 0; i < n; at++) {
    const byte = highs[at]!;
    for (let bit = 0; byte >> bit; bit++) if ((byte >> bit) & 1) {
      if (give(i, at * 8 + bit - i)) return;
      i++;
    }
  }
}

function rowAt(cols: Buffer, n: number, i: number, from: number): PosRow {
  const moves = (cols.length - n * 3) / 2, count = cols[i]!, v = new Uint8Array(2 + count * 2);
  v[0] = cols[n + i]!;
  v[1] = cols[n * 2 + i]!;
  for (let j = 0, m = n * 3 + from; j < count; j++, m++) {
    v[2 + j * 2] = cols[m]!;
    v[3 + j * 2] = cols[m + moves]!;
  }
  return v;
}

/** 按局面键查一个局面，没有就是 undefined */
export function posReader(db: DatabaseSync): (key: bigint) => PosRow | undefined {
  const find = db.prepare('SELECT k,v FROM blk WHERE k<=? ORDER BY k DESC LIMIT 1');
  find.setReadBigInts(true);
  return (key) => {
    const r = find.get(key) as { k: bigint; v: Uint8Array } | undefined;
    if (!r) return undefined;
    const b = parse(r.v), off = Number(key - r.k), unit = 2 ** b.w, high = Math.floor(off / unit), low = off % unit;
    let hit = -1;
    eachHigh(b, (i, h) => {
      if (h === high && lowOf(b, i) === low) hit = i;
      return hit >= 0 || h > high;
    });
    if (hit < 0) return undefined;
    const cols = inflateRawSync(b.packed);
    let from = 0;
    for (let i = 0; i < hit; i++) from += cols[i]!;
    return rowAt(cols, b.n, hit, from);
  };
}

/** 从头到尾读出所有局面，键从小到大 */
export function* readPos(db: DatabaseSync): Generator<[bigint, PosRow]> {
  const all = db.prepare('SELECT k,v FROM blk ORDER BY k');
  all.setReadBigInts(true);
  for (const r of all.iterate() as Iterable<{ k: bigint; v: Uint8Array }>) {
    const b = parse(r.v), cols = inflateRawSync(b.packed), offs: number[] = [];
    eachHigh(b, (i, h) => void offs.push(h * 2 ** b.w + lowOf(b, i)));
    let from = 0;
    for (let i = 0; i < b.n; i++) {
      yield [r.k + BigInt(offs[i]!), rowAt(cols, b.n, i, from)];
      from += cols[i]!;
    }
  }
}

/** 只读键：从 lo 到 hi（不含 hi），从小到大 */
export function* readKeys(db: DatabaseSync, lo: bigint, hi: bigint): Generator<bigint> {
  const some = db.prepare('SELECT k,v FROM blk WHERE k>=coalesce((SELECT max(k) FROM blk WHERE k<=?),0) AND k<? ORDER BY k');
  some.setReadBigInts(true);
  for (const r of some.iterate(lo, hi) as Iterable<{ k: bigint; v: Uint8Array }>) {
    const b = parse(r.v), keys: bigint[] = [];
    eachHigh(b, (i, h) => void keys.push(r.k + BigInt(h * 2 ** b.w + lowOf(b, i))));
    for (const k of keys) if (k >= lo && k < hi) yield k;
  }
}
