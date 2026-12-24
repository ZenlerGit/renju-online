import { describe, expect, it } from 'vitest';
import { checkFunPosition, columnName, funCode, funJudge, funSolved, parseFunCode, parsePositionCode } from '../src/index.ts';

describe('趣味 VCF 局面代码', () => {
  it('带宽高，列过了 z 接 aa；读出来再写回去一样', () => {
    expect([0, 25, 26, 39].map(columnName)).toEqual(['A', 'Z', 'AA', 'AN']);
    const code = '40x13;b:a1z13aa2;w:an13';
    const pos = parseFunCode(code)!;
    expect(pos.size).toEqual({ w: 40, h: 13 });
    expect(pos.black).toEqual([{ x: 0, y: 12 }, { x: 25, y: 0 }, { x: 26, y: 11 }]);
    expect(pos.white).toEqual([{ x: 39, y: 0 }]);
    expect(funCode(pos)).toBe(code);
    expect(parseFunCode(' 40×13； b：a1 z13,aa2；w：an13 ')).toEqual(pos);
  });

  it('没写大小、太大太小、出界、重复都不认；15 路的代码不认带大小的', () => {
    for (const t of ['b:a1;w:b1', '41x10;b:a1;w:', '4x10;b:a1;w:', '10x10;b:k1;w:', '10x10;b:a11;w:', '10x10;b:a0;w:', '10x10;b:a1;w:a1']) expect(parseFunCode(t)).toBeNull();
    expect(parsePositionCode('24x13;b:h8;w:i9')).toBeNull();
  });
});

describe('趣味 VCF 判题', () => {
  it('棋盘边就是边：同样的四，靠短边时少一个成五点', () => {
    const low = parseFunCode('20x6;b:a1a2a3;w:')!;
    expect(funJudge(low, 'renju', 'black').reply({ x: 0, y: 2 }, 'black')).toMatchObject({ block: { x: 0, y: 1 }, attackerWon: false });
    const up = parseFunCode('20x6;b:a2a3a4;w:')!;
    expect(funJudge(up, 'renju', 'black').reply({ x: 0, y: 1 }, 'black').attackerWon).toBe(true);
    expect(funJudge(low, 'renju', 'black').board.isEmpty(0, 6)).toBe(false);
  });

  it('大棋盘上照样判禁手，接着双方下过的子往后判', () => {
    const at = (w: number) => {
      const j = funJudge(parseFunCode(`${w}x8;b:aa3ab3ac4ac5;w:a1`)!, 'renju', 'black');
      return j.rule.forbidden(j.board, 28, 5, 'black');
    };
    expect(at(30)).toBe('double-three');
    expect(at(29)).toBeNull();
    const cross = parseFunCode('30x12;b:x5y5z6z7;w:a1')!;
    const j2 = funJudge(cross, 'renju', 'black');
    expect(j2.rule.forbidden(j2.board, 25, 7, 'black')).toBe('double-three');
    expect(funJudge(cross, 'renju', 'black', [{ x: 25, y: 7 }, { x: 0, y: 0 }]).board.at(0, 0)).toBe('white');
  });

  it('空局面、已有连五不能发布', () => {
    expect(checkFunPosition(parseFunCode('20x20;b:;w:')!, 'renju', 'black')).toBeTruthy();
    expect(checkFunPosition(parseFunCode('20x20;b:p1q1r1s1t1;w:')!, 'renju', 'black')).toContain('连五');
    expect(checkFunPosition(parseFunCode('20x20;b:q1r1s1t1;w:')!, 'renju', 'black')).toBeNull();
  });

  it('自己摆的几手：每手冲四、对方挡在该挡的点、最后挡不住才算解对', () => {
    // 横着三颗（左边被白挡住）和竖着三颗，交点在 h8
    const pos = parseFunCode('20x20;b:e8f8g8h5h6h7;w:d8a1')!;
    const at = (x: number, row: number) => ({ x, y: 20 - row });
    expect(funSolved(pos, 'freestyle', 'black', [])).toBe(false);
    expect(funSolved(pos, 'freestyle', 'black', [at(7, 8)])).toBe(true);
    expect(funSolved(pos, 'renju', 'black', [at(7, 8)])).toBe(false);
    expect(funSolved(pos, 'freestyle', 'black', [at(8, 8), at(7, 8)])).toBe(false);
    expect(funSolved(pos, 'freestyle', 'black', [at(8, 8), at(0, 5), at(7, 8)])).toBe(false);
    expect(funSolved(pos, 'freestyle', 'black', [at(15, 15)])).toBe(false);
  });
});
