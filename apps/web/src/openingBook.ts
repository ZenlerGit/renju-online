import { parseOpeningBook, type OpeningBook } from '@renju/core';

let loading: Promise<OpeningBook | null> | null = null;

/** 漱星阁开局知识库：第一次要用时才下载（约 45 KB），之后用同一份。下载失败下次再试。 */
export function loadOpeningBook(): Promise<OpeningBook | null> {
  loading ??= fetch('/opening-book/sxg-v1.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then(parseOpeningBook)
    .catch(() => {
      loading = null;
      return null;
    });
  return loading;
}
