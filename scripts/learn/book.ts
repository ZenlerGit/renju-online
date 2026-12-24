import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import { BOARD_SIZE, KIFU_ROOT, KifuTree, packBook, STANDARD_OPENING_LABELS, toCoord, type Opening, type OpeningPatternStone, type Point } from '@renju/core';
import { checkPack } from '@renju/core/learn';
import { fail } from './pack.ts';

/**
 * 把本机「全谱」整合好的开局导出成学习包：npm run learn:book -- <全谱文件夹> <输出文件夹> 花月 浦月
 * 只读：数据库用 immutable 方式打开，前后看一眼文件有没有变，变了就说明整合脚本正在写，这次不算。
 * 只导出「整合报告/一打汇总.md」里写「通」的白 4。黑只留算好的那一手，另外引擎算过能赢的点标「也行」；
 * 白留谱里写过的全部防点，强的在前，骗招标「骗」。谱名、作者、批注都不带。
 */

const [root, outDir, ...names] = process.argv.slice(2);
if (!root || !outDir || !names.length) fail('用法：npm run learn:book -- <全谱文件夹> <输出文件夹> 花月 浦月 …');

const { keyAll, unpackRow, F } = await import(pathToFileURL(join(root, 'opdb.mjs')).href);
const cellOf = (c: string) => (BOARD_SIZE - +c.slice(1)) * BOARD_SIZE + c.charCodeAt(0) - 65;
const split = (s: string): number[] => (s.match(/[A-O]\d+/g) ?? []).map(cellOf);
const pointOf = (c: number): Point => ({ x: c % BOARD_SIZE, y: Math.floor(c / BOARD_SIZE) });

/** 保持前两手不动的翻转：直指左右翻，斜指沿斜线翻 */
const FLIPS: ((p: Point) => Point)[] = [(p) => p, (p) => ({ x: 14 - p.x, y: p.y }), (p) => ({ x: 14 - p.y, y: 14 - p.x })];

/** 库里的朝向 → 站内的朝向（前三手和站内开局名称里的一样） */
function turnFor(name: string, pattern: readonly OpeningPatternStone[], first: readonly number[]): (p: Point) => Point {
  const want = pattern.slice(0, 3).map(([x, y]) => toCoord({ x: 7 + x, y: 7 + y })).join();
  const hit = FLIPS.find((f) => first.slice(0, 3).map((c) => toCoord(f(pointOf(c)))).join() === want);
  if (!hit) fail(`「${name}」的朝向对不上`);
  return hit;
}

for (const name of names) {
  const label = STANDARD_OPENING_LABELS.find((x) => x.name === name);
  if (!label) fail(`站内没有「${name}」这个开局`);
  const file = join(root, 'data/开局', `${name}.db`);
  if (!existsSync(file)) fail(`没有 ${name} 的整合库：${file}`);
  const mark = () => [file, `${file}-wal`].map((f) => (existsSync(f) ? `${statSync(f).size}/${statSync(f).mtimeMs}` : '0')).join();
  const before = mark();
  if (existsSync(`${file}-wal`) && statSync(`${file}-wal`).size) fail(`${name} 正在整合，等它跑完再导出`);
  const report = readFileSync(join(root, '整合报告/一打汇总.md'), 'utf8');
  const done = report.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((c) => c[1] === name && c[5]?.startsWith('通'));
  if (!done.length) fail(`${name} 还没有「通」的白 4`);

  const url = pathToFileURL(file);
  url.searchParams.set('immutable', '1');
  const db = new DatabaseSync(url, { readOnly: true });
  const pos = db.prepare('SELECT v FROM pos WHERE k = ?');
  const res = db.prepare('SELECT s, n, mv, src FROM res WHERE k = ?');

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
        for (const m of strong) kids.push({ c: back(m.c), text: m.f & F.TRAP ? '骗' : '' });
      }
      for (const m of kids) {
        if (here.includes(m.c)) continue;
        const p = turn(pointOf(m.c));
        if (tree.moveAt(node, p) >= 0) continue;
        const next = [...here, m.c];
        const child = tree.addMove(node, p);
        if (m.text) tree.setBoardText(child, m.text);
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

  const files: Record<string, Uint8Array> = {};
  const segs: Opening['segs'] = [KIFU_ROOT, ...cuts].map((n) => {
    const { bytes, nodes } = packBook(tree, n, { cuts });
    const gz = gzipSync(bytes, { level: 9 });
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    files[`book/${id}.bin`] = gz;
    return { at: tree.moveKey(n), file: id, nodes };
  });
  const id = `o-${label.id}`;
  const pack = { format: 'renju-learn', version: 1, items: [{ kind: 'opening', id, title: name, cover: starts[0]!.slice(0, 3).map((c) => toCoord(turn(pointOf(c))).toLowerCase()).join(''), side: 'black', segs, source: [{ from: 'own', name: '全谱整合', use: 'ok' }] } satisfies Opening] };
  const bad = checkPack(pack);
  if (bad.error || bad.items[0]!.errors.length) fail(`包不合格：${bad.error ?? bad.items[0]!.errors.join('；')}`);
  files['pack.json'] = strToU8(JSON.stringify(pack));
  const out = join(outDir, `开局-${name}.zip`);
  writeFileSync(out, zipSync(files, { level: 0 }));
  const sizes = Object.entries(files).filter(([f]) => f.startsWith('book/')).map(([, b]) => b.length);
  console.log(`好了：${out}　${done.length} 个白 4，${segs.length} 段，一共 ${(sizes.reduce((a, b) => a + b, 0) / 1024).toFixed(0)} KB，最大一段 ${(Math.max(...sizes) / 1024).toFixed(0)} KB`);
}
