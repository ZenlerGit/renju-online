import { parseFunCode, parsePositionCode, vcfJudgeOf, type PuzzleRule, type Stone } from '@renju/core';
import { solveFun } from './fun/maker.ts';

export interface VcfQuery {
  code: string;
  rule: PuzzleRule;
  side: Stone;
}

/** 找一条连续冲四的杀法，回先手方依次下的点；没有就回 null */
addEventListener('message', (e: MessageEvent<VcfQuery>) => {
  const { code, rule, side } = e.data;
  const fun = parseFunCode(code);
  postMessage(fun ? (solveFun(fun)?.filter((_, i) => i % 2 === 0) ?? null) : vcfJudgeOf(parsePositionCode(code)!, rule).prove(side));
});
