import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOpeningBook, type OpeningBook } from '@renju/core';

/** 漱星阁开局知识库（和网页懒加载的是同一份文件），机器人开局按书走用。读不到就不用书。 */
const FILE = process.env.OPENING_BOOK_FILE ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '../../web/public/opening-book/sxg-v1.json');

let book: OpeningBook | null | undefined;

export function openingBook(): OpeningBook | null {
  if (book !== undefined) return book;
  try {
    book = parseOpeningBook(JSON.parse(readFileSync(FILE, 'utf8')));
  } catch (e) {
    console.warn(`开局知识库读不到（${FILE}），机器人开局不按书走`, e);
    book = null;
  }
  return book;
}
