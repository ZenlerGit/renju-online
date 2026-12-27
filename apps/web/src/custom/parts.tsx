import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { movesFromString, otherStone, parseFunCode, parsePositionCode, PUZZLE_KIND_NAMES, type BoardSize, type CustomPuzzle, type Point, type PuzzleAnswer, type PuzzleKind, type PuzzleRule, type Stone } from '@renju/core';
import type { BoardStone } from '../components/Board.tsx';
import { BoardThumb } from '../components/BoardThumb.tsx';
import type { PuzzleInfo } from '../endgame/progress.ts';
import { getLocal, likePuzzle, PuzzleError } from './api.ts';
import './custom.css';

export const sideName = (s: Stone) => (s === 'black' ? '黑先' : '白先');
export const ruleName = (r: PuzzleRule) => (r === 'renju' ? '有禁' : '无禁');
export const stoneName = (s: Stone) => (s === 'black' ? '黑' : '白');

export type Tag = { text: string; kind: 'wait' | 'ok' | 'bad' } | null;
export const VERDICT_TAG: Record<PuzzleAnswer['verdict'], NonNullable<Tag>> = {
  '': { text: '待批改', kind: 'wait' },
  ok: { text: '全对', kind: 'ok' },
  partial: { text: '对·缺分支', kind: 'wait' },
  mixed: { text: '有分支错', kind: 'bad' },
  wrong: { text: '错', kind: 'bad' },
};

export function codeStones(code: string | undefined): BoardStone[] {
  const pos = code ? (parseFunCode(code) ?? parsePositionCode(code)) : null;
  if (!pos) return [];
  return [...pos.black.map((p) => ({ ...p, stone: 'black' as const })), ...pos.white.map((p) => ({ ...p, stone: 'white' as const }))];
}

export const puzzleCode = (p: CustomPuzzle) => `${p.board ? `${p.board};` : ''}b:${p.black};w:${p.white}`;
/** 趣味题的棋盘大小；普通题是 undefined（15 路） */
export const puzzleSize = (p: CustomPuzzle): BoardSize | undefined => (p.board ? parseFunCode(puzzleCode(p))?.size : undefined);
export const puzzleStones = (p: CustomPuzzle) => codeStones(puzzleCode(p));

/** 自制题在错题本里的信息 */
export const bookInfo = (p: CustomPuzzle): PuzzleInfo => ({ id: `p:${p.id}`, title: p.title, side: p.side, code: puzzleCode(p) });

/** 做题人一方的手：半透明棋子加序号 */
export const ownSteps = (moves: readonly Point[], side: Stone) => moves.map((p, i) => ({ ...p, stone: side, label: String(i + 1) }));

/** 出题人的变化：从先手方起黑白交替 */
export function lineStones(line: string | readonly Point[], side: Stone): BoardStone[] {
  const pts = typeof line === 'string' ? movesFromString(line) : line;
  return pts.map((p, i) => ({ ...p, stone: i % 2 === 0 ? side : otherStone(side) }));
}

export const moveCount = (moves: string) => movesFromString(moves).length;

export function timeText(ms: number): string {
  const min = Math.floor((Date.now() - ms) / 60_000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} 小时前`;
  const d = new Date(ms);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function TagView({ tag }: { tag: Tag }) {
  return tag ? <span class={`pz-tag ${tag.kind}`}>{tag.text}</span> : null;
}

export function PuzzleCard({ stones, size, title, sub, tag, href, extra }: { stones: readonly BoardStone[]; size?: BoardSize; title: string; sub: string; tag?: Tag; href: string; extra?: ComponentChildren }) {
  return (
    <div class="card pz-card">
      <Link href={href} class="pz-card-link">
        <span class="pz-card-board"><BoardThumb stones={stones} size={size} /></span>
        <span class="pz-card-text">
          <span class="bold pz-one-line">{title}</span>
          <span class="tiny muted">{sub}</span>
        </span>
        <TagView tag={tag ?? null} />
      </Link>
      {extra}
    </div>
  );
}

/** 广场上的一道题 */
export function PlazaCard({ p }: { p: CustomPuzzle }) {
  const done = getLocal().done[p.id];
  const tag: Tag = p.mine ? { text: '我出的', kind: 'wait' } : done === undefined ? null : done === '' ? { text: '待批改', kind: 'wait' } : { text: `做过 · ${VERDICT_TAG[done].text}`, kind: done === 'ok' ? 'ok' : 'bad' };
  return <PuzzleCard stones={puzzleStones(p)} size={puzzleSize(p)} title={p.title} sub={`${p.author} · ${p.board ? '趣味 VCF' : PUZZLE_KIND_NAMES[p.kind]} · ${sideName(p.side)} ${ruleName(p.rule)}${p.board ? '' : ` · 答 ${p.answers}`} · ♡ ${p.likes}`} tag={tag} href={p.mine ? `/p/${p.id}/answers` : `/p/${p.id}`} />;
}

export function PageHead({ title, kind, onBack, children }: { title: string; kind?: PuzzleKind; onBack: () => void; children?: ComponentChildren }) {
  return (
    <header class="topbar">
      <button type="button" class="pz-back" aria-label="返回" onClick={onBack}>‹</button>
      {kind ? <span class={`pz-kind ${kind}`}>{PUZZLE_KIND_NAMES[kind]}</span> : null}
      <h1 class="grow pz-title pz-one-line">{title}</h1>
      {children}
    </header>
  );
}

export const Empty = ({ text }: { text: string }) => <div class="small muted pz-empty">{text}</div>;

/** 点赞：点过就是实心，不能再点；自己的题和下架的题只显示数字 */
export function LikeButton({ p, block }: { p: CustomPuzzle; block?: boolean }) {
  const [likes, setLikes] = useState(p.likes);
  const [liked, setLiked] = useState(() => getLocal().liked.includes(p.id));
  const [busy, setBusy] = useState(false);
  const click = async () => {
    setBusy(true);
    try {
      setLikes(await likePuzzle(p.id));
      setLiked(true);
    } catch (e) {
      if (!(e instanceof PuzzleError)) throw e;
    }
    setBusy(false);
  };
  return (
    <button type="button" class={block ? 'btn grow' : `chip pz-like${liked ? ' liked' : ''}`} aria-label={`赞，已有 ${likes} 个`} aria-pressed={liked} disabled={busy || liked || p.mine || p.status !== 'open'} onClick={() => void click()}>
      <span aria-hidden="true">{liked ? '♥' : '♡'}</span> {likes}
    </button>
  );
}
