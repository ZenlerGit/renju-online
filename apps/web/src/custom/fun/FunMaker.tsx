import { useEffect, useRef, useState } from 'preact/hooks';
import type { BoardSize, Point } from '@renju/core';
import type { BoardStone } from '../../components/Board.tsx';
import { cutText, textToCells } from './glyph.ts';
import { MAKE_MAX, MAKE_MIN, type FunBest } from './maker.ts';

/** 最多算多久，到点自动用最好的一版 */
const MAX_MS = 180_000;

interface Props {
  size: BoardSize;
  stones: readonly BoardStone[];
  /** 输入的字摆成棋子（还没配色，全是黑的） */
  onText: (text: string, size: BoardSize, points: Point[]) => void;
  /** 开始算和每次有更好的一版时盘上的棋子；null 是不算了 */
  onLive: (stones: BoardStone[] | null) => void;
  onDone: (stones: BoardStone[]) => void;
}

/** 输入字 → 摆成棋子 → 给盘上的子重新配黑白，做成只有一种杀法的题 */
export function FunMaker({ size, stones, onText, onLive, onDone }: Props) {
  const [text, setText] = useState('');
  const [running, setRunning] = useState(false);
  const [best, setBest] = useState<FunBest | null>(null);
  const [msg, setMsg] = useState('');
  const job = useRef<{ workers: Worker[]; timer: ReturnType<typeof setTimeout>; best: FunBest | null } | null>(null);

  const kill = () => {
    job.current?.workers.forEach((w) => w.terminate());
    clearTimeout(job.current?.timer);
    job.current = null;
  };
  useEffect(() => kill, []);

  const type = (raw: string) => {
    setText(raw);
    setMsg(cutText(raw).length < [...raw.replace(/\s/g, '')].length ? '最多 4 个汉字或 8 个字母数字，不支持表情' : '');
    const got = textToCells(raw);
    if (got) onText(cutText(raw).join(''), got.size, got.points);
  };
  const finish = () => {
    const b = job.current?.best;
    kill();
    setRunning(false);
    onLive(null);
    if (b) onDone(b.stones);
    else setMsg('没做出来，再试一次，或者换个字');
  };
  const start = () => {
    let points = stones.map(({ x, y }) => ({ x, y }));
    // 黑白一样多才轮到黑下：单数就去掉一个笔画尽头
    if (points.length % 2) {
      const around = (p: Point) => points.filter((q) => Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) === 1).length;
      const end = points.reduce((a, b) => (around(b) < around(a) ? b : a));
      points = points.filter((p) => p !== end);
    }
    if (points.length < MAKE_MIN) return setMsg('棋子太少，至少 16 颗');
    if (points.length > MAKE_MAX) return setMsg(`棋子太多，最多 ${MAKE_MAX} 颗`);
    setMsg('');
    setBest(null);
    setRunning(true);
    onLive(points.map((p) => ({ ...p, stone: 'black' })));
    const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1));
    const workers = Array.from({ length: n }, () => new Worker(new URL('./maker.worker.ts', import.meta.url), { type: 'module' }));
    const mine = { workers, timer: setTimeout(finish, MAX_MS), best: null as FunBest | null };
    job.current = mine;
    for (const w of workers) {
      w.onmessage = (e: MessageEvent<FunBest>) => {
        if (job.current !== mine || (mine.best && mine.best.score >= e.data.score)) return;
        mine.best = e.data;
        setBest(e.data);
        onLive(e.data.stones);
      };
      w.postMessage({ size, points });
    }
  };

  return (
    <>
      <div class="pz-row">
        <input class="input grow" aria-label="摆成什么字" placeholder="输入字，如 新年快乐" value={text} disabled={running} onInput={(e) => type(e.currentTarget.value)} />
        <button type="button" class="btn btn-accent pz-go" disabled={!running && !stones.length} onClick={running ? finish : start}>{!running ? '生成' : best ? '就用这个' : '停止'}</button>
      </div>
      {running ? (
        <div class="pz-note" aria-live="polite">{best ? <><b>{best.moves} 手</b> · 用上 {best.used}/{stones.length >> 1} 颗黑子，越等越好</> : '正在找…'}</div>
      ) : msg ? (
        <div class="pz-note" role="status">{msg}</div>
      ) : null}
    </>
  );
}
