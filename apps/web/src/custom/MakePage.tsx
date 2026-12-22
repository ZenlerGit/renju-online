import { useEffect, useRef, useState } from 'preact/hooks';
import { checkPuzzlePosition, parsePositionCode, positionCode, type Point, type PuzzleRule, type Stone } from '@renju/core';
import { Board, type BoardStone } from '../components/Board.tsx';
import { ImageImportDialog } from '../components/ImageImportDialog.tsx';
import { NickDialog } from '../components/NicknameGate.tsx';
import { Presence } from '../components/Presence.tsx';
import { CodeDialog } from '../components/Study.tsx';
import { getNickname, hasChosenNickname } from '../identity.ts';
import { go, goBack } from '../nav.ts';
import { useSite } from '../site.ts';
import { Link } from 'wouter-preact';
import { publishPuzzle, PuzzleError } from './api.ts';
import { codeStones, PageHead } from './parts.tsx';

type Tool = Stone | 'erase';

const posOf = (stones: readonly BoardStone[]) => ({ black: stones.filter((s) => s.stone === 'black'), white: stones.filter((s) => s.stone === 'white') });

/** 出题：摆局面、选先手和规则，发布到广场 */
export function MakePage() {
  const limits = useSite().customPuzzle;
  /** 摆子的每一步都留着，at 是现在停在哪一步 */
  const [hist, setHist] = useState<{ steps: BoardStone[][]; at: number }>({ steps: [[]], at: 0 });
  const [tool, setTool] = useState<Tool>('black');
  const [side, setSide] = useState<Stone>('black');
  const [rule, setRule] = useState<PuzzleRule>('renju');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [codeOpen, setCodeOpen] = useState(false);
  const [image, setImage] = useState<File | null>(null);
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; sameId?: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const stones = hist.steps[hist.at]!;

  useEffect(() => {
    document.title = '出题 · 五子棋多人混战';
  }, []);

  const put = (next: BoardStone[]) => {
    setErr(null);
    setHist((h) => ({ steps: [...h.steps.slice(0, h.at + 1), next], at: h.at + 1 }));
  };
  const jump = (at: number) => {
    setErr(null);
    setHist((h) => ({ ...h, at }));
  };
  const pick = (p: Point) => {
    const old = stones.find((s) => s.x === p.x && s.y === p.y);
    if (tool === 'erase' ? !old : old?.stone === tool) return;
    const rest = stones.filter((s) => s !== old);
    put(tool === 'erase' ? rest : [...rest, { ...p, stone: tool }]);
  };

  const publish = async () => {
    const bad = checkPuzzlePosition(posOf(stones));
    if (bad) return setErr({ text: bad });
    if (!hasChosenNickname()) return setNaming(true);
    setBusy(true);
    setErr(null);
    try {
      const { id } = await publishPuzzle({ rule, side, code: positionCode(posOf(stones)), title, note });
      go(`/p/${id}/answers`, true);
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
      setErr({ text: e.message, sameId: e.sameId });
      setBusy(false);
    }
  };

  const last = hist.steps.length - 1;
  return (
    <div class="page">
      <PageHead title="出题" onBack={() => goBack('/plaza')} />
      <div class="pz-body">
        <div class="pz-row">
          <button type="button" class="chip" onClick={() => setCodeOpen(true)}>局面代码</button>
          <button type="button" class="chip" onClick={() => file.current?.click()}>图片识谱</button>
          <button type="button" class="chip" disabled={!stones.length} onClick={() => put([])}>清空</button>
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
        </div>
        <div class="pz-seg" role="group" aria-label="摆什么">
          {([['black', '● 黑'], ['white', '○ 白'], ['erase', '擦除']] as const).map(([t, name]) => (
            <button key={t} type="button" class={tool === t ? 'on' : ''} aria-pressed={tool === t} onClick={() => setTool(t)}>{name}</button>
          ))}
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
      </div>
      <Presence show={codeOpen}>
        {() => (
          <CodeDialog
            code={stones.length ? positionCode(posOf(stones)) : ''}
            hint="黑白分开写，比如 b:h8i9;w:j10；也认按落子顺序写的 h8i9j10。"
            placeholder="b:h8i9;w:j10"
            onClose={() => setCodeOpen(false)}
            onOk={async (text) => {
              if (!parsePositionCode(text)) return '代码不对，检查一下坐标';
              put(codeStones(positionCode(parsePositionCode(text)!)));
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
                put(codeStones(positionCode(pos)));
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
    </div>
  );
}
