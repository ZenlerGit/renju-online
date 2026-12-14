import type { Stone } from './board.ts';

export interface BalancedOpening {
  id: string;
  name: string;
  /** 3–5 手，黑先交替；坐标为棋盘上的实际坐标。 */
  stones: { x: number; y: number; stone: Stone }[];
  /** 引擎估算的黑方胜率，0–1。 */
  blackWinrate: number;
  engine: string;
  createdAt: number;
}
