import { movesFromString, parseFunCode } from '@renju/core';

/**
 * 首页配图里的小棋盘（胡桃木底、金线、米白和琥珀子、最后一手红圈）：
 * 按局面代码摆子，只画棋子周围最少 7 路的一块；带棋盘大小的代码（趣味 VCF）不标最后一手。代码读不出来就画空棋盘。
 */
export function HomeBoard({ code, size }: { code: string; size: number }) {
  const fun = parseFunCode(code);
  let moves: { x: number; y: number }[] = [];
  try {
    moves = fun ? [...fun.black, ...fun.white] : movesFromString(code);
  } catch {
    moves = [];
  }
  const xs = moves.map((m) => m.x);
  const ys = moves.map((m) => m.y);
  const n = Math.max(7, (moves.length ? Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) : 0) + 3);
  const cx = moves.length ? (Math.max(...xs) + Math.min(...xs)) / 2 : 7;
  const cy = moves.length ? (Math.max(...ys) + Math.min(...ys)) / 2 : 7;
  const x0 = Math.round(cx - (n - 1) / 2);
  const y0 = Math.round(cy - (n - 1) / 2);
  const m = 8;
  const st = 84 / (n - 1);
  const lines = Array.from({ length: n }, (_, i) => m + i * st);
  const last = moves[moves.length - 1];
  return (
    <svg class="home-board" viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      <rect width="100" height="100" rx="12" fill="#1C1B19" />
      <rect x="4" y="4" width="92" height="92" rx="9" fill="#5C3A1E" />
      <path d={lines.map((v) => `M${m} ${v}H${100 - m}M${v} ${m}V${100 - m}`).join('')} fill="none" stroke="#C9A46A" stroke-width="0.8" />
      {moves.map((p, i) => (
        <circle key={i} cx={m + (p.x - x0) * st} cy={m + (p.y - y0) * st} r={st * 0.44} fill={(fun ? i < fun.black.length : i % 2 === 0) ? '#FBF8F1' : '#F2B84B'} />
      ))}
      {last && !fun ? <circle cx={m + (last.x - x0) * st} cy={m + (last.y - y0) * st} r={st * 0.66} fill="none" stroke="#FF6B4F" stroke-width="1.8" /> : null}
    </svg>
  );
}
