import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  Board as BoardModel,
  getRule,
  createReview,
  reviewBack,
  reviewDepth,
  reviewEnd,
  reviewForward,
  reviewJump,
  reviewLeaves,
  reviewMoves,
  reviewPlay,
  reviewStart,
  TEAM_NAMES,
  type ClientMessage,
  type GameSummary,
  type Point,
  type MemberView,
  type ReviewOp,
  type ReviewState,
  type RoomView,
  type Stone,
} from '@renju/core';
import { Board } from './Board.tsx';

interface Props {
  room: RoomView;
  me: string;
  isHost: boolean;
  send: (m: ClientMessage) => void;
  nameOf: (id: string) => string;
  showNumbers: boolean;
  hintsOn: boolean;
}

const stonesOf = (moves: Point[]) => moves.map((m, i) => ({ x: m.x, y: m.y, stone: (i % 2 === 0 ? 'black' : 'white') as Stone }));

/** 黑棋禁手点：复盘时照常标出，但不强制 */
function forbiddenOf(moves: Point[]): Point[] {
  if (moves.length % 2 === 1) return [];
  const board = new BoardModel();
  moves.forEach((m, i) => board.place(m.x, m.y, i % 2 === 0 ? 'black' : 'white'));
  const rule = getRule('renju');
  const out: Point[] = [];
  for (let y = 0; y < board.size; y++) for (let x = 0; x < board.size; x++) if (board.isEmpty(x, y) && rule.forbidden(board, x, y, 'black')) out.push({ x, y });
  return out;
}

/**
 * 复盘（房间里没有对局时）：复盘位上的人操作，所有人实时看到；观众可以“自己看”，在本地副本上操作，不影响别人。
 */
export function ReviewPanel({ room, me, isHost, send, nameOf, showNumbers, hintsOn }: Props) {
  const live = room.review;
  const [own, setOwn] = useState<ReviewState | null>(null);
  const [history, setHistory] = useState<GameSummary[] | null>(null);
  const isReviewer = !!live && live.by === me;
  // 坐上复盘位后不再“自己看”
  useEffect(() => {
    if (isReviewer) setOwn(null);
  }, [isReviewer]);

  const op = (o: ReviewOp) => send({ t: 'review', op: o });
  // 没人复盘时显示上一局的终局，也可以“自己看”
  const last = room.game;
  const fallback = useMemo(() => (last ? createReview(last.id, last.moves) : null), [last?.id, last?.moves.length]);
  const tree = own ?? live?.tree ?? fallback;
  const moves = useMemo(() => (tree ? reviewMoves(tree) : []), [tree]);
  const rule = room.game?.config.rule ?? room.config.rule;
  const marks = useMemo(() => (hintsOn && rule === 'renju' && tree ? forbiddenOf(moves) : []), [moves, hintsOn, rule]);
  const canOperate = !!own || isReviewer;
  const everyone = [...room.seats[0], ...room.seats[1], ...room.spectators].filter((m): m is MemberView => !!m);
  const reviewerOnline = !!live?.by && everyone.some((m) => m.userId === live.by && m.online);
  const seatFree = !live?.by || !reviewerOnline;

  const act = (local: (t: ReviewState) => ReviewState | null, remote: ReviewOp) => {
    if (own) {
      const next = local(own);
      if (next) setOwn(next);
    } else if (isReviewer) op(remote);
  };

  const loadHistory = async () => {
    try {
      const res = await fetch(`/api/rooms/${room.id}/games`);
      setHistory(((await res.json()) as { games: GameSummary[] }).games);
    } catch {
      setHistory([]);
    }
  };

  const leaves = tree ? reviewLeaves(tree) : [];
  const depth = tree ? reviewDepth(tree) : 0;

  return (
    <div class="card stack" style={{ margin: '14px 16px 0', padding: '12px 14px', gap: '8px' }}>
      <div class="row" style={{ flexWrap: 'wrap' }}>
        <span class="bold grow">
          复盘{live ? (live.gameNumber ? ` · 第 ${live.gameNumber} 局` : ' · 空棋盘摆谱') : ''}
          {own ? ' · 自己看' : ''}
        </span>
        <span class="tiny muted">
          {live?.by ? `复盘位：${live.by === me ? '我' : nameOf(live.by)}${reviewerOnline ? '' : '（掉线）'}` : '复盘位空着'}
        </span>
      </div>

      <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
        {isReviewer ? (
          <button class="btn btn-sm" onClick={() => op({ op: 'leave' })}>
            下来
          </button>
        ) : (
          <button class="btn btn-sm" disabled={!seatFree && !isHost} onClick={() => op({ op: 'sit' })}>
            {live?.by && !seatFree ? '我来复盘（房主）' : live ? '坐上复盘位' : '复盘上一局'}
          </button>
        )}
        {isHost && live?.by && live.by !== me ? (
          <button class="btn btn-sm" onClick={() => op({ op: 'kick' })}>
            让他下来
          </button>
        ) : null}
        {!isReviewer && (live || fallback) ? (
          <button class={`btn btn-sm${own ? ' btn-primary' : ''}`} onClick={() => setOwn(own ? null : (live?.tree ?? fallback))}>
            {own ? '回到直播' : '自己看'}
          </button>
        ) : null}
        {isReviewer ? (
          <button class="btn btn-sm" onClick={() => (history ? setHistory(null) : loadHistory())}>
            {history ? '收起历史对局' : '历史对局'}
          </button>
        ) : null}
      </div>

      {isReviewer && history ? (
        <div class="stack" style={{ gap: '4px', maxHeight: '180px', overflowY: 'auto' }}>
          <button class="chip" style={{ textAlign: 'left' }} onClick={() => (op({ op: 'load', gameId: null }), setHistory(null))}>
            空棋盘摆谱
          </button>
          {history.length === 0 ? <span class="tiny muted">还没有下完的对局</span> : null}
          {history.map((g) => (
            <button key={g.id} class="chip" style={{ textAlign: 'left' }} onClick={() => (op({ op: 'load', gameId: g.id }), setHistory(null))}>
              第 {g.number} 局 · {g.roster[0].map((id) => g.nicknames[id] ?? '?').join('、')} 对 {g.roster[1].map((id) => g.nicknames[id] ?? '?').join('、')} · {g.moves} 手
              {g.result ? ` · ${g.result.kind === 'draw' ? '和棋' : `${TEAM_NAMES[g.result.winner]}胜`}` : ' · 未结束'}
            </button>
          ))}
        </div>
      ) : null}

      {tree ? (
        <>
          <Board
            stones={stonesOf(moves)}
            showNumbers={showNumbers}
            marks={marks}
            onPick={canOperate ? (p) => act((t) => reviewPlay(t, p), { op: 'play', x: p.x, y: p.y }) : undefined}
          />
          <div class="row" style={{ gap: '6px' }}>
            <button class="btn btn-sm" disabled={!canOperate || depth === 0} aria-label="回到开头" onClick={() => act(reviewStart, { op: 'first' })}>
              ⏮
            </button>
            <button class="btn btn-sm" disabled={!canOperate || depth === 0} aria-label="后退" onClick={() => act((t) => reviewBack(t), { op: 'back' })}>
              ◀
            </button>
            <span class="small num grow" style={{ textAlign: 'center' }}>
              第 {depth} 手
            </span>
            <button class="btn btn-sm" disabled={!canOperate} aria-label="前进" onClick={() => act((t) => reviewForward(t), { op: 'forward' })}>
              ▶
            </button>
            <button class="btn btn-sm" disabled={!canOperate} aria-label="跳到结尾" onClick={() => act(reviewEnd, { op: 'last' })}>
              ⏭
            </button>
          </div>
          {leaves.length > 1 ? (
            <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
              <span class="tiny muted">分支：</span>
              {leaves.map((id, i) => (
                <button
                  key={id}
                  class={`chip${tree.cursor === id ? ' on' : ''}`}
                  style={{ minHeight: '30px', fontSize: '12px' }}
                  disabled={!canOperate}
                  onClick={() => act((t) => reviewJump(t, id), { op: 'jump', node: id })}
                >
                  {i === 0 && live?.gameNumber ? '原局' : `分支 ${i}`}（{reviewDepth(tree, id)} 手）
                </button>
              ))}
            </div>
          ) : null}
          <span class="tiny muted">
            {canOperate ? '点棋盘往下摆（自动黑白交替），可以形成新的分支' : live?.by ? '正在直播复盘，可以点“自己看”自己翻' : '坐上复盘位就能操作'}
          </span>
        </>
      ) : null}
    </div>
  );
}
