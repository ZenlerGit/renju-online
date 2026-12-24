import { useEffect, useRef, useState } from 'preact/hooks';
import { checkFunPosition, FUN_MAX, FUN_MIN, funCode, parseFunCode, type BoardSize, type FunPosition, type Point } from '@renju/core';
import { Link } from 'wouter-preact';
import { Board, type BoardStone } from '../components/Board.tsx';
import { NickDialog } from '../components/NicknameGate.tsx';
import { hasChosenNickname } from '../identity.ts';
import { go } from '../nav.ts';
import { publishPuzzle, PuzzleError } from './api.ts';
import { CodeButton } from './CodeButton.tsx';
import { FunTry } from './fun/FunTry.tsx';
import { cutText, textToCells } from './fun/glyph.ts';
import { MAKE_MAX, MAKE_MIN, type FunBest } from './fun/maker.ts';
import { ZoomBoard } from './fun/ZoomBoard.tsx';

/** 最多算多久，到点自动用最好的一版 */
const MAX_MS = 180_000;

/** 棋盘宽、高：填完离开输入框才生效，超出范围收到边界 */
function SizeInput({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return <input class="input pz-size" type="number" inputMode="numeric" aria-label={label} min={FUN_MIN} max={FUN_MAX} value={value} onChange={(e) => {
    const n = Math.min(FUN_MAX, Math.max(FUN_MIN, Math.round(Number(e.currentTarget.value)) || value));
    e.currentTarget.value = String(n);
    onChange(n);
  }} />;
}

const toPosition = (size: BoardSize, stones: readonly BoardStone[]): FunPosition => {
  const of = (color: string) => stones.filter((s) => s.stone === color).map(({ x, y }) => ({ x, y }));
  return { size, black: of('black'), white: of('white') };
};

/** 趣味 VCF 生成：输入字 → 摆成棋子（可以点着加减）→ 配黑白做成只有一种杀法的题 → 试玩、复制、加到题目广场 */
export function FunMake() {
  const [text, setText] = useState('');
  const [size, setSize] = useState<BoardSize>({ w: 15, h: 15 });
  /** 字形：哪些点有子 */
  const [points, setPoints] = useState<Point[]>([]);
  const [running, setRunning] = useState(false);
  /** 正在算的时候是最新一版，算完就是做好的题；null 是还在摆字形 */
  const [best, setBest] = useState<FunBest | null>(null);
  const [msg, setMsg] = useState<{ text: string; sameId?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  const job = useRef<{ workers: Worker[]; timer: ReturnType<typeof setTimeout>; best: FunBest | null } | null>(null);

  const kill = () => {
    job.current?.workers.forEach((w) => w.terminate());
    clearTimeout(job.current?.timer);
    job.current = null;
  };
  useEffect(() => kill, []);

  const type = (raw: string) => {
    setText(raw);
    setBest(null);
    setMsg(cutText(raw).length < [...raw.replace(/\s/g, '')].length ? { text: '最多 4 个汉字或 8 个字母数字，不支持表情' } : null);
    const got = textToCells(raw);
    if (got) setSize(got.size);
    setPoints(got?.points ?? []);
  };
  const resize = (next: BoardSize) => {
    setSize(next);
    setPoints(points.filter((p) => p.x < next.w && p.y < next.h));
  };
  const toggle = (p: Point) => {
    const rest = points.filter((q) => q.x !== p.x || q.y !== p.y);
    setMsg(null);
    setPoints(rest.length < points.length ? rest : [...points, p]);
  };

  const finish = () => {
    const found = job.current?.best;
    kill();
    setRunning(false);
    if (!found) setMsg({ text: '没做出来，再试一次，或者换个字' });
  };
  const start = () => {
    let cells = points;
    // 黑白一样多才轮到黑下：单数就去掉一个笔画尽头
    if (cells.length % 2) {
      const around = (p: Point) => cells.filter((q) => Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y)) === 1).length;
      const end = cells.reduce((a, b) => (around(b) < around(a) ? b : a));
      cells = cells.filter((p) => p !== end);
    }
    if (cells.length < MAKE_MIN) return setMsg({ text: `棋子太少，至少 ${MAKE_MIN} 颗` });
    if (cells.length > MAKE_MAX) return setMsg({ text: `棋子太多，最多 ${MAKE_MAX} 颗` });
    setPoints(cells);
    setMsg(null);
    setBest(null);
    setRunning(true);
    const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1));
    const workers = Array.from({ length: n }, () => new Worker(new URL('./fun/maker.worker.ts', import.meta.url), { type: 'module' }));
    const mine = { workers, timer: setTimeout(finish, MAX_MS), best: null as FunBest | null };
    job.current = mine;
    for (const w of workers) {
      w.onmessage = (e: MessageEvent<FunBest>) => {
        if (job.current !== mine || (mine.best && mine.best.score >= e.data.score)) return;
        mine.best = e.data;
        setBest(e.data);
      };
      w.postMessage({ size, points: cells });
    }
  };

  const made = best && !running ? toPosition(size, best.stones) : null;
  /** 按代码换成现成的局面，和刚生成好一样；留空就清掉 */
  const load = async (code: string) => {
    const pos = parseFunCode(code);
    if (code && !pos) return '代码不对：开头要有棋盘大小，比如 24x13;b:h8i9;w:j10';
    const bad = pos && checkFunPosition(pos, 'renju', 'black');
    if (bad) return bad;
    setText('');
    setMsg(null);
    setPoints(pos ? [...pos.black, ...pos.white] : []);
    if (pos) setSize(pos.size);
    const stones: BoardStone[] = pos ? [...pos.black.map((p) => ({ ...p, stone: 'black' as const })), ...pos.white.map((p) => ({ ...p, stone: 'white' as const }))] : [];
    setBest(pos ? { stones, moves: 0, used: 0, score: 0 } : null);
  };
  const codeButton = <CodeButton code={made ? funCode(made) : ''} hint="开头是棋盘大小，比如 24x13;b:h8i9;w:j10。" placeholder="24x13;b:h8i9;w:j10" onOk={load} />;
  const publish = async () => {
    if (!hasChosenNickname()) return setNaming(true);
    setBusy(true);
    setMsg(null);
    try {
      const { id } = await publishPuzzle({ rule: 'renju', side: 'black', kind: 'vcf', code: funCode(made!), title: cutText(text).join(''), note: '' });
      go(`/p/${id}/answers`, true);
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
      setMsg({ text: e.message, sameId: e.sameId });
      setBusy(false);
    }
  };

  return (
    <>
      <div class="pz-note">输入几个字，用棋子摆出来，自动配成一道残局：<b>黑先、有禁手、只有一种连续冲四的杀法</b>。</div>
      <div class="pz-row">
        <input class="input grow" aria-label="摆成什么字" placeholder="如 新年快乐、520、★" value={text} disabled={running} onInput={(e) => type(e.currentTarget.value)} />
        <button type="button" class={`btn pz-go${made ? '' : ' btn-accent'}`} disabled={!running && !points.length} onClick={running ? finish : start}>
          {running ? (best ? '就用这个' : '停止') : made ? '换一题' : '生成'}
        </button>
      </div>
      {running ? (
        <div class="pz-note" aria-live="polite">{best ? <><b>{best.moves} 手</b> · 用上 {best.used}/{points.length >> 1} 颗黑子，越等越好</> : '正在找…'}</div>
      ) : msg ? (
        <div class="pz-err" role="alert">
          {msg.text}
          {msg.sameId ? <> <Link href={`/p/${msg.sameId}`}>去看那道题 ›</Link></> : null}
        </div>
      ) : null}
      {made ? (
        <>
          <FunTry key={funCode(made)} pos={made} />
          <div class="pz-row">
            <button type="button" class="btn" onClick={() => setBest(null)}>改字形</button>
            {codeButton}
          </div>
          <button type="button" class="btn btn-accent btn-block" disabled={busy} onClick={() => void publish()}>{busy ? '正在发布…' : '加到题目广场'}</button>
        </>
      ) : (
        <>
          <ZoomBoard size={size}>
            <Board size={size} stones={best?.stones ?? points.map((p) => ({ ...p, stone: 'black' as const }))} onPick={running ? undefined : toggle} hideLastMark />
          </ZoomBoard>
          {running ? null : (
            <>
              <div class="pz-row small muted">
                <span class="grow">点棋盘加减棋子</span>
                <SizeInput label="棋盘宽" value={size.w} onChange={(w) => resize({ ...size, w })} />×
                <SizeInput label="棋盘高" value={size.h} onChange={(h) => resize({ ...size, h })} />
              </div>
              <div class="study-acts">{codeButton}</div>
            </>
          )}
        </>
      )}
      {naming ? (
        <NickDialog
          onDone={() => {
            setNaming(false);
            void publish();
          }}
        />
      ) : null}
    </>
  );
}
