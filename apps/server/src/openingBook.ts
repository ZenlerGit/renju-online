import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { checkOpeningBook, editBookPoint, parseOpeningBook, type OpeningBook, type OpeningBookFile, type OpeningGrade } from '@renju/core';
import { currentSite } from './site.ts';

/**
 * 开局库：网页（GET /api/opening-book）、机器人开局、棋谱学习目录都用这一份。
 * 文件在数据目录，由后台「开局」页传；没传过或读不到就不用书。
 */
let bookFile = '';

interface Loaded {
  file: OpeningBookFile;
  body: string;
  etag: string;
}
let loaded: Loaded | null | undefined;
/** 开局库文件存在哪（数据目录，部署不覆盖） */
export function setOpeningBookFile(path: string): void {
  bookFile = path;
  loaded = undefined;
}
let parsed: { from: Loaded; grades: readonly OpeningGrade[]; book: OpeningBook } | null = null;

function use(body: string): Loaded {
  const file = JSON.parse(body) as OpeningBookFile;
  return (loaded = { file, body, etag: `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"` });
}

export function openingBookFile(): Loaded | null {
  if (loaded !== undefined) return loaded;
  if (!existsSync(bookFile)) return (loaded = null);
  try {
    return use(readFileSync(bookFile, 'utf8'));
  } catch (e) {
    console.warn(`开局库读不到（${bookFile}）`, e);
    return (loaded = null);
  }
}

export function openingBook(): OpeningBook | null {
  const from = openingBookFile();
  if (!from) return null;
  const grades = currentSite().openingGrades;
  if (parsed?.from !== from || parsed.grades !== grades) parsed = { from, grades, book: parseOpeningBook(from.file, grades) };
  return parsed.book;
}

function save(file: OpeningBookFile): void {
  const body = JSON.stringify(file);
  writeFileSync(`${bookFile}.tmp`, body);
  renameSync(`${bookFile}.tmp`, bookFile);
  use(body);
}

/** 换成传上来的一份；返回哪里不对，空的就是换好了 */
export function replaceOpeningBook(raw: unknown): string[] {
  const errors = checkOpeningBook(raw);
  if (!errors.length) {
    const { v, source, grades, openings } = raw as OpeningBookFile;
    save({ v, source, ...(grades ? { grades } : {}), openings });
  }
  return errors;
}

/** 改一个打点；grade 是 null 就删掉。返回哪里不对，空串就是改好了 */
export function changeBookPoint(raw: unknown): string {
  const b = (raw ?? {}) as Record<string, unknown>;
  const int = (n: unknown, lo: number, hi: number): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  const now = openingBookFile();
  if (!now) return '没有开局库';
  if (typeof b.code !== 'string' || typeof b.name !== 'string' || !int(b.x, -14, 14) || !int(b.y, -14, 14)) return '打点不对';
  const { openingGrades } = currentSite();
  if (b.grade !== null && (!openingGrades.some((g) => g.key === b.grade) || !int(b.rank, 1, 99))) return '结论或第几打不对';
  const set = b.grade === null ? null : { rank: b.rank as number, grade: b.grade as string, uncertain: b.uncertain === true, prime: b.prime === true };
  const next = editBookPoint(now.file, b.code, b.name, b.x, b.y, set, openingGrades);
  if (!next) return '没有这个白 4，或者那里已经有子';
  save(next);
  return '';
}
