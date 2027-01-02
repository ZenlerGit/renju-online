import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import { BOARD_SIZE, bookCodeOf, KIFU_ROOT, KifuTree, packBook, parseOpeningBook, STANDARD_OPENING_LABELS, toCoord, VERDICT_MARK, type Opening, type OpeningPatternStone, type Point } from '@renju/core';
import { checkPack } from '@renju/core/learn';
import { fail } from './pack.ts';

/**
 * 把本机「全谱」整合好的开局导出成学习包：npm run learn:book -- <全谱文件夹> <输出文件夹> 花月 浦月
 * 名字写「预告」就把一个「通」的白 4 都没有的开局全放进「开局-预告.zip」，只有结论。
 * 只读：数据库用 immutable 方式打开，前后看一眼文件有没有变，变了就说明整合脚本正在写，这次不算。
 * 只导出「整合报告/一打汇总.md」里写「通」的白 4。黑只留算好的那一手，另外引擎算过能赢的点标「也行」；
 * 白留谱里写过的全部防点，强的在前。谱里标了强防的点标「强」、骗招标「骗」（全谱的 data/tips.json 和谱里的「强」字）。
 * 谱的作者写的批注跟着局面带上，只留有中文的行，对局记录的抬头（对手、文件名、日期、比分、规则）和留了联系方式的行去掉；谱名、作者名不带。
 * 站内开局知识库（漱星阁）里有、还没算通的白 4 和黑 5 也放进去，黑 5 写上结论「胜 / 平 / 负」，后面的变化以后再补。
 */

const [root, outDir, ...names] = process.argv.slice(2);
if (!root || !outDir || !names.length) fail('用法：npm run learn:book -- <全谱文件夹> <输出文件夹> 花月 浦月 …');

const { keyAll, unpackRow, F } = await import(pathToFileURL(join(root, 'opdb.mjs')).href);
const cellOf = (c: string) => (BOARD_SIZE - +c.slice(1)) * BOARD_SIZE + c.charCodeAt(0) - 65;
const split = (s: string): number[] => (s.match(/[A-O]\d+/g) ?? []).map(cellOf);
const pointOf = (c: number): Point => ({ x: c % BOARD_SIZE, y: Math.floor(c / BOARD_SIZE) });

/** 对局记录的抬头 */
const HEADER = /File:|Date:|^5A:|RIF rule|Timing:|Game won by|<Renju Board|\b[01]\s*[-:]\s*[01]\b|__|Chmp|^[+-]?\d+$|^\W*$/i;
/** 留了联系方式的行（QQ、微信、群号） */
const CONTACT = /QQ|微信|wechat|群号|联系|\d{5,}/i;
/** 一个局面上各份谱的批注，合成一条；空的就是没有能用的 */
function noteOf(rows: readonly { t: string }[]): string {
  const lines = rows.flatMap((r) => r.t.replace(/\x08/g, '\n').split('\n')).map((l) => l.trim()).filter((l) => /[\u4e00-\u9fff]/.test(l) && !HEADER.test(l) && !CONTACT.test(l));
  return [...new Set(lines)].join('\n').slice(0, 600);
}

/** 全谱整理出的强防、骗招：局面 → 种类和原注 */
const tips = new Map<string, { kind: string; t: string[] }[]>();
for (const x of JSON.parse(readFileSync(join(root, 'data/tips.json'), 'utf8')) as { kind: string; m: string; t: string[] }[]) {
  const k = String(keyAll(split(x.m)).k);
  tips.set(k, [...(tips.get(k) ?? []), x]);
}

const kb = parseOpeningBook(JSON.parse(readFileSync(resolve(process.env.RENJU_CONTENT ?? fileURLToPath(new URL('../../../renju-content', import.meta.url)), 'opening-book/sxg-v1.json'), 'utf8')));

/** 保持前两手不动的翻转：直指左右翻，斜指沿斜线翻 */
const FLIPS: ((p: Point) => Point)[] = [(p) => p, (p) => ({ x: 14 - p.x, y: p.y }), (p) => ({ x: 14 - p.y, y: 14 - p.x })];

/** 库里的朝向 → 站内的朝向（前三手和站内开局名称里的一样） */
function turnFor(name: string, pattern: readonly OpeningPatternStone[], first: readonly number[]): (p: Point) => Point {
  const want = pattern.slice(0, 3).map(([x, y]) => toCoord({ x: 7 + x, y: 7 + y })).join();
  const hit = FLIPS.find((f) => first.slice(0, 3).map((c) => toCoord(f(pointOf(c)))).join() === want);
  if (!hit) fail(`「${name}」的朝向对不上`);
  return hit;
}

/** 知识库里的白 4、黑 5 接进来。前三手对称的开局有两种朝向，跟算好的那一支一致 */
function addVerdicts(tree: KifuTree, label: (typeof STANDARD_OPENING_LABELS)[number], known: ReadonlySet<string>) {
  const o = kb.openings.find((x) => x.code === bookCodeOf(label.id));
  if (!o) fail(`知识库里没有「${label.name}」`);
  const at3 = label.pattern.slice(0, 3).map(([x, y]) => ({ x: 7 + x, y: 7 + y }));
  const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
  const turns = FLIPS.map((f) => (x: number, y: number) => f({ x: 7 + x, y: 7 + y })).filter((f) => o.stones.every(([x, y], i) => same(f(x, y), at3[i]!)));
  if (!turns.length) fail(`知识库里「${label.name}」的朝向对不上`);
  let top = KIFU_ROOT;
  for (const p of at3) top = tree.moveAt(top, p) >= 0 ? tree.moveAt(top, p) : tree.addMove(top, p);
  for (const v of o.variants) {
    const has = (f: (typeof turns)[number]) => tree.moveAt(top, f(...v.w4));
    const done = turns.filter((f) => has(f) >= 0);
    const five = (f: (typeof turns)[number]) => v.points.some((p) => tree.moveAt(has(f), f(p.x, p.y)) >= 0);
    if (known.has(v.name) && !done.length) fail(`${v.name} 的白 4 和知识库对不上`);
    const turn = done.find(five) ?? done[0] ?? turns[0]!;
    const w4 = done.length ? has(turn) : tree.addMove(top, turn(...v.w4));
    tree.setBoardText(w4, v.name);
    for (const c of tree.moveChildren(w4)) tree.setBoardText(c, VERDICT_MARK.win);
    for (const p of v.points) {
      const q = turn(p.x, p.y);
      if (p.verdict !== 'unknown' && tree.moveAt(w4, q) < 0) tree.setBoardText(tree.addMove(w4, q), VERDICT_MARK[p.verdict]);
    }
  }
}

/** 切段，放进 files，返回这个开局的条目 */
function pack(tree: KifuTree, cuts: ReadonlySet<number>, label: (typeof STANDARD_OPENING_LABELS)[number], files: Record<string, Uint8Array>, soon: boolean): Opening {
  const segs: Opening['segs'] = [KIFU_ROOT, ...cuts].map((n) => {
    const { bytes, nodes } = packBook(tree, n, { cuts });
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    files[`book/${id}.bin`] = gzipSync(bytes, { level: 9 });
    return { at: tree.moveKey(n), file: id, nodes };
  });
  const cover = label.pattern.slice(0, 3).map(([x, y]) => toCoord({ x: 7 + x, y: 7 + y }).toLowerCase()).join('');
  return { kind: 'opening', id: `o-${label.id}`, title: label.name, cover, side: 'black', ...(soon ? { soon } : {}), segs, source: [{ from: 'own', name: '全谱整合', use: 'ok' }] };
}

function write(name: string, items: Opening[], files: Record<string, Uint8Array>) {
  const pack = { format: 'renju-learn', version: 1, items };
  const bad = checkPack(pack);
  const errors = bad.error ?? bad.items.flatMap((i) => i.errors).join('；');
  if (errors) fail(`包不合格：${errors}`);
  files['pack.json'] = strToU8(JSON.stringify(pack));
  const out = join(outDir!, `开局-${name}.zip`);
  writeFileSync(out, zipSync(files, { level: 0 }));
  const sizes = Object.entries(files).filter(([f]) => f.startsWith('book/')).map(([, b]) => b.length);
  console.log(`好了：${out}　${items.length} 个开局，${sizes.length} 段，一共 ${(sizes.reduce((a, b) => a + b, 0) / 1024).toFixed(0)} KB，最大一段 ${(Math.max(...sizes) / 1024).toFixed(0)} KB`);
}

const report = readFileSync(join(root, '整合报告/一打汇总.md'), 'utf8').split('\n').map((l) => l.split('|').map((x) => x.trim()));
/** 这个开局里「通」的白 4：[, 开局, 白 4, 第几打, 手顺, 结果] */
const doneOf = (name: string) => report.filter((c) => c[1] === name && c[5]?.startsWith('通'));

for (const name of names) {
  if (name === '预告') {
    const files: Record<string, Uint8Array> = {};
    const items = STANDARD_OPENING_LABELS.filter((x) => !doneOf(x.name).length).map((label) => {
      const tree = new KifuTree();
      addVerdicts(tree, label, new Set());
      return pack(tree, new Set(), label, files, true);
    });
    write(name, items, files);
    continue;
  }
  const label = STANDARD_OPENING_LABELS.find((x) => x.name === name);
  if (!label) fail(`站内没有「${name}」这个开局`);
  const file = join(root, 'data/开局', `${name}.db`);
  if (!existsSync(file)) fail(`没有 ${name} 的整合库：${file}`);
  const mark = () => [file, `${file}-wal`].map((f) => (existsSync(f) ? `${statSync(f).size}/${statSync(f).mtimeMs}` : '0')).join();
  const before = mark();
  if (existsSync(`${file}-wal`) && statSync(`${file}-wal`).size) fail(`${name} 正在整合，等它跑完再导出`);
  const done = doneOf(name);
  if (!done.length) fail(`${name} 还没有「通」的白 4`);

  const url = pathToFileURL(file);
  url.searchParams.set('immutable', '1');
  const db = new DatabaseSync(url, { readOnly: true });
  const pos = db.prepare('SELECT v FROM pos WHERE k = ?');
  const res = db.prepare('SELECT s, n, mv, src FROM res WHERE k = ?');
  const notes = db.prepare('SELECT t FROM note WHERE k = ?');
  /** 批注写上；返回谱里给这一手的标记（骗 / 强） */
  const say = (node: number, cells: readonly number[]): string => {
    const k = keyAll(cells).k;
    const tip = tips.get(String(k)) ?? [];
    const t = noteOf([...(notes.all(k) as { t: string }[]), ...tip.flatMap((x) => x.t.map((t) => ({ t })))]);
    if (t) tree.setComment(node, t);
    return tip.some((x) => x.kind === '骗') ? '骗' : tip.length ? '强' : '';
  };

  const tree = new KifuTree();
  const cuts = new Set<number>();
  const starts = done.map((c) => split(c[4]!));
  const turn = turnFor(name, label.pattern, starts[0]!);

  for (const [k, cells] of starts.entries()) {
    let at = KIFU_ROOT;
    for (const [i, c] of cells.entries()) {
      const p = turn(pointOf(c));
      const old = tree.moveAt(at, p);
      at = old >= 0 ? old : tree.addMove(at, p);
      if (old < 0) say(at, cells.slice(0, i + 1));
      if (i === 3) tree.setBoardText(at, done[k]![2]!);
    }
    // 每种白 6 往下各自去重：换次序走成同一个局面的，后来的只写一个点，走到那里会自动接回先写的那处
    const grow = (here: readonly number[], node: number, seen: Set<string>) => {
      const K = keyAll(here);
      const r = res.get(K.k) as { s: number; n: number; mv: number | null; src: string } | undefined;
      const row = pos.get(K.k) as { v: Uint8Array } | undefined;
      if (r?.src === 'e' || !row) return;
      const moves = unpackRow(row.v) as { c: number; f: number }[];
      const back = (c: number) => K.back(c)[0] as number;
      const kids: { c: number; text: string; end?: boolean }[] = [];
      if (here.length % 2 === 0) {
        const best = r?.mv ?? moves.find((m) => (m.f & 3) === F.WIN)?.c;
        if (best === undefined || best === null) return;
        kids.push({ c: back(best), text: '' });
        for (const m of moves) {
          const c = back(m.c);
          if ((m.f & 3) !== F.WIN || m.c === best || here.includes(c)) continue;
          const after = res.get(keyAll([...here, c]).k) as { s: number } | undefined;
          if (after?.s === 1) kids.push({ c, text: '也行', end: true });
        }
      } else {
        const strong = [...moves].sort((a, b) => Number(!!(b.f & F.STRONG)) - Number(!!(a.f & F.STRONG)));
        for (const m of strong) kids.push({ c: back(m.c), text: m.f & F.TRAP ? '骗' : m.f & F.STRONG ? '强' : '' });
      }
      for (const m of kids) {
        if (here.includes(m.c)) continue;
        const p = turn(pointOf(m.c));
        if (tree.moveAt(node, p) >= 0) continue;
        const next = [...here, m.c];
        const child = tree.addMove(node, p);
        const mark = say(child, next);
        if (m.text || mark) tree.setBoardText(child, mark === '骗' ? mark : m.text || mark);
        if (m.end) continue;
        const same = (odd: number) => next.filter((_, i) => i % 2 === odd).sort((a, b) => a - b).join();
        const id = `${same(0)}|${same(1)}`;
        const mine = here.length === 5 ? new Set<string>() : seen;
        if (mine.has(id)) continue;
        mine.add(id);
        const size = tree.size;
        grow(next, child, mine);
        if (here.length === 5 && tree.size - size >= 300) cuts.add(child);
      }
    };
    const size = tree.size;
    grow(cells, at, new Set());
    console.log(`${name} ${done[k]![2]}（${k + 1}/${starts.length}）：${tree.size - size} 个局面`);
  }
  db.close();
  if (mark() !== before) fail(`${name} 导出的时候库变了，这次不算，等整合跑完再来`);

  addVerdicts(tree, label, new Set(done.map((c) => c[2]!)));
  const files: Record<string, Uint8Array> = {};
  write(name, [pack(tree, cuts, label, files, false)], files);
}
