import { type Point, type Stone, parseCoord } from '../board.ts';
import { parsePositionCode } from '../customPuzzle.ts';
import { movesFromString } from '../record.ts';
import type { Ask, Beat } from './schema.ts';

/** 把学习包里的一句句讲解摆成局面。播放器和上传检查用同一份，检查过的就一定放得出来。 */

export interface LearnStone extends Point {
  stone: Stone;
}

export const learnPoints = (s = ''): Point[] => movesFromString(s);

/** 局面：有先后手顺的按手顺排，最后一颗就是最后一手 */
export function learnStones(pos: string): LearnStone[] {
  if (!pos.startsWith('b:')) return movesFromString(pos).map((p, i) => ({ ...p, stone: i % 2 ? 'white' : 'black' }));
  const p = parsePositionCode(pos);
  return p ? [...p.black.map((q) => ({ ...q, stone: 'black' as const })), ...p.white.map((q) => ({ ...q, stone: 'white' as const }))] : [];
}

/** 这句话开头的局面，和边说边落的子。start 是 pos 写 'start' 时回到的局面 */
export function beatStones(prev: readonly LearnStone[], beat: Beat, start: readonly LearnStone[]): { base: LearnStone[]; drops: LearnStone[] } {
  const base = beat.pos === undefined ? prev : beat.pos === 'start' ? start : learnStones(beat.pos);
  const drops = (beat.drop ?? '').split(' ').filter(Boolean).map((d) => ({ ...parseCoord(d.slice(1))!, stone: d[0] === 'b' ? ('black' as const) : ('white' as const) }));
  return { base: [...base], drops };
}

/** 提问时轮到谁：写了就按写的，没写按子数算 */
export function askSide(ask: Ask, stones: readonly LearnStone[]): Stone {
  const black = stones.filter((s) => s.stone === 'black').length;
  return ask.side ?? (black * 2 > stones.length ? 'white' : 'black');
}

/** 没写答对、答错讲什么时用的话 */
export const LEARN_PHRASES = {
  right: '对！',
  wrong: '不对，再想想。',
  also: '这手也能赢。',
  unsure: '这手先不讲，换一手试试。',
  missed: '还没找全，再看看。',
} as const;

/** 里面所有要念的话 */
export function saysOf(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(v)) for (const x of v) saysOf(x, out);
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (k === 'say' && typeof x === 'string') out.add(x);
      else saysOf(x, out);
    }
  }
  return out;
}

/** 一句话的语音文件名（不含扩展名）：话改了名字就变，旧语音不会错配 */
export function voiceKey(say: string): string {
  const s = say.trim().replace(/\s+/g, ' ');
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
}
