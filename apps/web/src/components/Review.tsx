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
  type ReviewAnalysis,
  toCoord,
  type ReviewState,
  type RoomView,
  type RuleId,
  type Stone,
  type OpeningLabel,
  matchOpeningLabel,
} from '@renju/core';
import { Board } from './Board.tsx';
import { OpeningBadge } from './OpeningBadge.tsx';
import { shareGame, shareToast } from '../shareGame.ts';
import { useSite } from '../site.ts';
import { StudyBoard, StudyOverlay } from './Study.tsx';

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
export function forbiddenOf(moves: Point[]): Point[] {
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
export function ReviewPanel({ room, me, isHost, send, nameOf, hintsOn }: Props) {
  // 复盘默认显示手数（和对局里的“手数”开关分开）
  const [showNumbers, setShowNumbers] = useState(true);
  const site = useSite();
  const analysisOn = site.bots.analysis;
  const live = room.review;
  const [own, setOwn] = useState<ReviewState | null>(null);
  const [history, setHistory] = useState<GameSummary[] | null>(null);
  // 不在复盘位时点历史对局：在自己的复盘浮层里打开（不影响别人）
  const [study, setStudy] = useState<{ title: string; tree: ReviewState; rule: RuleId; autoAt?: boolean[] } | null>(null);
  const openStudy = async (g: GameSummary) => {
    try {
      const r = await fetch(`/api/games/${encodeURIComponent(g.id)}`);
      const data = (await r.json()) as { game?: { moves: (Point & { auto?: true })[]; rule: RuleId } };
      if (!r.ok || !data.game) throw new Error();
      setStudy({ title: `第 ${g.number} 局 · 复盘`, tree: createReview(g.id, data.game.moves), rule: data.game.rule, autoAt: data.game.moves.map((m) => !!m.auto) });
      setHistory(null);
    } catch {
      setNote('这局棋打不开，稍后再试');
      window.setTimeout(() => setNote(''), 2500);
    }
  };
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
  const [openingFromRecord, setOpeningFromRecord] = useState<OpeningLabel | null>(null);
  useEffect(() => {
    if (!tree?.gameId) { setOpeningFromRecord(null); return; }
    let alive = true;
    fetch(`/api/games/${encodeURIComponent(tree.gameId)}`).then((r) => r.ok ? r.json() : null).then((data) => {
      const game = data?.game as { balancedOpening?: { id: string; name: string; blackWinrate: number }; openingName?: string; moves?: { x: number; y: number; stone: Stone }[] } | undefined;
      if (!alive) return;
      setOpeningFromRecord(game?.balancedOpening
        ? { id: game.balancedOpening.id, kind: 'custom', name: game.balancedOpening.name, intro: `Rapfi 估算黑方胜率 ${(game.balancedOpening.blackWinrate * 100).toFixed(1)}%。`, enabled: true, pattern: [] }
        : game?.moves ? matchOpeningLabel(game.moves, site.openingLabels) : game?.openingName ? { id: `opening-${tree.gameId}`, kind: 'standard', name: game.openingName, intro: '', enabled: true, pattern: [] } : null);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [tree?.gameId, site.openingLabels]);
  const reviewOpening = openingFromRecord ?? matchOpeningLabel(stonesOf(moves), site.openingLabels);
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

  // 局面分析：只看直播棋盘（自己看时不显示）；结果所有人都能看到
  const analyses = live?.analyses ?? [];
  const an: ReviewAnalysis | undefined = !own && live ? analyses.find((a) => a.node === live.tree.cursor) : undefined;
  const pending = analyses.some((a) => a.status === 'queued' || a.status === 'running');
  const [pvOn, setPvOn] = useState(false);
  // 分享这盘：微信里整页跳到棋谱页；微信外系统分享 / 复制链接
  const [note, setNote] = useState('');
  const share = async (gameId: string, title: string) => {
    const out = await shareGame(gameId, room.id, title);
    setNote(shareToast[out]);
    if (shareToast[out]) window.setTimeout(() => setNote(''), 2500);
  };
  const side = depth % 2 === 0 ? '黑' : '白';
  const pct = (w: number) => `${Math.round(w * 100)}%`;
  const verdict = (p: { winrate: number; mate?: number }) =>
    p.mate !== undefined ? (p.mate > 0 ? `${side}必胜（${p.mate} 手内）` : `${side}必败`) : `${side}胜率 ${pct(p.winrate)}`;
  const done = an?.status === 'done' ? an : undefined;
  const hints = done ? done.points.map((p, i) => ({ x: p.x, y: p.y, rank: i, text: p.mate !== undefined ? (p.mate > 0 ? '胜' : '负') : pct(p.winrate).replace('%', '') })) : undefined;
  const pvGhosts =
    done && pvOn && done.points[0]
      ? done.points[0].pv.slice(1, 9).map((p, i) => ({ x: p.x, y: p.y, stone: ((depth + 1 + i) % 2 === 0 ? 'black' : 'white') as Stone, label: String(i + 2) }))
      : undefined;
  // 计算中：倒计时（用本机时间从看到“计算中”算起）
  const [runningSince, setRunningSince] = useState<number | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (an?.status !== 'running') {
      setRunningSince(null);
      return;
    }
    setRunningSince(Date.now());
    const t = window.setInterval(() => setTick((x) => x + 1), 500);
    return () => window.clearInterval(t);
  }, [an?.status, an?.node]);
  const secsLeft = an && runningSince ? Math.max(0, Math.ceil(an.seconds - (Date.now() - runningSince) / 1000)) : 0;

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
        <button class="btn btn-sm" onClick={() => (history ? setHistory(null) : loadHistory())}>
          {history ? '收起历史对局' : '历史对局'}
        </button>
        {tree?.gameId ? (
          <button class="btn btn-sm" onClick={() => share(tree.gameId!, `五子棋 · 第 ${live?.gameNumber ?? room.game?.number ?? ''} 局棋谱`)}>
            分享这盘
          </button>
        ) : null}
      </div>
      {note ? <span class="tiny" style={{ color: 'var(--ok)' }} aria-live="polite">{note}</span> : null}

      {history ? (
        <div class="stack" style={{ gap: '4px', maxHeight: '180px', overflowY: 'auto' }}>
          {isReviewer ? (
            <button class="chip" style={{ textAlign: 'left' }} onClick={() => (op({ op: 'load', gameId: null }), setHistory(null))}>
              空棋盘摆谱
            </button>
          ) : (
            <span class="tiny muted">{site.web.features.historyStudy ? '点一局在自己这里复盘，不影响别人；坐上复盘位可以摆给大家看' : '坐上复盘位可以把历史对局摆到棋盘上'}</span>
          )}
          {history.length === 0 ? <span class="tiny muted">还没有下完的对局</span> : null}
          {history.map((g) => (
            <div key={g.id} class="row" style={{ gap: '6px' }}>
              <button
                class="chip grow"
                style={{ textAlign: 'left' }}
                disabled={!isReviewer && !site.web.features.historyStudy}
                onClick={() => (isReviewer ? (op({ op: 'load', gameId: g.id }), setHistory(null)) : void openStudy(g))}
              >
                第 {g.number} 局{g.openingName ? ` · ${g.openingName}` : ''} · {g.roster[0].map((id) => g.nicknames[id] ?? '?').join('、')} 对 {g.roster[1].map((id) => g.nicknames[id] ?? '?').join('、')} · {g.moves} 手
                {g.result ? ` · ${g.result.kind === 'draw' ? '和棋' : `${TEAM_NAMES[g.result.winner]}胜`}` : ' · 未结束'}
              </button>
              <button class="btn btn-sm" style={{ flex: 'none' }} aria-label={`分享第 ${g.number} 局`} onClick={() => share(g.id, `五子棋 · 第 ${g.number} 局棋谱`)}>
                分享这盘
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {tree ? (
        <>
          <div class="review-board-wrap" style={{ position: 'relative' }}>
            <OpeningBadge label={reviewOpening} />
            <Board
              stones={stonesOf(moves)}
              showNumbers={showNumbers}
              marks={marks}
              hints={hints}
              ghosts={pvGhosts}
              onPick={canOperate ? (p) => act((t) => reviewPlay(t, p), { op: 'play', x: p.x, y: p.y }) : undefined}
            />
          </div>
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
            <button class={`btn btn-sm${showNumbers ? ' btn-primary' : ''}`} aria-pressed={showNumbers} onClick={() => setShowNumbers(!showNumbers)}>
              手数
            </button>
          </div>
          {live && !own && analysisOn ? (
            <div class="stack" style={{ gap: '6px' }}>
              {isReviewer ? (
                <button class="btn btn-sm" style={{ minHeight: '40px' }} disabled={pending || !!done} onClick={() => op({ op: 'analyze' })}>
                  {done ? '已分析这个局面' : pending ? '分析中…' : '局面分析（AI 算约 10 秒）'}
                </button>
              ) : null}
              {an?.status === 'queued' ? <span class="small muted" aria-live="polite">排队中{an.ahead > 0 ? `，前面还有 ${an.ahead} 个` : '…'}</span> : null}
              {an?.status === 'running' ? <span class="small muted" aria-live="polite">AI 正在分析…{secsLeft > 0 ? ` 约 ${secsLeft} 秒` : ' 马上好'}</span> : null}
              {an?.status === 'failed' ? <span class="small" style={{ color: '#b42318' }}>分析失败，可以再点一次</span> : null}
              {done ? (
                <div class="stack" style={{ gap: '4px' }} aria-live="polite">
                  {done.points.map((p, i) => (
                    <div key={i} class="row small" style={{ gap: '8px' }}>
                      <span class="bold" style={{ width: '40px', color: i === 0 ? 'var(--ok)' : 'var(--muted)' }}>
                        {i === 0 ? '最佳' : `候选 ${i}`}
                      </span>
                      <span class="bold num" style={{ width: '36px' }}>
                        {toCoord(p)}
                      </span>
                      <span class="grow">{verdict(p)}</span>
                    </div>
                  ))}
                  <div class="row" style={{ gap: '8px' }}>
                    {done.points[0] && done.points[0].pv.length > 1 ? (
                      <button class={`chip btn-sm${pvOn ? ' on' : ''}`} style={{ minHeight: '30px' }} aria-pressed={pvOn} onClick={() => setPvOn(!pvOn)}>
                        后续变化
                      </button>
                    ) : null}
                    <span class="tiny muted grow">{done.strong ? `轮到${side}走 · 胜率是${side}方的` : 'AI 引擎暂时不可用，这是简易估算，仅供参考'}</span>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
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
          {study ? (
            <StudyOverlay title={study.title} onClose={() => setStudy(null)}>
              <StudyBoard initial={study.tree} rule={study.rule} hasGame roomId={room.id} autoAt={study.autoAt} />
            </StudyOverlay>
          ) : null}
          <span class="tiny muted">
            {canOperate ? '点棋盘往下摆（自动黑白交替），可以形成新的分支' : live?.by ? '正在直播复盘，可以点“自己看”自己翻' : '坐上复盘位就能操作'}
          </span>
        </>
      ) : null}
    </div>
  );
}
