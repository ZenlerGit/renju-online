import { useEffect, useRef, useState } from 'preact/hooks';
import { checkPuzzlePosition, parsePositionCode, positionCode, PUZZLE_KIND_NAMES, PUZZLE_KINDS, type Point, type PuzzleKind, type PuzzleRule, type Stone } from '@renju/core';
import { copyText } from '../components/Invite.tsx';
import { Board, type BoardStone } from '../components/Board.tsx';
import { ImageImportDialog } from '../components/ImageImportDialog.tsx';
import { NickDialog } from '../components/NicknameGate.tsx';
import { Presence } from '../components/Presence.tsx';
import { CodeDialog } from '../components/Study.tsx';
import { getNickname, hasChosenNickname } from '../identity.ts';
import { go, goBack, setSearch, useSearch } from '../nav.ts';
import { useSite } from '../site.ts';
import { Link } from 'wouter-preact';
import { publishPuzzle, PuzzleError } from './api.ts';
import { FunMake } from './FunMake.tsx';
import { PageHead } from './parts.tsx';

type Tool = 'alt' | Stone | 'erase';
const TOOL_NAME: Record<Tool, string> = { alt: '', black: '黑', white: '白', erase: '擦除' };

const posOf =(stones: readonly BoardStone[]) => ({ black: stones.filter((s) => s.stone === 'black'), white: stones.filter((s) => s.stone === 'white') });

/** 出题：上面选类型，VCT VCF 自己摆局面，趣味 VCF 输入字自动生成 */
export function MakePage() {
  const fun = new URLSearchParams(useSearch()).get('type') === 'fun';
  useEffect(() => {
    document.title = '出题 · 群弈五子棋';
  }, []);
  return (
    <div class="page">
      <PageHead title="出题" onBack={() => goBack('/plaza')} />
      <div class="pz-body">
        <div class="pz-seg" role="group" aria-label="类型">
          {([['', 'VCT VCF'], ['fun', '趣味 VCF']] as const).map(([type, name]) => (
            <button key={type} type="button" class={fun === !!type ? 'on' : ''} aria-pressed={fun === !!type} onClick={() => setSearch({ type })}>{name}</button>
          ))}
        </div>
        {fun ? <FunMake /> : <GameMake />}
      </div>
    </div>
  );
}

/** VCT / VCF 题：摆局面、选先手和规则，发布到广场 */
function GameMake() {
  const limits = useSite().customPuzzle;
  /** 摆子的每一步都留着，at 是现在停在哪一步 */
  const [hist, setHist] = useState<{ steps: BoardStone[][]; at: number }>({ steps: [[]], at: 0 });
  /** alt：黑白交替落子；黑/白：连续下这个颜色；擦除：点子就拿掉 */
  const [tool, setTool] = useState<Tool>('alt');
  const [toolOpen, setToolOpen] = useState(false);
  const [side, setSide] = useState<Stone>('black');
  const [rule, setRule] = useState<PuzzleRule>('renju');
  /** VCF：做题人只摆自己一方、系统判；VCT：做题人摆整棵树（含对方的防法）、你来批 */
  const [kind, setKind] = useState<PuzzleKind>('vcf');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [codeOpen, setCodeOpen] = useState(false);
  const [image, setImage] = useState<File | null>(null);
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; sameId?: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const stones = hist.steps[hist.at]!;

  const put = (next: BoardStone[]) => {
    setErr(null);
    setHist((h) => ({ steps: [...h.steps.slice(0, h.at + 1), next], at: h.at + 1 }));
  };
  const jump = (at: number) => {
    setErr(null);
    setHist((h) => ({ ...h, at }));
  };
  /** 一颗一颗接在后面，每颗都是一步，撤回也只退一颗 */
  const appendSteps = (seq: BoardStone[]) => {
    if (seq.length === 0) return;
    setErr(null);
    const steps: BoardStone[][] = [];
    let cur = stones;
    for (const s of seq) {
      cur = [...cur, s];
      steps.push(cur);
    }
    setHist((h) => ({ steps: [...h.steps.slice(0, h.at + 1), ...steps], at: h.at + steps.length }));
  };
  /** 导入的局面按黑白交替一颗颗接上 */
  const importPos = (pos: { black: Point[]; white: Point[] }) => {
    const seq: BoardStone[] = [];
    const n = Math.max(pos.black.length, pos.white.length);
    for (let i = 0; i < n; i++) {
      const b = pos.black[i];
      const w = pos.white[i];
      if (b) seq.push({ ...b, stone: 'black' });
      if (w) seq.push({ ...w, stone: 'white' });
    }
    appendSteps(seq);
  };
  const pick = (p: Point) => {
    const old = stones.find((s) => s.x === p.x && s.y === p.y);
    if (tool === 'erase') {
      if (old) put(stones.filter((s) => s !== old));
      return;
    }
    if (tool === 'alt') {
      if (old) return;
      const last = stones[stones.length - 1];
      const next: Stone = !last || last.stone === 'white' ? 'black' : 'white';
      put([...stones, { ...p, stone: next }]);
      return;
    }
    if (old) return;
    put([...stones, { ...p, stone: tool }]);
  };

  const code = positionCode(posOf(stones));
  const publish = async () => {
    const bad = checkPuzzlePosition(posOf(stones));
    if (bad) return setErr({ text: bad });
    if (!hasChosenNickname()) return setNaming(true);
    setBusy(true);
    setErr(null);
    try {
      const { id } = await publishPuzzle({ rule, side, kind, code, title, note });
      go(`/p/${id}/answers`, true);
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
      setErr({ text: e.message, sameId: e.sameId });
      setBusy(false);
    }
  };

  const last = hist.steps.length - 1;
  return (
    <>
      <div class="pz-row pz-wrap">
        <button type="button" class="chip" onClick={() => setCodeOpen(true)}>局面代码</button>
        <button type="button" class="chip" onClick={() => file.current?.click()}>图片识谱</button>
        <button type="button" class="chip" disabled={!stones.length} onClick={() => put([])}>清空</button>
        <button type="button" class="chip" disabled={!stones.length} onClick={() => void copyText(code).then((ok) => setErr({ text: ok ? `局面代码已复制：${code}` : code }))}>复制局面代码</button>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const el = e.currentTarget as HTMLInputElement;
            const f = el.files?.[0];
            el.value = '';
            if (f) setImage(f);
          }}
        />
        <button type="button" class={`chip${tool !== 'alt' ? ' on' : ''}`} aria-expanded={toolOpen} onClick={() => setToolOpen((v) => !v)}>
          擦除/改色{tool !== 'alt' ? `：${TOOL_NAME[tool]}` : ''}
        </button>
        {toolOpen
          ? (['black', 'white', 'erase'] as const).map((t) => (
              <button key={t} type="button" class={`chip${tool === t ? ' on' : ''}`} aria-pressed={tool === t} onClick={() => setTool(tool === t ? 'alt' : t)}>
                {t === 'black' ? '● 黑' : t === 'white' ? '○ 白' : '擦除'}
              </button>
            ))
          : null}
      </div>
      <Board stones={stones} onPick={pick} hideLastMark />
      <div class="pz-row">
        <button type="button" class="btn" aria-label="回到开头" disabled={hist.at === 0} onClick={() => jump(0)}>⏮</button>
        <button type="button" class="btn" aria-label="撤回一步" disabled={hist.at === 0} onClick={() => jump(hist.at - 1)}>‹</button>
        <button type="button" class="btn" aria-label="重做一步" disabled={hist.at === last} onClick={() => jump(hist.at + 1)}>›</button>
        <button type="button" class="btn" aria-label="回到最新" disabled={hist.at === last} onClick={() => jump(last)}>⏭</button>
      </div>
      <div class="pz-row">
        {([['black', '黑先'], ['white', '白先']] as const).map(([s, name]) => (
          <button key={s} type="button" class={`chip${side === s ? ' on' : ''}`} aria-pressed={side === s} onClick={() => setSide(s)}>{name}</button>
        ))}
        <span class="grow" />
        {([['freestyle', '无禁'], ['renju', '有禁']] as const).map(([r, name]) => (
          <button key={r} type="button" class={`chip${rule === r ? ' on' : ''}`} aria-pressed={rule === r} onClick={() => setRule(r)}>{name}</button>
        ))}
      </div>
      <div class="pz-row" role="group" aria-label="题型">
          {PUZZLE_KINDS.map((k) => (
            <button key={k} type="button" class={`chip${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{PUZZLE_KIND_NAMES[k]}</button>
          ))}
          <span class="tiny muted">{kind === 'vcf' ? '只能冲四，做题人只摆自己一方，系统判对错' : '做题人连对方的防法一起摆，你来批改'}</span>
        </div>
      <input class="input" aria-label="标题（选填）" maxLength={limits.titleMax} placeholder={hasChosenNickname() ? `${getNickname()}出的题` : '标题（选填）'} value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
      <textarea class="input pz-note-input" aria-label="描述（选填）" rows={2} maxLength={limits.noteMax} placeholder="可以写本局考点或提示，玩家能看到" value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      {err ? (
        <div class="pz-err" role="alert">
          {err.text}
          {err.sameId ? <> <Link href={`/p/${err.sameId}`}>去看那道题 ›</Link></> : null}
        </div>
      ) : null}
      <button type="button" class="btn btn-accent btn-block" disabled={busy || !stones.length} onClick={() => void publish()}>
        {busy ? '正在发布…' : '发布到广场'}
      </button>
      <Presence show={codeOpen}>
        {() => (
          <CodeDialog
            code={stones.length ? positionCode(posOf(stones)) : ''}
            hint="黑白分开写，比如 b:h8i9;w:j10；也认按落子顺序写的 h8i9j10。"
            placeholder="b:h8i9;w:j10"
            onClose={() => setCodeOpen(false)}
            onOk={async (text) => {
              if (!parsePositionCode(text)) return '代码不对，检查一下坐标';
              importPos(parsePositionCode(text)!);
            }}
          />
        )}
      </Presence>
      <Presence show={!!image}>
        {() =>
          image && (
            <ImageImportDialog
              file={image}
              onRetry={() => file.current?.click()}
              onClose={() => setImage(null)}
              onPosition={(pos) => {
                importPos(pos);
                setImage(null);
              }}
            />
          )
        }
      </Presence>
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
