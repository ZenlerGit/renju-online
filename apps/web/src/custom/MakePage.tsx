import { useEffect, useRef, useState } from 'preact/hooks';
import { checkPuzzlePosition, parsePositionCode, positionCode, type Point, type PuzzleKind, type PuzzleRule, type Stone } from '@renju/core';
import { Board, type BoardStone } from '../components/Board.tsx';
import { GameGifDialog } from '../components/GameGifDialog.tsx';
import { ImageImportDialog } from '../components/ImageImportDialog.tsx';
import { Presence } from '../components/Presence.tsx';
import { CameraIcon, EraserIcon, IconAction, TrashIcon } from '../components/Study.tsx';
import { getNickname } from '../identity.ts';
import { encodeGameGif } from '../gameGif.ts';
import { go, up, setSearch, useSearch } from '../nav.ts';
import { useSite } from '../site.ts';
import { Link } from 'wouter-preact';
import { publishPuzzle, PuzzleError } from './api.ts';
import { CodeButton } from './CodeButton.tsx';
import { FunMake } from './FunMake.tsx';
import { PageHead } from './parts.tsx';

type Tool = 'alt' | Stone | 'erase';
const TOOL_NAME: Record<Tool, string> = { alt: '', black: '黑', white: '白', erase: '擦除' };

const posOf =(stones: readonly BoardStone[]) => ({ black: stones.filter((s) => s.stone === 'black'), white: stones.filter((s) => s.stone === 'white') });

/** 出题：上面选 VCT（下分有禁 / 无禁）或 VCF（只有有禁，下分普通 / 趣味）；趣味是输入字自动生成，其余自己摆局面 */
export function MakePage() {
  const q = new URLSearchParams(useSearch());
  const kind: PuzzleKind = q.get('kind') === 'vct' ? 'vct' : 'vcf';
  const rule: PuzzleRule = kind === 'vct' && q.get('rule') === 'freestyle' ? 'freestyle' : 'renju';
  const fun = kind === 'vcf' && q.get('style') === 'fun';
  useEffect(() => {
    document.title = '出题 · 群弈五子棋';
  }, []);
  const chip = (name: string, on: boolean, next: Record<string, string>) => (
    <button key={name} type="button" class={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setSearch(next)}>{name}</button>
  );
  return (
    <div class="page">
      <PageHead title="出题" onBack={() => up('/plaza')} />
      <div class="pz-body">
        <div class="pz-filters">
          <div class="pz-group" role="group" aria-label="题型">
            {chip('VCT', kind === 'vct', { kind: 'vct' })}
            {chip('VCF', kind === 'vcf', { kind: 'vcf' })}
          </div>
          <div class="pz-group" role="group" aria-label={kind === 'vct' ? '规则' : '样式'}>
            {kind === 'vct'
              ? [chip('有禁', rule === 'renju', { kind }), chip('无禁', rule === 'freestyle', { kind, rule: 'freestyle' })]
              : [chip('普通', !fun, { kind }), chip('趣味', fun, { kind, style: 'fun' })]}
          </div>
        </div>
        {fun ? <FunMake /> : <GameMake kind={kind} rule={rule} />}
      </div>
    </div>
  );
}

/** 自己摆局面出题：选先手，发布到广场。VCF 做题人只摆自己一方、系统判；VCT 做题人摆整棵树（含对方的防法）、出题人批 */
function GameMake({ kind, rule }: { kind: PuzzleKind; rule: PuzzleRule }) {
  const site = useSite();
  const limits = site.customPuzzle;
  /** 摆子的每一步都留着，at 是现在停在哪一步 */
  const [hist, setHist] = useState<{ steps: BoardStone[][]; at: number }>({ steps: [[]], at: 0 });
  /** alt：黑白交替落子；黑/白：连续下这个颜色；擦除：点子就拿掉 */
  const [tool, setTool] = useState<Tool>('alt');
  const [toolOpen, setToolOpen] = useState(false);
  const [side, setSide] = useState<Stone>('black');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [gif, setGif] = useState<Blob | null>(null);
  const [gifBusy, setGifBusy] = useState(false);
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
  /** 按导入的局面从空棋盘重新摆，黑白交替一颗颗下，每颗都是一步 */
  const importPos = (pos: { black: Point[]; white: Point[] }) => {
    const steps: BoardStone[][] = [];
    let cur: BoardStone[] = [];
    const add = (p: Point, stone: Stone) => steps.push((cur = [...cur, { ...p, stone }]));
    const n = Math.max(pos.black.length, pos.white.length);
    for (let i = 0; i < n; i++) {
      const b = pos.black[i];
      const w = pos.white[i];
      if (b) add(b, 'black');
      if (w) add(w, 'white');
    }
    setErr(null);
    setHist((h) => ({ steps: [...h.steps.slice(0, h.at + 1), ...steps], at: h.at + steps.length }));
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

  const makeGif = async () => {
    setGifBusy(true);
    try {
      const blob = await encodeGameGif({ title: '', footer: [], moves: stones.map((x) => ({ x: x.x, y: x.y, stone: x.stone })) }, site.gif);
      if (blob) setGif(blob);
    } catch {
      setErr({ text: '动图生成失败，请稍后再试' });
    } finally {
      setGifBusy(false);
    }
  };

  const last = hist.steps.length - 1;
  return (
    <>
      <div class="study-acts">
        <CodeButton
          code={stones.length ? code : ''}
          hint="黑白分开写，比如 b:h8i9;w:j10；也认按落子顺序写的 h8i9j10。"
          placeholder="b:h8i9;w:j10"
          onOk={async (text) => {
            const pos = parsePositionCode(text);
            if (text && !pos) return '代码不对，检查一下坐标';
            if (pos?.black.length || pos?.white.length) importPos(pos);
            else put([]);
          }}
        />
        <IconAction label="图片识谱" onClick={() => file.current?.click()} icon={<CameraIcon />} />
        <IconAction label="动图" title="把摆好的子做成动图" disabled={gifBusy || !stones.length} onClick={() => void makeGif()} icon={<span class="tiny" style={{ fontWeight: 700 }}>GIF</span>} />
        <IconAction label="清空" disabled={!stones.length} onClick={() => put([])} icon={<TrashIcon />} />
        <IconAction label={tool === 'alt' ? '擦除/改色' : TOOL_NAME[tool]} title="擦除、改色" on={tool !== 'alt'} onClick={() => setToolOpen((v) => !v)} icon={<EraserIcon />} />
        {gif ? <GameGifDialog blob={gif} title={`自定义题-${stones.length}子`} onClose={() => setGif(null)} /> : null}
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
      {toolOpen ? (
        <div class="pz-row">
          {(['black', 'white', 'erase'] as const).map((t) => (
            <button key={t} type="button" class={`chip${tool === t ? ' on' : ''}`} aria-pressed={tool === t} onClick={() => setTool(tool === t ? 'alt' : t)}>
              {t === 'black' ? '● 黑' : t === 'white' ? '○ 白' : '擦除'}
            </button>
          ))}
        </div>
      ) : null}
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
        <span class="tiny muted">{kind === 'vcf' ? '只能冲四，做题人只摆自己一方，系统判对错' : '做题人连对方的防法一起摆，你来批改'}</span>
      </div>
      <input class="input" aria-label="标题（选填）" maxLength={limits.titleMax} placeholder={`${getNickname()}出的题`} value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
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
    </>
  );
}
