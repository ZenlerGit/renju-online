import type { BoardSize, Point } from '@renju/core';
import { makeFun } from './maker.ts';

/** 出题线程：一直算到页面把它关掉 */
addEventListener('message', (e: MessageEvent<{ size: BoardSize; points: Point[] }>) => {
  makeFun(e.data.size, e.data.points, (b) => postMessage(b), () => false);
});
