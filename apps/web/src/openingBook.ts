import { parseOpeningBook, type OpeningBook } from '@renju/core';

let loading: Promise<OpeningBook | null> | null = null;
let loadingImgs: Promise<Record<string, string> | null> | null = null;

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

/** 漱星阁原书图索引（code:variant → webp 文件名）：首次打开角标详情时加载 */
export function loadOpeningBookImages(): Promise<Record<string, string> | null> {
  loadingImgs ??= fetch('/opening-book/imgs/manifest.json')
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, string>>) : Promise.reject(new Error(String(r.status)))))
    .catch(() => {
      loadingImgs = null;
      return null;
    });
  return loadingImgs;
}
