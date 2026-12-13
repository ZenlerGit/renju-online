import { describe, expect, it } from 'vitest';
import { Board, getRule, parseCoord } from '../src/index.ts';

const renju = getRule('renju');

function setup(black: string[], white: string[] = []): Board {
  const b = new Board();
  for (const c of black) {
    const p = parseCoord(c)!;
    b.place(p.x, p.y, 'black');
  }
  for (const c of white) {
    const p = parseCoord(c)!;
    b.place(p.x, p.y, 'white');
  }
  return b;
}

function forbiddenAt(coord: string, black: string[], white: string[] = []) {
  const p = parseCoord(coord)!;
  return renju.forbidden(setup(black, white), p.x, p.y, 'black');
}

describe('renju forbidden moves (black)', () => {
  it('double three', () => {
    expect(forbiddenAt('h8', ['f8', 'g8', 'h6', 'h7'])).toBe('double-three');
  });

  it('split three counts as a three', () => {
    // E8 _ G8 H8：补 F8 成活四
    expect(forbiddenAt('h8', ['e8', 'g8', 'h6', 'h7'])).toBe('double-three');
  });

  it('a three blocked on one side is not a live three', () => {
    expect(forbiddenAt('h8', ['f8', 'g8', 'h6', 'h7'], ['e8'])).toBeNull();
  });

  it('double four', () => {
    expect(forbiddenAt('h8', ['e8', 'f8', 'g8', 'h5', 'h6', 'h7'])).toBe('double-four');
  });

  it('double four on one line: ●_●●●_●', () => {
    expect(forbiddenAt('h8', ['e8', 'g8', 'i8', 'k8'])).toBe('double-four');
  });

  it('four-three is allowed', () => {
    expect(forbiddenAt('h8', ['e8', 'f8', 'g8', 'h6', 'h7'])).toBeNull();
  });

  it('overline', () => {
    expect(forbiddenAt('h8', ['e8', 'f8', 'g8', 'i8', 'j8'])).toBe('overline');
  });

  it('exactly five wins even if it also forms a double four', () => {
    expect(forbiddenAt('h8', ['d8', 'e8', 'f8', 'g8', 'h5', 'h6', 'h7'])).toBeNull();
  });

  it('false three: the only point completing the straight four is itself forbidden', () => {
    const column = ['i5', 'i6', 'i7', 'i9', 'i10', 'i11']; // I8 对黑棋是长连禁手
    // 横向 F8 G8 H8 左边被 D8 白子挡住，只能靠 I8 做活四，而 I8 是禁手 → 假三，只剩竖向一个三
    expect(forbiddenAt('h8', ['f8', 'g8', 'h6', 'h7', ...column], ['d8'])).toBeNull();
    // 去掉 D8 白子：可以下 E8 做成活四，横向是真三 → 三三
    expect(forbiddenAt('h8', ['f8', 'g8', 'h6', 'h7', ...column])).toBe('double-three');
  });

  it('white has no forbidden moves and wins with five or more', () => {
    const b = setup([], ['e8', 'f8', 'g8', 'i8', 'j8']);
    expect(renju.forbidden(b, 7, 7, 'white')).toBeNull();
    b.place(7, 7, 'white');
    expect(renju.isWin(b, 7, 7, 'white')).toBe(true);
  });

  it('black overline is not a win', () => {
    const b = setup(['e8', 'f8', 'g8', 'i8', 'j8']);
    b.place(7, 7, 'black');
    expect(renju.isWin(b, 7, 7, 'black')).toBe(false);
  });

  it('double three with a diagonal', () => {
    expect(forbiddenAt('h8', ['f6', 'g7', 'h9', 'h10'])).toBe('double-three');
  });

  it('checking every empty point is fast enough for live hints', () => {
    const b = setup(
      ['h8', 'i9', 'g9', 'j10', 'f8', 'h10', 'k7', 'e9', 'g11', 'j6', 'l8', 'f12'],
      ['i8', 'g8', 'h9', 'j9', 'h11', 'i10', 'k9', 'f10', 'e7', 'l10', 'g6'],
    );
    const t0 = performance.now();
    let n = 0;
    for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++) if (b.isEmpty(x, y) && renju.forbidden(b, x, y, 'black')) n++;
    expect(performance.now() - t0).toBeLessThan(300);
    expect(n).toBeGreaterThanOrEqual(0);
  });

  it('does not modify the board', () => {
    const b = setup(['f8', 'g8', 'h6', 'h7']);
    renju.forbidden(b, 7, 7, 'black');
    expect(b.count()).toBe(4);
    expect(b.isEmpty(7, 7)).toBe(true);
  });
});

describe('renju game', () => {
  it('black loses on a forbidden move and the result says which kind', async () => {
    const { applyAction, createGame, currentTurn, defaultConfig } = await import('../src/index.ts');
    let s = createGame({ ...defaultConfig(), rule: 'renju' }, [['b'], ['w']]);
    for (const c of ['g8', 'a1', 'f8', 'a2', 'h7', 'a3', 'h6', 'a4', 'h8']) {
      const p = parseCoord(c)!;
      s = applyAction(s, { type: 'move', by: currentTurn(s)!.userId, x: p.x, y: p.y, at: 0 });
    }
    expect(s.result).toEqual({ kind: 'win', winner: 1, reason: 'forbidden', forbidden: 'double-three' });
  });
});
