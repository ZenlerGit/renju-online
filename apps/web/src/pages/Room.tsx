import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  getRule,
  listRules,
  MAX_TEAM_SIZE,
  MAX_UNDO_LIMIT,
  OPENINGS,
  TEAM_NAMES,
  toCoord,
  BOT_LEVELS,
  BOT_LEVEL_NAMES,
  type ChatMode,
  type ConfigPatch,
  type GameConfig,
  type GameResult,
  type GameView,
  type RequestKind,
  type Point,
  type RoomView,
  type SeatView,
  type TeamId,
} from '@renju/core';
import { RoomClient, type ConnState } from '../net.ts';
import { getForbiddenHints, getNickname, getUserId, rememberRoom, setForbiddenHints, setNickname } from '../identity.ts';
import { Board as BoardModel, FORBIDDEN_NAMES, type ForbiddenKind } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { useOpeningInput } from '../components/Opening.tsx';
import { ReviewPanel } from '../components/Review.tsx';
import { isMuted, playStone, playTurn, setMuted, unlockAudio } from '../sound.ts';
import { ChatPanel } from '../components/Chat.tsx';
import { InviteCard, InviteDialog } from '../components/Invite.tsx';
import { CHAT_HISTORY, type ChatMessage } from '@renju/core';

const TEAM_COLOR = ['var(--team-a)', 'var(--team-b)'] as const;
const CHAT_MODES: [ChatMode, string][] = [
  ['single', '一个频道'],
  ['split', '观众与玩家分开'],
  ['team', '加上队内频道'],
];

function configSummary(c: GameConfig): string {
  const opening = c.opening === 'none' ? '' : ` · ${OPENINGS.find((o) => o.id === c.opening)?.name}`;
  return `${c.teamSizes[0]} 对 ${c.teamSizes[1]} · ${getRule(c.rule).name}${opening} · 局时 ${Math.round(c.clock.gameSeconds / 60)} 分 / 步时 ${c.clock.moveSeconds} 秒 / 加 ${c.clock.incrementSeconds} 秒 · 悔棋 ${c.undoLimit} 次`;
}

const REQUEST_NAMES: Record<RequestKind, string> = { undo: '悔棋', draw: '和棋', resign: '认输' };

/** 毫秒 → m:ss */
function fmt(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 每 250 毫秒刷新一次，用于倒计时 */
function useTicker(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}


/** 黑棋的禁手点（只在局面变化时重新计算） */
const hintCache = { key: '', points: [] as (Point & { kind: ForbiddenKind })[] };
function forbiddenPoints(g: GameView): (Point & { kind: ForbiddenKind })[] {
  const key = g.id + ':' + g.moves.map((m) => m.x * 15 + m.y).join(',');
  if (hintCache.key === key) return hintCache.points;
  const board = new BoardModel();
  for (const m of g.moves) board.place(m.x, m.y, m.stone);
  const rule = getRule(g.config.rule);
  const points: (Point & { kind: ForbiddenKind })[] = [];
  for (let y = 0; y < board.size; y++) {
    for (let x = 0; x < board.size; x++) {
      if (!board.isEmpty(x, y)) continue;
      const kind = rule.forbidden(board, x, y, 'black');
      if (kind) points.push({ x, y, kind });
    }
  }
  hintCache.key = key;
  hintCache.points = points;
  return points;
}

function resultText(g: GameView): { title: string; sub: string } {
  const r = g.result as GameResult;
  if (r.kind === 'draw') return { title: '和棋', sub: r.reason === 'board-full' ? '棋盘下满' : '双方同意和棋' };
  const why = { five: '连成五子', resign: '对方认输', forbidden: `对方禁手（${r.forbidden ? FORBIDDEN_NAMES[r.forbidden] : ''}）`, timeout: '对方超时' }[r.reason];
  return { title: `${TEAM_NAMES[r.winner]}获胜`, sub: `${why} · 共 ${g.moves.length} 手` };
}

export function RoomPage({ roomId }: { roomId: string }) {
  const me = getUserId();
  const [room, setRoom] = useState<RoomView | null>(null);
  const [conn, setConn] = useState<ConnState>('connecting');
  const [fatal, setFatal] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [preview, setPreview] = useState<Point | null>(null);
  const [showNumbers, setShowNumbers] = useState(false);
  const [sheet, setSheet] = useState<'none' | 'settings' | 'invite' | 'rename' | 'member' | 'resign' | 'seat'>('none');
  const [seatTarget, setSeatTarget] = useState<{ team: TeamId; seat: number; bot: boolean } | null>(null);
  const [memberTarget, setMemberTarget] = useState<{ userId: string; nickname: string } | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [hintsOn, setHintsOn] = useState(getForbiddenHints());
  const [muted, setMutedState] = useState(isMuted());
  const lastMoves = useRef<{ game: string; n: number } | null>(null);
  const wasMyTurn = useRef(false);
  const [resultFor, setResultFor] = useState<string | null>(null);
  const client = useRef<RoomClient | null>(null);
  const toastTimer = useRef<number>();
  const lastStatus = useRef<RoomView['status'] | null>(null);
  /** 本机时钟与服务端的差（本机 - 服务端） */
  const skew = useRef(0);

  const flash = (text: string) => {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2500);
  };

  useEffect(() => {
    rememberRoom(roomId);
    const c = new RoomClient(roomId, () => ({ userId: me, nickname: getNickname() }), {
      onRoom: (r) => {
        // 对局刚结束：弹出结果
        if (lastStatus.current === 'playing' && r.status === 'waiting' && r.game?.result) setResultFor(r.game.id);
        lastStatus.current = r.status;
        skew.current = Date.now() - r.now;
        setRoom(r);
      },
      onState: setConn,
      onError: (m) => flash(m),
      onChat: (msgs, reset) => setChat((old) => (reset ? msgs : [...old, ...msgs].slice(-CHAT_HISTORY * 2))),
      onFatal: (reason) =>
        setFatal(
          {
            'no-room': '房间不存在',
            kicked: '你被房主请出了房间',
            replaced: '你在另一个页面打开了这个房间，这里已断开',
            version: '页面版本过旧，请刷新',
          }[reason],
        ),
    });
    client.current = c;
    return () => c.stop();
  }, [roomId]);

  const send = (msg: Parameters<RoomClient['send']>[0]) => client.current?.send(msg);

  const game = room?.game ?? null;
  const playing = room?.status === 'playing';
  const turn = playing ? game?.turn ?? null : null;
  const myTurn = !!turn && turn.userId === me;
  const isHost = room?.hostId === me;
  const request = room?.request ?? null;
  const clientNow = useTicker(playing || !!request);
  // 开局阶段的输入（摆子、选颜色、打点、选点）
  const opening = useOpeningInput(game, turn, myTurn, send, (id) => game?.nicknames[id] ?? '?');
  const serverNow = clientNow - skew.current;

  const mySeat = useMemo(() => {
    if (!room) return null;
    for (const t of [0, 1] as const) {
      const i = room.seats[t].findIndex((s) => s?.userId === me);
      if (i >= 0) return { team: t, seat: i };
    }
    return null;
  }, [room, me]);

  useEffect(() => unlockAudio(), []);

  // 约战房（坐满自动开局）：第一次进来时如果有空位，按轮流顺序直接坐下，好友点开链接就能开下
  useEffect(() => {
    if (!room || room.status !== 'waiting' || !room.config.autoStart) return;
    const key = `renju.autosat.${roomId}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, '1');
    if (room.seats.flat().some((s) => s?.userId === me)) return;
    const n = Math.max(room.seats[0].length, room.seats[1].length);
    for (let i = 0; i < n; i++)
      for (const t of [0, 1] as const)
        if (i < room.seats[t].length && !room.seats[t][i]) {
          send({ t: 'sit', team: t, seat: i });
          return;
        }
  }, [room]);

  // 落子音效：同一局里手数增加时响一下（进房间、悔棋、换局不响）
  const moveCount = game?.moves.length ?? 0;
  useEffect(() => {
    const prev = lastMoves.current;
    if (game && prev && prev.game === game.id && moveCount > prev.n) playStone();
    lastMoves.current = game ? { game: game.id, n: moveCount } : null;
  }, [game?.id, moveCount]);

  // 轮到我时提示音
  useEffect(() => {
    if (myTurn && !wasMyTurn.current) playTurn();
    wasMyTurn.current = myTurn;
  }, [myTurn]);

  // 标题：轮到我时提示；页面在后台时闪烁
  useEffect(() => {
    const base = `房间 ${roomId} · 五子棋联机`;
    if (!myTurn) {
      document.title = base;
      return;
    }
    let on = true;
    document.title = '【轮到你了】五子棋联机';
    const id = window.setInterval(() => {
      on = !on || !document.hidden;
      document.title = on ? '【轮到你了】五子棋联机' : '【　　　　】五子棋联机';
    }, 1000);
    return () => {
      window.clearInterval(id);
      document.title = base;
    };
  }, [myTurn, roomId]);

  useEffect(() => {
    if (!myTurn) setPreview(null);
  }, [myTurn]);

  // 好友进来、对局开始了：收起分享弹窗
  useEffect(() => {
    if (playing) setSheet((cur) => (cur === 'invite' ? 'none' : cur));
  }, [playing]);

  if (fatal) {
    return (
      <div class="page" style={{ justifyContent: 'center', alignItems: 'center', padding: '24px', gap: '16px', textAlign: 'center' }}>
        <h1 style={{ margin: 0, fontSize: '22px' }}>{fatal}</h1>
        <span class="muted">房间 {roomId}</span>
        <a class="btn btn-primary" href="/">
          回到首页，新开一局
        </a>
      </div>
    );
  }

  if (!room) {
    return (
      <div class="page" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <span class="muted">{conn === 'reconnecting' ? '连接中断，正在重连…' : '正在进入房间…'}</span>
      </div>
    );
  }

  const stones = (game?.moves ?? []).map((m) => ({ x: m.x, y: m.y, stone: m.stone }));
  // 有禁手规则、轮到黑棋时，计算禁手点：提示（可在“我的设置”里关闭）和落子确认时的警告都用它
  const blackForbidden = playing && game && turn?.stone === 'black' && game.config.rule === 'renju' ? forbiddenPoints(game) : [];
  const previewForbidden = preview && myTurn ? blackForbidden.find((f) => f.x === preview.x && f.y === preview.y) : undefined;
  const allSeats = [...room.seats[0], ...room.seats[1]];
  const filled = allSeats.filter(Boolean).length;
  const allReady = filled === allSeats.length && allSeats.every((s) => s?.ready);
  const myReady = !!(mySeat && room.seats[mySeat.team][mySeat.seat]?.ready);
  const myName = getNickname();
  const nameOf = (id: string) => game?.nicknames[id] ?? allSeats.find((s) => s?.userId === id)?.nickname ?? '?';
  // 计时：当前行动方的已用时间从 turnStart 算起
  const elapsed = game && turn ? Math.max(0, serverNow - game.clock.turnStart) : 0;
  const bankLeft = (t: TeamId) => (game ? game.clock.remaining[t] - (turn?.team === t ? elapsed : 0) : 0);
  const stepLeft = game && turn ? Math.min(game.config.clock.moveSeconds * 1000 - elapsed, bankLeft(turn.team)) : 0;
  const offlineSecs = (t: TeamId, i: number) => {
    const since = room.seats[t][i]?.offlineSince;
    return since ? Math.floor((serverNow - since) / 1000) : 0;
  };
  const chatMode = room.config.chatMode;
  const chatRole = playing && game ? (game.roster[0].includes(me) ? 0 : game.roster[1].includes(me) ? 1 : 'spectator') : 'spectator';
  const targetInGame = !!(playing && game && memberTarget && (game.roster[0].includes(memberTarget.userId) || game.roster[1].includes(memberTarget.userId)));
  const targetSeat = memberTarget ? room.seats.flat().find((s) => s?.userId === memberTarget.userId) : undefined;
  const targetReplaceable = targetInGame && !!targetSeat && !targetSeat.online && !!targetSeat.offlineSince && serverNow - targetSeat.offlineSince >= 60_000;
  const onlineSpectators = room.spectators.filter((s) => s.online);
  const myTeamTurn = !!turn && !!mySeat && turn.team === mySeat.team;
  const undoLeftMine = game && mySeat ? Math.max(0, game.config.undoLimit - game.undoUsed[mySeat.team]) : 0;
  const iAnswer = !!request && request.answerers.includes(me) && !request.approved.includes(me);
  const requestLeft = request ? Math.max(0, request.expiresAt - serverNow) : 0;
  const resignMates = game && mySeat ? game.roster[mySeat.team].filter((id) => id !== me && (() => { const st = room.seats[mySeat.team].find((s) => s?.userId === id); return !!st?.online && !st.bot; })()).length : 0;

  const openMember = (s: { userId: string; nickname: string }) => {
    if (!isHost || s.userId === me) return;
    setMemberTarget(s);
    setSheet('member');
  };

  const hint = !mySeat
    ? '你在观战席，点空位坐下就能参加'
    : filled < allSeats.length
      ? room.config.autoStart
        ? `等待好友加入：还差 ${allSeats.length - filled} 人，坐满自动开局`
        : `等待坐满：还差 ${allSeats.length - filled} 个座位`
      : !allReady
        ? '等待所有人准备'
        : isHost
          ? '全员已准备，可以开始了'
          : '全员已准备，等房主开始';

  return (
    <div class="page">
      <div class="topbar">
        <a class="icon-btn" href="/" aria-label="返回首页">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
        <div class="stack grow" style={{ gap: 0 }}>
          <span class="bold" style={{ fontSize: '16px', letterSpacing: '1px' }}>
            房间 {room.id}
            {playing ? ` · 第 ${stones.length + 1} 手` : ''}
          </span>
          <span class="tiny muted">
            {playing ? '对局中' : '准备中'} · 观战 {room.spectators.length} 人{conn !== 'open' ? ' · 重连中…' : ''}
          </span>
        </div>
        <button
          class="icon-btn"
          aria-label={muted ? '打开声音' : '静音'}
          aria-pressed={muted}
          onClick={() => {
            setMuted(!muted);
            setMutedState(!muted);
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 9v6h4l5 4V5L8 9H4z" />
            {muted ? <path d="M17 9l5 6M22 9l-5 6" /> : <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}
          </svg>
        </button>
        {playing ? (
          <button class="chip btn-sm" onClick={() => setShowNumbers(!showNumbers)}>
            {showNumbers ? '隐藏手数' : '显示手数'}
          </button>
        ) : null}
        <button class="icon-btn" aria-label="邀请好友" title="邀请好友" onClick={() => setSheet('invite')}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
            <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
          </svg>
        </button>
      </div>

      {conn !== 'open' ? <div class="banner">连接中断，正在重连。你的座位会保留。</div> : null}

      {!playing ? (
        <>
          {filled < allSeats.length ? <InviteCard roomId={room.id} autoStart={room.config.autoStart} onShare={() => setSheet('invite')} /> : null}
          <div class="card row pad" style={{ margin: '14px 16px 0', padding: '12px 14px' }}>
            <div class="stack grow" style={{ gap: '2px' }}>
              <span class="tiny muted">本局设置 · 房主 {room.seats.flat().find((s) => s?.userId === room.hostId)?.nickname ?? room.spectators.find((s) => s.userId === room.hostId)?.nickname ?? '（不在线）'}</span>
              <span class="small bold">{configSummary(room.config)}</span>
            </div>
            {isHost ? (
              <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={() => setSheet('settings')}>
                修改
              </button>
            ) : null}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px', padding: '14px 16px 0' }}>
            {([0, 1] as const).map((t) => (
              <div class="stack" style={{ gap: '8px' }} key={t}>
                <div class="row" style={{ gap: '6px' }}>
                  <span class="dot" style={{ background: TEAM_COLOR[t] }} />
                  <span class="bold" style={{ fontSize: '14px', color: TEAM_COLOR[t] }}>
                    {TEAM_NAMES[t]} · {room.config.firstTeam === t ? '先手方' : '后手方'}
                  </span>
                </div>
                {room.seats[t].map((s, i) => (
                  <SeatButton
                    key={i}
                    label={`${t === 0 ? '甲' : '乙'}${i + 1}${s?.userId === room.hostId ? ' · 房主' : ''}`}
                    seat={s}
                    mine={s?.userId === me}
                    team={t}
                    onTap={() => {
                      // 房主点空位：自己坐下或添加机器人；点机器人：移除
                      if (isHost && !playing && (!s || s.bot)) {
                        setSeatTarget({ team: t, seat: i, bot: !!s?.bot });
                        setSheet('seat');
                      } else if (!s) send({ t: 'sit', team: t, seat: i });
                      else if (s.userId === me) send({ t: 'stand' });
                      else if (!s.bot) openMember(s);
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
          <p class="tiny muted" style={{ margin: '8px 16px 0' }}>
            轮流顺序：甲1 → 乙1 → 甲2 → 乙2 → …　点空位坐下，点自己的座位起身
          </p>

          {game?.result ? (
            <div class="card stack" style={{ margin: '14px 16px 0', padding: '12px 14px', gap: '8px' }}>
              <div class="row">
                <span class="bold grow">
                  上一局（第 {game.number} 局）：{resultText(game).title}
                </span>
                <span class="tiny muted">{resultText(game).sub}</span>
              </div>
            </div>
          ) : null}
          <ReviewPanel room={room} me={me} isHost={isHost} send={send} nameOf={nameOf} showNumbers={showNumbers} hintsOn={hintsOn} />

          <Spectators room={room} me={me} onTap={openMember} />
        </>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '8px', padding: '10px 16px 0' }}>
            {([0, 1] as const).map((t) => {
              const active = turn?.team === t;
              return (
                <div key={t} class="card stack" style={{ gap: '6px', padding: '10px 12px', border: active ? `2px solid ${TEAM_COLOR[t]}` : undefined }}>
                  <div class="row" style={{ gap: '6px' }}>
                    <span class="dot" style={{ width: '12px', height: '12px', background: game!.colors[t] === 'black' ? '#1c1b19' : '#fff', boxShadow: '0 0 0 1px #1c1b19' }} />
                    <span class="bold small">
                      {TEAM_NAMES[t]} · 执{game!.colors[t] === 'black' ? '黑' : '白'}
                    </span>
                  </div>
                  <div class="row num" style={{ gap: '8px', alignItems: 'baseline' }}>
                    <span class="bold" style={{ fontSize: '20px', color: bankLeft(t) < 30_000 ? '#c2272d' : 'var(--ink)' }}>{fmt(bankLeft(t))}</span>
                    <span class="tiny muted">局时 · 悔棋剩 {Math.max(0, game!.config.undoLimit - game!.undoUsed[t])}</span>
                  </div>
                  <div class="row" style={{ gap: '4px', flexWrap: 'wrap' }}>
                    {game!.roster[t].map((id, i) => {
                      const on = active && turn?.seat === i;
                      const online = room.seats[t][i]?.online;
                      return (
                        <button
                          key={id}
                          class="tiny"
                          disabled={!isHost || id === me}
                          onClick={() => openMember({ userId: id, nickname: nameOf(id) })}
                          style={{ border: 'none', padding: '1px 8px', borderRadius: '999px', background: on ? TEAM_COLOR[t] : 'var(--chip)', color: on ? '#fff' : online === false ? 'var(--faint)' : 'var(--ink)' }}
                        >
                          {id === me ? '我' : nameOf(id)}
                          {online === false ? `（掉线${offlineSecs(t, i) >= 60 ? ' 超过 1 分钟' : ''}）` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {turn ? (
            <div class="turnbar" style={{ background: TEAM_COLOR[turn.team] }}>
              <span>
                {myTurn ? '轮到你了' : `轮到 ${nameOf(turn.userId)}`}（{TEAM_NAMES[turn.team]} · {turn.opening ? '开局' : turn.stone === 'black' ? '黑' : '白'}）
              </span>
              <span class="num" style={{ fontSize: '18px', padding: '0 8px', borderRadius: '8px', background: stepLeft < 10_000 ? '#c2272d' : 'rgba(255,255,255,0.18)' }} aria-label="本步剩余时间">
                {fmt(stepLeft)}
              </span>
            </div>
          ) : null}

          {request && !iAnswer && (request.kind !== 'resign' || mySeat?.team === request.team) ? (
            <div class="banner num" style={{ background: 'var(--chip)', color: 'var(--ink)' }}>
              {request.by === me ? '你' : nameOf(request.by)} {request.kind === 'resign' ? '提议认输，等待队友同意' : `请求${REQUEST_NAMES[request.kind]}，等待${TEAM_NAMES[request.team === 0 ? 1 : 0]}回应`}… {Math.ceil(requestLeft / 1000)} 秒
            </div>
          ) : null}

          <div class="board-wrap">
            <Board
              stones={stones}
              showNumbers={showNumbers}
              marks={hintsOn && myTurn && !opening ? blackForbidden : undefined}
              ghosts={opening?.ghosts}
              preview={preview && turn && !opening ? { ...preview, stone: turn.stone } : null}
              onPick={
                opening
                  ? opening.onPick
                  : myTurn
                  ? (p) => {
                      if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
                      setPreview(p);
                    }
                  : undefined
              }
            />
          </div>

          <div style={{ padding: '10px 16px 0', minHeight: '56px' }}>
            {opening ? (
              opening.panel
            ) : preview && myTurn ? (
              <div class="card row" style={{ padding: '8px 8px 8px 14px' }}>
                <span class="grow">
                  落子于 <b>{toCoord(preview)}</b>？
                  {previewForbidden ? (
                    <span class="small" style={{ display: 'block', color: '#c2272d', fontWeight: 700 }}>
                      这是禁手（{FORBIDDEN_NAMES[previewForbidden.kind]}），落下即判负
                    </span>
                  ) : null}
                </span>
                <button class="btn" onClick={() => setPreview(null)}>
                  取消
                </button>
                <button
                  class="btn btn-primary"
                  style={{ padding: '0 22px' }}
                  disabled={!!request && request.kind !== 'resign'}
                  onClick={() => {
                    send({ t: 'move', x: preview.x, y: preview.y });
                    setPreview(null);
                  }}
                >
                  确定
                </button>
              </div>
            ) : (
              <div class="row">
                <span class="small muted grow">{myTurn ? '点棋盘选位置，再点“确定”落子' : mySeat ? '等待对方落子' : '观战中'}</span>
                {mySeat ? (
                  <>
                    <button class="btn btn-sm" style={{ minHeight: '40px' }} disabled={!myTeamTurn || !!request || undoLeftMine === 0 || stones.length - 2 < (game?.openingMoves ?? 0)} onClick={() => send({ t: 'undo' })}>
                      悔棋 {undoLeftMine}
                    </button>
                    <button class="btn btn-sm" style={{ minHeight: '40px' }} disabled={!myTeamTurn || !!request} onClick={() => send({ t: 'draw' })}>
                      和棋
                    </button>
                    <button class="btn btn-sm" style={{ minHeight: '40px' }} disabled={!!request} onClick={() => setSheet('resign')}>
                      认输
                    </button>
                  </>
                ) : null}
              </div>
            )}
          </div>
          <Spectators room={room} me={me} onTap={openMember} />
        </>
      )}

      <ChatPanel
        messages={chat}
        mode={chatMode}
        role={chatRole}
        playing={playing}
        me={me}
        muted={room.muted.includes(me)}
        gameId={playing ? game?.id ?? null : null}
        onSend={(channel, text) => send({ t: 'chat', channel, text })}
        onModeChange={isHost ? (m) => send({ t: 'config', patch: { chatMode: m } }) : undefined}
      />

      {playing && mySeat ? null : (
        <button
          class="tiny muted"
          style={{ border: 'none', background: 'none', minHeight: '32px', margin: '-8px auto 12px' }}
          onClick={() => {
            send({ t: 'leave' });
            window.setTimeout(() => {
              client.current?.stop();
              location.href = '/';
            }, 150);
          }}
        >
          离开房间{isHost ? '（房主会转给其他人）' : ''}
        </button>
      )}

      {!playing ? (
        <div class="bottombar">
          <span class="small muted" style={{ textAlign: 'center' }}>
            {hint}
          </span>
          {/* 约战房还没坐满：坐满会自动开局，不需要准备和开始按钮 */}
          {room.config.autoStart && filled < allSeats.length ? null : (
          <div class="row">
            {mySeat ? (
              <button class={`btn grow ${myReady ? 'btn-ok-soft' : 'btn-ok'}`} style={{ height: '48px' }} onClick={() => send({ t: 'ready', ready: !myReady })}>
                {myReady ? '取消准备' : '准备'}
              </button>
            ) : null}
            {isHost ? (
              <button class="btn btn-primary grow" style={{ height: '48px' }} disabled={!allReady} onClick={() => send({ t: 'start' })}>
                开始对局
              </button>
            ) : null}
          </div>
          )}
          <button class="tiny muted" style={{ border: 'none', background: 'none', minHeight: '28px' }} onClick={() => setSheet('rename')}>
            我的昵称：{myName}（点击修改）
          </button>
        </div>
      ) : null}

      {sheet === 'settings' ? <SettingsSheet config={room.config} onClose={() => setSheet('none')} onSave={(patch) => send({ t: 'config', patch })} /> : null}

      {sheet === 'invite' ? (
        <InviteDialog roomId={room.id} onClose={() => setSheet('none')} />
      ) : null}

      {sheet === 'rename' ? (
        <RenameDialog
          current={myName}
          hints={hintsOn}
          onHints={(on) => {
            setForbiddenHints(on);
            setHintsOn(on);
          }}
          onClose={() => setSheet('none')}
          onSave={(n) => {
            const clean = setNickname(n);
            if (clean) send({ t: 'rename', nickname: clean });
            setSheet('none');
          }}
        />
      ) : null}

      {sheet === 'seat' && seatTarget ? (
        <div class="overlay" onClick={() => setSheet('none')}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <span class="bold" style={{ fontSize: '17px' }}>
              {TEAM_NAMES[seatTarget.team]} {seatTarget.seat + 1} 号位
            </span>
            {seatTarget.bot ? (
              <button
                class="btn btn-block"
                onClick={() => {
                  send({ t: 'removeBot', team: seatTarget.team, seat: seatTarget.seat });
                  setSheet('none');
                }}
              >
                移除机器人
              </button>
            ) : (
              <>
                <button
                  class="btn btn-block"
                  onClick={() => {
                    send({ t: 'sit', team: seatTarget.team, seat: seatTarget.seat });
                    setSheet('none');
                  }}
                >
                  我坐这里
                </button>
                <span class="small muted">或者让机器人来坐（队伍缺人时补位）：</span>
                <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
                  {BOT_LEVELS.map((lv) => (
                    <button
                      key={lv}
                      class="chip btn-sm"
                      onClick={() => {
                        send({ t: 'addBot', team: seatTarget.team, seat: seatTarget.seat, level: lv });
                        setSheet('none');
                      }}
                    >
                      机器人·{BOT_LEVEL_NAMES[lv]}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}

      {sheet === 'member' && memberTarget ? (
        <div class="overlay" onClick={() => setSheet('none')}>
          <div class="sheet" onClick={(e) => e.stopPropagation()}>
            <span class="bold" style={{ fontSize: '17px' }}>
              {memberTarget.nickname}
            </span>
            <button
              class="btn btn-block"
              onClick={() => {
                send({ t: 'transferHost', userId: memberTarget.userId });
                setSheet('none');
              }}
            >
              设为房主
            </button>
            <button
              class="btn btn-block"
              onClick={() => {
                send({ t: 'mute', userId: memberTarget.userId, muted: !room.muted.includes(memberTarget.userId) });
                setSheet('none');
              }}
            >
              {room.muted.includes(memberTarget.userId) ? '解除禁言' : '禁言'}
            </button>
            {targetInGame ? (
              targetReplaceable ? (
                <div class="stack" style={{ gap: '8px' }}>
                  <span class="small muted">已掉线超过 1 分钟，选一位在线观众接替他的座位：</span>
                  {onlineSpectators.length === 0 ? <span class="small muted">现在没有在线的观众</span> : null}
                  {onlineSpectators.map((sp) => (
                    <button
                      key={sp.userId}
                      class="btn btn-block"
                      onClick={() => {
                        send({ t: 'substitute', userId: memberTarget.userId, by: sp.userId });
                        setSheet('none');
                      }}
                    >
                      由 {sp.userId === me ? '我' : sp.nickname} 接替
                    </button>
                  ))}
                </div>
              ) : (
                <span class="small muted">对局中的队员不能请出。掉线超过 1 分钟后，可以由观众接替。</span>
              )
            ) : (
              <button
                class="btn btn-block"
                style={{ color: '#b42318' }}
                onClick={() => {
                  send({ t: 'kick', userId: memberTarget.userId });
                  setSheet('none');
                }}
              >
                请出房间
              </button>
            )}
            <button class="btn btn-block" onClick={() => setSheet('none')}>
              取消
            </button>
          </div>
        </div>
      ) : null}

      {sheet === 'resign' ? (
        <div class="overlay" onClick={() => setSheet('none')}>
          <div class="dialog" onClick={(e) => e.stopPropagation()}>
            <span class="bold" style={{ fontSize: '18px' }}>
              确定认输吗？
            </span>
            <span class="small muted">
              {resignMates > 0 ? `需要在线的 ${resignMates} 位队友都同意，` : ''}认输后本局结束，{mySeat ? TEAM_NAMES[mySeat.team] : ''}判负。
            </span>
            <div class="row">
              <button class="btn grow" onClick={() => setSheet('none')}>
                再想想
              </button>
              <button
                class="btn btn-primary grow"
                onClick={() => {
                  send({ t: 'resign' });
                  setSheet('none');
                }}
              >
                认输
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {resultFor && game?.id === resultFor && game.result ? (
        <div class="overlay" onClick={() => setResultFor(null)}>
          <div class="dialog" onClick={(e) => e.stopPropagation()}>
            <span class="bold" style={{ fontSize: '22px' }}>
              {resultText(game).title}
            </span>
            <span class="small muted">{resultText(game).sub}</span>
            <span class="small">下一局自动交换先后手，{mySeat ? '点“准备”就能再来一局' : '想参加就点空位坐下'}。</span>
            <button class="btn btn-primary btn-block" onClick={() => setResultFor(null)}>
              好的
            </button>
          </div>
        </div>
      ) : null}

      {request && iAnswer && playing ? (
        <div class="overlay">
          <div class="dialog num">
            <span class="bold" style={{ fontSize: '18px' }}>
              {nameOf(request.by)} {request.kind === 'resign' ? '提议认输' : `请求${REQUEST_NAMES[request.kind]}`}
            </span>
            <span class="small muted">
              {request.kind === 'undo'
                ? '同意后撤回双方各最近一手，由原来的人重新下。'
                : request.kind === 'draw'
                  ? '同意后本局以和棋结束。'
                  : '需要队友全部同意，本局判负。'}
              计时不暂停，{Math.ceil(requestLeft / 1000)} 秒内不回应视为拒绝。
            </span>
            <div class="row">
              <button class="btn grow" onClick={() => send({ t: 'answer', accept: false })}>
                拒绝
              </button>
              <button class="btn btn-primary grow" onClick={() => send({ t: 'answer', accept: true })}>
                同意
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? <div class="toast">{toast}</div> : null}
    </div>
  );
}

function SeatButton({ label, seat, mine, team, onTap }: { label: string; seat: SeatView | null; mine: boolean; team: TeamId; onTap: () => void }) {
  const cls = `seat${!seat ? ' empty' : ''}${mine ? (team === 0 ? ' mine-a' : ' mine-b') : ''}`;
  return (
    <button class={cls} onClick={onTap}>
      <span class="tiny muted">{label}</span>
      <span style={{ fontSize: '15px', fontWeight: 500 }} class={seat && !seat.online ? 'offline' : ''}>
        {seat ? (mine ? `我（${seat.nickname}）` : seat.nickname) : '空位 · 点击坐下'}
      </span>
      {seat ? (
        <span class="tiny" style={{ color: !seat.online ? 'var(--faint)' : seat.ready ? 'var(--ok)' : 'var(--faint)' }}>
          {seat.bot ? '机器人 · 已准备' : !seat.online ? '掉线' : seat.ready ? '已准备' : '未准备'}
        </span>
      ) : null}
    </button>
  );
}

function Spectators({ room, me, onTap }: { room: RoomView; me: string; onTap: (s: { userId: string; nickname: string }) => void }) {
  return (
    <div class="stack" style={{ margin: '14px 16px 16px', gap: '8px' }}>
      <span class="bold" style={{ fontSize: '14px' }}>
        观战席 · {room.spectators.length} 人
      </span>
      <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
        {room.spectators.length === 0 ? <span class="small muted">暂时没有观众</span> : null}
        {room.spectators.map((s) => (
          <button
            key={s.userId}
            class={`chip btn-sm${s.online ? '' : ' offline'}`}
            style={{ minHeight: '30px' }}
            onClick={() => onTap(s)}
          >
            {s.userId === me ? `我（${s.nickname}）` : s.nickname}
            {s.userId === room.hostId ? ' · 房主' : ''}
            {room.muted.includes(s.userId) ? ' · 禁言' : ''}
          </button>
        ))}
      </div>
    </div>
  );
}

function Stepper({ label, value, unit, onChange, min, max, step = 1 }: { label: string; value: number; unit: string; onChange: (v: number) => void; min: number; max: number; step?: number }) {
  return (
    <div class="row" style={{ gap: '10px' }}>
      <span class="grow" style={{ fontSize: '15px' }}>
        {label}
      </span>
      <button class="btn btn-sm" aria-label={`${label}减少`} style={{ width: '44px', height: '36px' }} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>
        −
      </button>
      <span class="bold num" style={{ width: '60px', textAlign: 'center' }}>
        {value} {unit}
      </span>
      <button class="btn btn-sm" aria-label={`${label}增加`} style={{ width: '44px', height: '36px' }} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>
        +
      </button>
    </div>
  );
}

function SettingsSheet({ config, onClose, onSave }: { config: GameConfig; onClose: () => void; onSave: (p: ConfigPatch) => void }) {
  const [c, setC] = useState<GameConfig>(structuredClone(config));
  const set = (patch: Partial<GameConfig>) => setC({ ...c, ...patch });
  const setClock = (patch: Partial<GameConfig['clock']>) => setC({ ...c, clock: { ...c.clock, ...patch } });
  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>
            对局设置
          </span>
          <button
            class="btn btn-sm btn-primary"
            onClick={() => {
              onSave({ teamSizes: c.teamSizes, rule: c.rule, opening: c.opening, clock: c.clock, chatMode: c.chatMode, undoLimit: c.undoLimit, autoStart: c.autoStart });
              onClose();
            }}
          >
            完成
          </button>
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">人数（每队 1–{MAX_TEAM_SIZE} 人）</span>
          <Stepper label="甲队" unit="人" value={c.teamSizes[0]} min={1} max={MAX_TEAM_SIZE} onChange={(v) => set({ teamSizes: [v, c.teamSizes[1]] })} />
          <Stepper label="乙队" unit="人" value={c.teamSizes[1]} min={1} max={MAX_TEAM_SIZE} onChange={(v) => set({ teamSizes: [c.teamSizes[0], v] })} />
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">禁手</span>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            {listRules().map((r) => (
              <button key={r.id} class={`chip${c.rule === r.id ? ' on' : ''}`} disabled={!r.available} onClick={() => set({ rule: r.id })}>
                {r.name}
                {r.available ? '' : '（即将推出）'}
              </button>
            ))}
          </div>
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">开局规则</span>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            {OPENINGS.map((o) => (
              <button key={o.id} class={`chip${c.opening === o.id ? ' on' : ''}`} disabled={!o.available} onClick={() => set({ opening: o.id })}>
                {o.name}
              </button>
            ))}
          </div>
          <span class="tiny muted">灰色的规则正在开发中</span>
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">计时（超时判负，最大 999）</span>
          <Stepper label="局时（每队共用）" unit="分" value={Math.round(c.clock.gameSeconds / 60)} min={1} max={999} onChange={(v) => setClock({ gameSeconds: v * 60 })} />
          <Stepper label="步时" unit="秒" value={c.clock.moveSeconds} min={5} max={999} step={5} onChange={(v) => setClock({ moveSeconds: v })} />
          <Stepper label="每步加秒" unit="秒" value={c.clock.incrementSeconds} min={0} max={999} onChange={(v) => setClock({ incrementSeconds: v })} />
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">开局方式</span>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            <button class={`chip${c.autoStart ? ' on' : ''}`} onClick={() => set({ autoStart: true })}>
              坐满自动开局
            </button>
            <button class={`chip${!c.autoStart ? ' on' : ''}`} onClick={() => set({ autoStart: false })}>
              全员准备后房主开始
            </button>
          </div>
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">悔棋（每次撤回双方各一手；请求即消耗，被拒绝也算）</span>
          <Stepper label="每队每局" unit="次" value={c.undoLimit} min={0} max={MAX_UNDO_LIMIT} onChange={(v) => set({ undoLimit: v })} />
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">聊天模式</span>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            {CHAT_MODES.map(([id, label]) => (
              <button key={id} class={`chip${c.chatMode === id ? ' on' : ''}`} onClick={() => set({ chatMode: id })}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function RenameDialog({
  current,
  hints,
  onHints,
  onSave,
  onClose,
}: {
  current: string;
  hints: boolean;
  onHints: (on: boolean) => void;
  onSave: (n: string) => void;
  onClose: () => void;
}) {
  const [advanced, setAdvanced] = useState(false);
  const [v, setV] = useState(current);
  return (
    <div class="overlay" onClick={onClose}>
      <form
        class="dialog"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSave(v);
        }}
      >
        <label for="nick" class="bold" style={{ fontSize: '17px' }}>
          我的设置
        </label>
        <input id="nick" class="input" maxLength={12} value={v} onInput={(e) => setV((e.currentTarget as HTMLInputElement).value)} />
        <span class="tiny muted">1–12 个字，可以重名</span>
        <button type="button" class="tiny muted" style={{ border: 'none', background: 'none', minHeight: '28px' }} aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
          高级设置 {advanced ? '▲' : '▼'}
        </button>
        {advanced ? (
          <label class="row small" style={{ justifyContent: 'center' }}>
            <input type="checkbox" checked={hints} onChange={(e) => onHints((e.currentTarget as HTMLInputElement).checked)} />
            有禁手对局中，轮到我下黑棋时标出禁手点
          </label>
        ) : null}
        <div class="row">
          <button type="button" class="btn grow" onClick={onClose}>
            取消
          </button>
          <button type="submit" class="btn btn-primary grow">
            保存
          </button>
        </div>
      </form>
    </div>
  );
}
