import { Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'preact/hooks';
import {
  getRule,
  MAX_TEAM_SIZE,
  RULE_CHOICES,
  ruleChoiceOf,
  configSummary,
  versusLabel,
  TEAM_NAMES,
  toCoord,
  BOT_LEVELS,
  BOT_LEVEL_NAMES,
  RULE_GROUPS,
  botLevelsForRule,
  type ConfigPatch,
  type GameConfig,
  type GameResult,
  type GameView,
  type RequestKind,
  type Point,
  type RoomView,
  type SeatView,
  type TeamId,
  isBotId,
  avatarImage,
  EMOTE_KINDS,
  type EmoteKind,
} from '@renju/core';
import { RoomClient, type ConnState } from '../net.ts';
import { getAvatar, getForbiddenHints, getNickname, getUserId, getViewPref, hasForbiddenHintsPref, rememberRoom, setForbiddenHints, setViewPref } from '../identity.ts';
import { Board as BoardModel, FORBIDDEN_NAMES, FORCED_TEXT, FORCED_TEXT_OTHER, type ForbiddenKind, type ForcedMoves } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { OpeningBadge } from '../components/OpeningBadge.tsx';
import { matchOpeningLabel } from '@renju/core';
import { useOpeningInput } from '../components/Opening.tsx';
import { HistoryDialog } from '../components/HistoryDialog.tsx';
import { Presence, lastTapRect } from '../components/Presence.tsx';
import { leaveTo } from '../pageFx.ts';
import { AvatarCircle } from '../components/Profile.tsx';
import { PROP_KINDS, ghostAvatar, playProp } from '../props/play.ts';
import { EMOTE_MS, playEmote } from '../props/emote.ts';
import { playMoveFx } from '../props/move.ts';
import { propSound, unlockPropSound } from '../props/sound.ts';
import { useSite } from '../site.ts';
import { applyDefaultSound, playVoice, isMuted, playStone, playTurn, setMuted, unlockAudio } from '../sound.ts';
import { ResultFx } from '../components/ResultFx.tsx';
import { ChatPanel } from '../components/Chat.tsx';
import { InviteDialog, inWeChat, inviteTitle } from '../components/Invite.tsx';
import { Guide, guideSeen, HostNote, markGuideSeen, WeChatMenuArt, type GuideStep } from '../components/Guide.tsx';
import { CHAT_HISTORY, voiceUrl, type ChatMessage } from '@renju/core';
import { RuleHelpButton } from '../components/RuleHelp.tsx';
import { RoomHistory } from '../components/RoomHistory.tsx';
import { shareGame, shareToast } from '../shareGame.ts';

const TEAM_COLOR = ['var(--team-a)', 'var(--team-b)'] as const;

/** 聊天气泡、弹幕停留多久 */
const SAY_MS = 6000;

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

/** 局后自由棋盘上黑棋的禁手点（只在棋盘变化时重新计算） */
const freeHintCache = { key: '', points: [] as Point[] };
function freeForbidden(moves: readonly (Point & { stone: 'black' | 'white' })[]): Point[] {
  const key = moves.map((m) => m.x * 15 + m.y).join(',');
  if (freeHintCache.key === key) return freeHintCache.points;
  const board = new BoardModel();
  for (const m of moves) board.place(m.x, m.y, m.stone);
  const rule = getRule('renju');
  const points: Point[] = [];
  for (let y = 0; y < board.size; y++) for (let x = 0; x < board.size; x++) if (board.isEmpty(x, y) && rule.forbidden(board, x, y, 'black')) points.push({ x, y });
  freeHintCache.key = key;
  freeHintCache.points = points;
  return points;
}

/** 反向五子棋：轮到的一方的强制着法（只在局面变化时重新计算）；自由落子为 null */
const forcedCache = { key: '', value: null as ForcedMoves | null };
function forcedFor(g: GameView, stone: 'black' | 'white'): ForcedMoves | null {
  const rule = getRule(g.config.rule);
  if (!rule.legalMoves) return null;
  const key = g.id + ':' + stone + ':' + g.moves.map((m) => m.x * 15 + m.y).join(',');
  if (forcedCache.key === key) return forcedCache.value;
  const board = new BoardModel();
  for (const m of g.moves) board.place(m.x, m.y, m.stone);
  forcedCache.key = key;
  forcedCache.value = rule.legalMoves(board, stone);
  return forcedCache.value;
}

/** 终局时连成五子的那一串（含最后一手）；不是五连结束的返回 undefined */
function winLineOf(g: GameView): { x: number; y: number }[] | undefined {
  const r = g.result;
  if (!r || r.kind !== 'win' || (r.reason !== 'five' && r.reason !== 'gave-five')) return undefined;
  const last = g.moves[g.moves.length - 1];
  if (!last) return undefined;
  const at = new Map(g.moves.map((m) => [m.x * 15 + m.y, m.stone]));
  const same = (x: number, y: number) => x >= 0 && y >= 0 && x < 15 && y < 15 && at.get(x * 15 + y) === last.stone;
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
    let a = 0;
    while (same(last.x - (a + 1) * dx, last.y - (a + 1) * dy)) a++;
    let b = 0;
    while (same(last.x + (b + 1) * dx, last.y + (b + 1) * dy)) b++;
    if (a + b + 1 >= 5) return Array.from({ length: a + b + 1 }, (_, i) => ({ x: last.x + (i - a) * dx, y: last.y + (i - a) * dy }));
  }
  return undefined;
}

/** team 给出队名（小队名），没给用甲队 / 乙队 */
function resultText(g: GameView, team: (t: TeamId) => string = (t) => TEAM_NAMES[t]): { title: string; sub: string } {
  const r = g.result as GameResult;
  if (r.kind === 'draw') return { title: '和棋', sub: r.reason === 'board-full' ? '棋盘下满' : '双方同意和棋' };
  const why = { five: '连成五子', resign: '对方认输', forbidden: `对方禁手（${r.forbidden ? FORBIDDEN_NAMES[r.forbidden] : ''}）`, timeout: '对方超时', 'gave-five': '对方连成五子' }[r.reason];
  return { title: `${team(r.winner)}获胜`, sub: `${why} · 共 ${g.moves.length} 手` };
}

export function RoomPage({ roomId }: { roomId: string }) {
  const site = useSite();
  const siteRef = useRef(site);
  siteRef.current = site;
  const me = getUserId();
  const [room, setRoom] = useState<RoomView | null>(null);
  const roomRef = useRef<RoomView | null>(null);
  roomRef.current = room;
  const [conn, setConn] = useState<ConnState>('connecting');
  const [fatal, setFatal] = useState<string | null>(null);
  // 房间已解散、并且是点链接进来的（不是输入房间号）：显示这里下过的对局
  const [showHistory, setShowHistory] = useState(false);
  // 记下是不是输入房间号进的，然后把地址栏里的 ?via=id 去掉（微信里转发的是地址栏链接）
  const byId = useMemo(() => {
    const v = new URLSearchParams(location.search).get('via') === 'id';
    if (v) history.replaceState(null, '', location.pathname);
    return v;
  }, []);
  const [toast, setToast] = useState('');
  const [preview, setPreview] = useState<Point | null>(null);
  // 手数、坐标、声音：本机记住；没改过的用后台默认
  const siteDefaults = site.defaults;
  const [showNumbers, setShowNumbersS] = useState(() => getViewPref('numbers') ?? siteDefaults.showNumbers);
  const [showCoords, setShowCoordsS] = useState(() => getViewPref('coords') ?? siteDefaults.showCoords);
  // 特效和语音开关（本机）：有人觉得乱，可以关掉；默认打开
  const [fx, setFxS] = useState(() => ({
    fxMove: getViewPref('fxMove') ?? true,
    fxEmote: getViewPref('fxEmote') ?? true,
    fxProp: getViewPref('fxProp') ?? true,
    voice: getViewPref('voice') ?? true,
  }));
  const fxRef = useRef(fx);
  fxRef.current = fx;
  const setFx = (k: keyof typeof fx, on: boolean) => {
    setFxS((o) => ({ ...o, [k]: on }));
    setViewPref(k, on);
  };
  const setShowNumbers = (on: boolean) => {
    setShowNumbersS(on);
    setViewPref('numbers', on);
  };
  const setShowCoords = (on: boolean) => {
    setShowCoordsS(on);
    setViewPref('coords', on);
  };
  useEffect(() => {
    if (getViewPref('numbers') === null) setShowNumbersS(siteDefaults.showNumbers);
    if (getViewPref('coords') === null) setShowCoordsS(siteDefaults.showCoords);
    if (!hasForbiddenHintsPref()) setHintsOn(siteDefaults.forbiddenHints);
    applyDefaultSound(siteDefaults.sound);
    setMutedState(isMuted());
  }, [siteDefaults.showNumbers, siteDefaults.showCoords, siteDefaults.sound, siteDefaults.forbiddenHints]);
  const [specOpen, setSpecOpen] = useState(false);
  /** 点空位弹出的菜单：哪一队哪个座位 */
  const [seatPick, setSeatPick] = useState<{ team: TeamId; seat: number } | null>(null);
  const [sheet, setSheet] = useState<'none' | 'settings' | 'invite' | 'rename' | 'member' | 'resign' | 'addBot' | 'auto'>('none');
  const [botTeam, setBotTeam] = useState<TeamId>(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [memberTarget, setMemberTarget] = useState<{ userId: string; nickname: string } | null>(null);
  /** 点开成员菜单时那个头像（或名字）的位置：弹框贴着它显示 */
  const [memberAnchor, setMemberAnchor] = useState<DOMRect | null>(null);
  const [propsOpen, setPropsOpen] = useState(false);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  // 聊天收成顶栏图标：关着的时候数未读，新消息在说话人头上冒气泡，不在座位上的人发的就飘弹幕
  const [chatOpen, setChatOpen] = useState(false);
  const chatOpenRef = useRef(false);
  const [unread, setUnread] = useState(0);
  const [recent, setRecent] = useState<ChatMessage[]>([]);
  // 新手引导：第一次进房间（准备阶段）自动出现一次；右下角 ? 可以重看
  const [guideOn, setGuideOn] = useState(false);
  const guideAuto = useRef(false);
  // 第一次轮到自己下时的落子提示
  const [tapTip, setTapTip] = useState(() => !guideSeen('tap'));
  const [hintsOn, setHintsOn] = useState(getForbiddenHints());
  const [muted, setMutedState] = useState(isMuted());
  const [leaveAsk, setLeaveAsk] = useState(false);
  /** 顶栏齿轮：打开的设置弹框贴着齿轮显示 */
  const [prefsAnchor, setPrefsAnchor] = useState<DOMRect | null>(null);
  const lastMoves = useRef<{ game: string; n: number } | null>(null);
  const wasMyTurn = useRef(false);
  const [resultFor, setResultFor] = useState<string | null>(null);
  /** 结算动画正在播的那局；播完才弹结果框 */
  const [fxFor, setFxFor] = useState<string | null>(null);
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
    const c = new RoomClient(roomId, () => ({ userId: me, nickname: getNickname(), avatar: getAvatar() }), {
      onRoom: (r) => {
        // 对局刚结束：弹出结果
        if (lastStatus.current === 'playing' && r.status === 'waiting' && r.game?.result) {
          setResultFor(r.game.id);
          setFxFor(r.game.id);
        }
        lastStatus.current = r.status;
        skew.current = Date.now() - r.now;
        setRoom(r);
      },
      onState: setConn,
      onError: (m) => flash(m),
      onEmote: (from, kind) => {
        if (!fxRef.current.fxEmote || !(EMOTE_KINDS as readonly string[]).includes(kind)) return;
        const seat = document.querySelector<HTMLElement>(`.sv-circle[data-uid="${CSS.escape(from)}"]`);
        const sp = seat ? null : roomRef.current?.spectators.find((s) => s.userId === from);
        // 观众没有座位：先在底栏上方把他拎出来，再变脸
        const el = seat ?? (sp ? ghostAvatar(sp, 'solo', EMOTE_MS + 200) : null);
        if (!el) return;
        window.setTimeout(() => playEmote(kind as EmoteKind, el), seat ? 0 : 300);
      },
      onProp: (from, to, kind) => {
        if (!fxRef.current.fxProp) return;
        const seatEl = (id: string) => document.querySelector<HTMLElement>(`.sv-circle[data-uid="${CSS.escape(id)}"]`);
        // 观众没有座位：在底栏上方临时冒出他的头像
        const ghost = (id: string, slot: 'target' | 'thrower') => {
          const sp = roomRef.current?.spectators.find((s) => s.userId === id);
          return sp ? ghostAvatar(sp, slot, 3600) : document.querySelector<HTMLElement>('[data-spec-btn]');
        };
        const toEl = seatEl(to) ?? ghost(to, 'target');
        const fromEl = seatEl(from) ?? ghost(from, 'thrower');
        // 临时头像先弹出来，再开始扔
        const fresh = !seatEl(to) || !seatEl(from);
        window.setTimeout(() => playProp(kind, fromEl, toEl), fresh ? 260 : 0);
        if (!isMuted()) propSound(kind);
      },
      onChat: (msgs, reset) => {
        setChat((old) => (reset ? msgs : [...old, ...msgs].slice(-CHAT_HISTORY * 2)));
        // 历史记录（进房、重连）不冒泡
        const said = reset ? [] : msgs.filter((m) => m.userId !== null);
        if (!said.length) return;
        if (!chatOpenRef.current) setUnread((n) => n + said.filter((m) => m.userId !== me).length);
        setRecent((old) => [...old, ...said].slice(-8));
        // 快捷语配了语音：放最后一句（后台“快捷短语”里上传）
        const voices = new Map(siteRef.current.chat.phrases.filter((p) => p.voice).map((p) => [p.text, p.voice!]));
        const voiced = said.filter((m) => voices.has(m.text)).pop();
        if (voiced && fxRef.current.voice) playVoice(voiceUrl(voices.get(voiced.text)!), voiced.userId!);
        const ids = new Set(said.map((m) => m.id));
        window.setTimeout(() => setRecent((old) => old.filter((m) => !ids.has(m.id))), SAY_MS);
      },
      onFatal: (reason) => {
        if ((reason === 'no-room' || reason === 'closed') && !byId) setShowHistory(true);
        setFatal(
          {
            'no-room': '房间不存在或已解散',
            closed: '房间长时间没人操作，已经解散了',
            kicked: '你被房主请出了房间',
            replaced: '你在另一个页面打开了这个房间，这里已断开',
            version: '页面版本过旧，请刷新',
          }[reason],
        );
      },
    });
    client.current = c;
    return () => c.stop();
  }, [roomId]);

  const send = (msg: Parameters<RoomClient['send']>[0]) => client.current?.send(msg);

  useEffect(() => {
    if (guideAuto.current || room?.status !== 'waiting' || guideSeen('room')) return;
    guideAuto.current = true;
    setGuideOn(true);
  }, [room?.status]);
  const openChat = () => {
    chatOpenRef.current = true;
    setChatOpen(true);
    setUnread(0);
  };
  const closeChat = () => {
    chatOpenRef.current = false;
    setChatOpen(false);
  };

  const game = room?.game ?? null;
  const playing = room?.status === 'playing';
  const turn = playing ? game?.turn ?? null : null;
  const myTurn = !!turn && turn.userId === me;
  const isHost = room?.hostId === me;
  const request = room?.request ?? null;
  const clientNow = useTicker(playing || !!request || !!room?.startAt);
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


  // 落子音效：同一局里手数增加时响一下（进房间、悔棋、换局不响）
  const moveCount = game?.moves.length ?? 0;
  // 用 useLayoutEffect：新棋子在画到屏幕之前就先藏好（等头像踩下去才出现），不会闪一下
  useLayoutEffect(() => {
    const prev = lastMoves.current;
    if (game && prev && prev.game === game.id && moveCount > prev.n) {
      // 只多了一手：下棋的人头像跳到棋盘上踩一脚；一次来好几手（重连、开局摆子）就只响一声
      const mv = game.moves[moveCount - 1];
      const seat = mv && moveCount === prev.n + 1 ? document.querySelector<HTMLElement>(`.sv-circle[data-uid="${CSS.escape(mv.by)}"]`) : null;
      if (!mv || !fxRef.current.fxMove || !playMoveFx(seat, document.querySelector<SVGSVGElement>('.board-wrap svg.board'), mv.x, mv.y)) playStone();
    }
    lastMoves.current = game ? { game: game.id, n: moveCount } : null;
  }, [game?.id, moveCount]);

  // 局后摆棋：别人刚动过棋盘的半秒内，自己的点击不算（免得看到变化的同时手已经点下去，叠成两步）
  const freeKey = room?.free ? `${room.free.gameId}:${room.free.rev}` : '';
  const freeBy = room?.free?.by ?? null;
  const [freeLock, setFreeLock] = useState(false);
  useEffect(() => {
    if (!freeKey || !freeBy || freeBy === me) return;
    setFreeLock(true);
    const t = window.setTimeout(() => setFreeLock(false), 500);
    return () => window.clearTimeout(t);
  }, [freeKey]);

  // 轮到我时提示音；多人队伍里状态条一直脉动，点棋盘（或状态条）后停
  const [turnAck, setTurnAck] = useState(false);
  useEffect(() => {
    if (myTurn && !wasMyTurn.current) {
      playTurn();
      setTurnAck(false);
    }
    wasMyTurn.current = myTurn;
  }, [myTurn]);

  // 标题始终是邀请文案，对局中也不变：在微信里点“···”分享时，卡片标题就取它。轮到谁靠提示音和棋盘上方的提示条
  const titleBase = room ? inviteTitle(roomId, room.config) : `房间 ${roomId} · 五子棋多人混战`;
  useEffect(() => {
    document.title = titleBase;
  }, [titleBase]);

  useEffect(() => {
    if (!myTurn) setPreview(null);
  }, [myTurn]);

  // 规则变了（房主改了设置）：规则条像“轮到你”一样闪几下，提醒大家重新准备
  const ruleKey = room ? JSON.stringify({ ...room.config, firstTeam: 0, autoStart: false }) : '';
  const prevRuleKey = useRef('');
  const [ruleFlash, setRuleFlash] = useState(false);
  useEffect(() => {
    const prev = prevRuleKey.current;
    prevRuleKey.current = ruleKey;
    if (!prev || !ruleKey || prev === ruleKey) return;
    setRuleFlash(true);
    const t = window.setTimeout(() => setRuleFlash(false), 2600);
    return () => window.clearTimeout(t);
  }, [ruleKey]);

  // 好友进来、对局开始了：收起分享弹窗
  useEffect(() => {
    if (playing) setSheet((cur) => (cur === 'invite' ? 'none' : cur));
  }, [playing]);

  if (fatal) {
    return (
      <div class="page" style={{ alignItems: 'center', padding: '0 24px 24px', gap: '16px', textAlign: 'center' }}>
        <div class="topbar" style={{ alignSelf: 'stretch' }}>
          <a class="btn btn-sm" href="/">‹ 首页</a>
        </div>
        <h1 style={{ margin: '24px 0 0', fontSize: '22px' }}>{fatal}</h1>
        <span class="muted">房间 {roomId}</span>
        {showHistory ? <RoomHistory roomId={roomId} /> : null}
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
  const openingLabel = game?.config.balancedOpening
    ? { id: game.config.balancedOpening.id, kind: 'custom' as const, name: game.config.balancedOpening.name, intro: `Rapfi 估算黑方胜率 ${(game.config.balancedOpening.blackWinrate * 100).toFixed(1)}%。`, enabled: true, pattern: [] }
    : game ? matchOpeningLabel(game.moves, site.openingLabels) : null;
  // 有禁手规则、轮到黑棋时，计算禁手点：提示（可在“我的设置”里关闭）和落子确认时的警告都用它
  const blackForbidden = playing && game && turn?.stone === 'black' && game.config.rule === 'renju' ? forbiddenPoints(game) : [];
  // 反向五子棋的强制着法：所有人都能看到轮到的一方只能下哪几个点
  const forced = playing && game && turn && !opening ? forcedFor(game, turn.stone) : null;
  const previewForbidden = preview && myTurn ? blackForbidden.find((f) => f.x === preview.x && f.y === preview.y) : undefined;
  const allSeats = [...room.seats[0], ...room.seats[1]];
  const filled = allSeats.filter(Boolean).length;
  const allReady = filled === allSeats.length && allSeats.every((s) => s?.ready);
  const myReady = !!(mySeat && room.seats[mySeat.team][mySeat.seat]?.ready);
  const myName = getNickname();
  const shownConfig = playing && game ? game.config : room.config;
  const summary = `${versusLabel(shownConfig)} · ${configSummary(shownConfig)}`;
  const nameOf = (id: string) => game?.nicknames[id] ?? allSeats.find((s) => s?.userId === id)?.nickname ?? room.spectators.find((m) => m.userId === id)?.nickname ?? '?';
  // 刚说的话：座位上的人显示成头上的气泡，其他人（观众）飘弹幕
  const seatedIds = new Set<string>(playing && game ? [...game.roster[0], ...game.roster[1]] : allSeats.flatMap((st) => (st ? [st.userId] : [])));
  const sayOf = (id: string) => [...recent].reverse().find((m) => m.userId === id)?.text;
  const danmaku = recent.filter((m) => m.userId && !seatedIds.has(m.userId));
  // 计时：当前行动方的已用时间从 turnStart 算起
  const elapsed = game && turn ? Math.max(0, serverNow - game.clock.turnStart) : 0;
  const bankLeft = (t: TeamId) => (game ? game.clock.remaining[t] - (turn?.team === t ? elapsed : 0) : 0);
  const stepLeft = game && turn ? Math.min(game.config.clock.moveSeconds * 1000 - elapsed, bankLeft(turn.team)) : 0;
  const offlineSecs = (t: TeamId, i: number) => {
    const since = room.seats[t][i]?.offlineSince;
    return since ? Math.floor((serverNow - since) / 1000) : 0;
  };
  const away = site.away;
  /** 秒数说法：60 → 1 分钟 */
  const secText = (s: number) => (s % 60 === 0 ? `${s / 60} 分钟` : `${s} 秒`);
  /** 掉线倒计时：准备阶段到点回观战席，对局中（有队友）到点托管；不用倒计时为 null */
  const awayLeft = (st: SeatView | null | undefined, t: TeamId) => {
    if (!st || st.bot || st.online || !st.offlineSince || st.auto) return null;
    const inGame = playing && !!game;
    if (inGame && game!.roster[t].length < 2) return null;
    const total = inGame ? away.autoSeconds : away.seatSeconds;
    const left = Math.max(0, Math.ceil(total - (serverNow - st.offlineSince) / 1000));
    return { left, frac: left / total };
  };
  const myAuto = playing && mySeat ? room.seats[mySeat.team][mySeat.seat]?.auto : undefined;
  const canAuto = playing && !!game && !!mySeat && game.roster[mySeat.team].length > 1;
  const chatMode = room.config.chatMode;
  const chatRole = playing && game ? (game.roster[0].includes(me) ? 0 : game.roster[1].includes(me) ? 1 : 'spectator') : 'spectator';
  const targetInGame = !!(playing && game && memberTarget && (game.roster[0].includes(memberTarget.userId) || game.roster[1].includes(memberTarget.userId)));
  const targetSeat = memberTarget ? room.seats.flat().find((s) => s?.userId === memberTarget.userId) : undefined;
  const targetTeam: TeamId | null = memberTarget ? (room.seats[0].some((s) => s?.userId === memberTarget.userId) ? 0 : room.seats[1].some((s) => s?.userId === memberTarget.userId) ? 1 : null) : null;
  const targetReplaceable = targetInGame && !!targetSeat && !targetSeat.online && !!targetSeat.offlineSince && serverNow - targetSeat.offlineSince >= away.autoSeconds * 1000;
  const onlineSpectators = room.spectators.filter((s) => s.online);
  const myTeamTurn = !!turn && !!mySeat && turn.team === mySeat.team;
  const undoLeftMine = game && mySeat ? Math.max(0, game.config.undoLimit - game.undoUsed[mySeat.team]) : 0;
  const iAnswer = !!request && request.answerers.includes(me) && !request.approved.includes(me);
  const requestLeft = request ? Math.max(0, request.expiresAt - serverNow) : 0;
  const resignMates = game && mySeat ? game.roster[mySeat.team].filter((id) => id !== me && (() => { const st = room.seats[mySeat.team].find((s) => s?.userId === id); return !!st?.online && !st.bot; })()).length : 0;

  /** 队长：1 号位上的真人 */
  const captainOf = (t: TeamId): string | null => {
    const st = room.seats[t][0];
    return st && !st.bot ? st.userId : null;
  };
  /** 队名：队长名取前三个字 + 队；1 号位没人（或是机器人）就是甲队 / 乙队 */
  const teamName = (t: TeamId): string => {
    const id = captainOf(t);
    return id ? `${Array.from(nameOf(id)).slice(0, 3).join('')}队` : TEAM_NAMES[t];
  };
  /** 上一局的队名：按那局的 1 号位（座位后来空了也不变）；那局 1 号位是机器人就用现在的队名 */
  const gameTeamName = (t: TeamId): string => {
    const id = game?.roster[t][0];
    return id && !isBotId(id) ? `${Array.from(nameOf(id)).slice(0, 3).join('')}队` : teamName(t);
  };

  // 局后自由棋盘
  const free = !playing ? room.free ?? null : null;
  const canFree = !!free && !!mySeat;
  /** 能点：座位上，且不在别人刚动过的半秒里 */
  const freeLive = canFree && !freeLock;
  const freeRule = game?.config.rule ?? room.config.rule;
  const freeMarks = free && canFree && hintsOn && freeRule === 'renju' && free.moves.length % 2 === 0 ? freeForbidden(free.moves) : undefined;
  const freeAtEnd = !!free && free.kept === free.gameMoves && free.moves.length === free.gameMoves;
  /** 棋盘停在上一局终局：标出五连、挂“已终局” */
  const endedHere = !!free && freeAtEnd && !!game?.result && game.id === free.gameId;
  /** 我在这局里是哪队：赢 / 输 / 没下（观众、和棋） */
  const myGameTeam = game ? (game.roster[0].includes(me) ? 0 : game.roster[1].includes(me) ? 1 : null) : null;
  const endMood: 'win' | 'lose' | 'neutral' =
    game?.result?.kind === 'win' && myGameTeam !== null ? (game.result.winner === myGameTeam ? 'win' : 'lose') : 'neutral';
  const freeCaption = !free
    ? ''
    : !free.gameId
      ? '空棋盘：还没下过棋，可以先摆着玩'
      : (freeAtEnd
          ? `第 ${free.gameNumber} 局终局${game?.result && game.id === free.gameId ? ` · ${resultText(game, gameTeamName).title}（${resultText(game).sub}）` : ` · 共 ${free.gameMoves} 手`}`
          : `第 ${free.gameNumber} 局 · 实战 ${free.kept} 手${free.moves.length > free.kept ? ` + 摆了 ${free.moves.length - free.kept} 手` : ''}`) +
        (free.by ? ` · 刚才是${free.by === me ? '我' : nameOf(free.by)}动的` : '');

  /** 能管这一队的座位（加 AI、移除 AI、请下座位）：房主，或这一队的队长；只在开局前 */
  const canManage = (t: TeamId) => !playing && (isHost || captainOf(t) === me);
  const hostName = nameOf(room.hostId) === '?' ? '' : nameOf(room.hostId);
  const ruleLine = `${versusLabel(shownConfig)} · ${ruleChoiceOf(shownConfig).name}`;
  const ruleMinutes = shownConfig.clock.gameSeconds / 60;
  const ruleSub = `局时 ${Number.isInteger(ruleMinutes) ? ruleMinutes : ruleMinutes.toFixed(1)} 分 · 步时 ${shownConfig.clock.moveSeconds} 秒${shownConfig.clock.incrementSeconds ? ` · 加 ${shownConfig.clock.incrementSeconds} 秒` : ''} · 悔棋 ${shownConfig.undoLimit} 次`;
  const chatSilenced = playing && chatRole !== 'spectator' && !!room.config.silencePlayers;
  // 棋盘下的信息栏（像直播弹幕）：大家说的话最多 3 条，房间动态（扔道具、发表情、进出房间…）只留最新 1 条，
  // 一起按时间排，最新的在最上面，越旧越淡
  const latest3 = (() => {
    const said = chat.filter((m) => m.userId !== null).slice(-3);
    const event = [...chat].reverse().find((m) => m.userId === null);
    const all = event ? [...said, event] : said;
    return all.sort((a, b) => chat.indexOf(b) - chat.indexOf(a));
  })();
  const msgColor = (id: string) => {
    for (const t of [0, 1] as const) if (room.seats[t].some((st) => st?.userId === id) || game?.roster[t].includes(id)) return TEAM_COLOR[t];
    return 'var(--muted)';
  };
  /** 现在能不能请求悔棋：本队在开局之后下过棋（任意回合都行） */
  const canUndoNow = !!(playing && game && mySeat && !turn?.opening && game.moves.slice(game.openingMoves).some((m) => m.team === mySeat.team));

  const openMember = (s: { userId: string; nickname: string }) => {
    if (s.userId === me) return;
    // 谁都能点开：里面有扔道具；管理按钮各自按权限显示
    setMemberAnchor(lastTapRect());
    setPropsOpen(false);
    setMemberTarget(s);
    setSheet('member');
  };

  /** 点座位：空位坐下（能管这一队的人弹菜单，可以加 AI）；点自己改名；点别人看管理菜单 */
  const tapSeat = (t: TeamId, i: number) => {
    const st = room.seats[t][i];
    if (!st) {
      if (playing) return;
      if (canManage(t)) {
        setSeatPick({ team: t, seat: i });
        setSheet('addBot');
      } else send({ t: 'sit', team: t, seat: i });
      return;
    }
    openMember(st);
  };

  // 下过一手就算学会了点两下落子
  const tapRef = useRef(false);
  if (myTurn && tapTip && !opening) tapRef.current = true;
  else if (tapRef.current && !myTurn) {
    tapRef.current = false;
    if (tapTip) {
      markGuideSeen('tap');
      window.setTimeout(() => setTapTip(false));
    }
  }

  // 引导最后一步：放一句示范气泡和一条示范弹幕
  const demoChat = () => {
    const at = Date.now();
    const someone = allSeats.find((st) => st && st.userId !== me && !st.bot)?.userId ?? allSeats.find((st) => st)?.userId ?? me;
    const demo: ChatMessage[] = [
      { id: -1 - (at % 100000) * 2, channel: 'public', userId: someone, nickname: nameOf(someone), text: '这步下得妙 👍', at, gameId: null },
      { id: -2 - (at % 100000) * 2, channel: 'public', userId: 'guide-demo', nickname: '路过的观众', text: '加油加油！', at, gameId: null },
    ];
    setRecent((old) => [...old, ...demo]);
    window.setTimeout(() => setRecent((old) => old.filter((m) => !demo.includes(m))), SAY_MS);
  };
  const wechat = inWeChat();
  const guideSteps: GuideStep[] = [
    { target: 'share', chapter: '分享', title: '把房间分享给朋友', onEnter: () => setSheet('none'), body: <>点右上角「分享」，可以发<b>链接</b>，也可以发<b>海报</b>。朋友点开链接、或长按海报识别二维码，就直接进到这个房间。</> },
    { target: ['share-copy', 'share-send'], union: true, chapter: '分享', title: '链接还是海报，随你选', onEnter: () => setSheet('invite'), body: <>海报两边的 <b>‹ ›</b> 换样式，一共 4 种。<br /><b>分享</b>：把海报图片直接发出去。<br /><b>复制链接</b>：复制一句邀请文字和链接，粘贴到群里就行。</> },
    ...(wechat
      ? ([
          { target: 'wechat-menu', chapter: '分享', title: '在微信里：点右上角 ···', onEnter: () => setSheet('none'), body: <>点右上角 <b>···</b>，选<b>「发送给朋友」</b>，挑好友或群就发出去了，对方收到的是一张带标题的卡片。</>, art: <WeChatMenuArt pick="send" /> },
          { target: 'wechat-menu', chapter: '分享', title: '收成浮窗，下次一点就回来', body: <>等朋友的时候想去聊天？点 <b>···</b> 选<b>「浮窗」</b>，房间会收在微信里。回微信后点浮窗，直接回到这个房间，不用再翻聊天记录找链接。</>, art: <WeChatMenuArt pick="float" /> },
        ] as GuideStep[])
      : []),
    { target: 'teams', chapter: '座位', title: '选座位', onEnter: () => setSheet('none'), body: <>进房间先在观战席。点下面的<b>「出战」</b>加入一队，或者直接点空位 <b>+</b>。头像上打了 ✓ 表示已准备。<b>1 号位是队长</b>（戴皇冠），队名就用队长的名字。</>, art: <HostNote>房主和队长点空位可以放机器人，点机器人左上角的 × 移除，点队员可以请他下座位。房主点规则条修改规则，点别人头像可以转让房主。</HostNote> },
    { target: ['ready', 'status'], chapter: '座位', title: '准备，自动开局', body: <>人到齐后，每人点底部的<b>「准备」</b>。所有人都准备好，3 秒后自动开局，不用等谁点开始。倒计时里点「取消准备」可以叫停。</> },
    { target: 'free', chapter: '复盘', title: '下完了，棋盘还在', body: <>一局下完，终局留在棋盘上。<b>座位上的人</b>可以接着摆变化：点棋盘落子（黑白自动交替），<b>「悔一步」</b>退一步，<b>「回到终局」</b>恢复原样。几个人同时点，只算最先到的那一下。想再来一局，回到座位点<b>「准备」</b>。</> },
    { target: 'history', chapter: '复盘', title: '历史对局', body: <>点<b>「历史对局」</b>，看这个房间下过的每一局，一步一步前进、后退。点<b>「去复盘」</b>打开复盘推演，可以摆分支、让 AI 分析、导入图片。</> },
    { target: 'chat', chapter: '聊天', title: '打开聊天', body: <>点这里打开聊天，有新消息会显示红点。最新 3 条消息显示在棋盘下面。昵称和头像在首页右上角修改。</> },
    { target: 'teams', chapter: '聊天', title: '气泡和弹幕', onEnter: demoChat, body: <><b>座位上的人</b>说话，会冒在他的头像或名字旁边，6 秒后消失。<br /><b>观众</b>说的话变成弹幕，从屏幕上方飘过，不挡落子。</> },
  ];

  const hint = !mySeat
    ? '你在观战席，点下面的「出战」加入一队'
    : filled < allSeats.length
      ? `等待坐满：还差 ${allSeats.length - filled} 个座位`
      : !allReady
        ? `还差 ${allSeats.filter((st) => st && !st.ready).length} 人准备，都准备好就自动开局`
        : '都准备好了，马上开局';
  // 全员准备后的开局倒计时（秒）
  const startLeft = room.startAt ? Math.max(0, Math.ceil((room.startAt - serverNow) / 1000)) : null;

  return (
    <div class="page room-page">
      {/* 顶栏一行：返回、“xx的房间 · 房间号”、静音、分享 */}
      <div class="topbar room-top">
        <a
          class="icon-btn"
          href="/"
          aria-label="返回首页"
          style={{ width: '34px', marginLeft: '-8px', flex: 'none' }}
          onClick={(e) => {
            // 房主离开：先提示房主会转给别人（对局中坐在座位上的不能离开，照常返回、座位保留）
            const others = [...room.seats.flat(), ...room.spectators].some((p) => p && !('bot' in p && p.bot) && p.userId !== me && p.online);
            if (isHost && others && !(playing && mySeat)) {
              e.preventDefault();
              setLeaveAsk(true);
            }
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </a>
        <span class="room-title grow">
          <span class="room-title-name">{hostName}的房间</span>
          <span class="room-title-id num"> · {room.id}</span>
          {conn !== 'open' ? <span class="tiny muted"> 重连中…</span> : null}
        </span>
        <button
          class={`icon-btn gear-btn${prefsAnchor ? ' on' : ''}`}
          style={{ margin: 0, width: '34px', flex: 'none' }}
          aria-label="设置"
          aria-haspopup="menu"
          aria-expanded={!!prefsAnchor}
          onClick={(e) => setPrefsAnchor(prefsAnchor ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
        <Presence show={!!prefsAnchor}>{() => (
          <div class="overlay pop-catch" onClick={() => setPrefsAnchor(null)}>
            <div class="pop pref-pop" style={prefsAnchor ? { right: `${Math.max(8, window.innerWidth - prefsAnchor.right - 4)}px`, top: `${prefsAnchor.bottom + 6}px` } : undefined} onClick={(e) => e.stopPropagation()} role="menu" aria-label="设置">
              <span class="pop-title">设置</span>
              <button class="pop-item pref-item" role="menuitemcheckbox" aria-checked={showNumbers} onClick={() => setShowNumbers(!showNumbers)}>
                <span class={`pref-check${showNumbers ? ' on' : ''}`} aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                </span>
                显示手数
              </button>
              <button class="pop-item pref-item" role="menuitemcheckbox" aria-checked={showCoords} onClick={() => setShowCoords(!showCoords)}>
                <span class={`pref-check${showCoords ? ' on' : ''}`} aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                </span>
                显示棋盘坐标
              </button>
              <button
                class="pop-item pref-item"
                role="menuitemcheckbox"
                aria-checked={hintsOn}
                onClick={() => {
                  setHintsOn(!hintsOn);
                  setForbiddenHints(!hintsOn);
                }}
              >
                <span class={`pref-check${hintsOn ? ' on' : ''}`} aria-hidden="true">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                </span>
                显示禁手点
              </button>
              <button
                class="pop-item pref-item"
                role="menuitemcheckbox"
                aria-checked={!muted}
                onClick={() => {
                  setMuted(!muted);
                  setMutedState(!muted);
                  if (muted) unlockAudio();
                }}
              >
                <span class="pref-icon" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M4 9v6h4l5 4V5L8 9H4z" />
                    {muted ? <path d="M3 3l18 18" /> : <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}
                  </svg>
                </span>
                声音
              </button>
              <span class="pop-title pref-sub">特效（觉得乱可以关）</span>
              {([['fxMove', '落子特效'], ['fxEmote', '表情特效'], ['fxProp', '道具特效'], ['voice', '快捷语语音']] as const).map(([k, name]) => (
                <button key={k} class="pop-item pref-item" role="menuitemcheckbox" aria-checked={fx[k]} onClick={() => setFx(k, !fx[k])}>
                  <span class={`pref-check${fx[k] ? ' on' : ''}`} aria-hidden="true">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                  </span>
                  {name}
                </button>
              ))}
            </div>
          </div>
        )}</Presence>
        <button class="share-btn" onClick={() => setSheet('invite')} data-guide="share">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12" />
            <path d="M7 8l5-5 5 5" />
            <path d="M5 13v6h14v-6" />
          </svg>
          分享
        </button>
      </div>

      <CloseWarning at={room.closeAt ?? null} onAlive={() => send({ t: 'alive' })} />
      {conn !== 'open' ? <div class="banner">连接中断，正在重连。你的座位会保留。</div> : null}

      {/* 选手位：两队排在一行，左甲右乙；1 号位是队长（皇冠），队名用队长名 */}
      <div class="versus" data-guide="teams">
        {([0, 1] as const).map((t) => {
          const active = playing && turn?.team === t;
          const black = playing && game ? game.colors[t] === 'black' : null;
          const head = (
            <div class={`versus-head${t === 1 ? ' right' : ''}`}>
              {black !== null ? <span class="versus-stone" aria-label={black ? '执黑' : '执白'} style={{ background: black ? '#1c1b19' : '#fff' }} /> : null}
              <span class="versus-name" style={{ color: TEAM_COLOR[t] }}>{teamName(t)}</span>
              {playing && game ? (
                <span class="versus-clock num" aria-label="剩余局时" style={{ color: bankLeft(t) < 30_000 ? '#c2272d' : 'var(--ink)' }}>
                  {fmt(bankLeft(t))}
                </span>
              ) : !playing ? (
                <span class="tiny muted">{room.config.firstTeam === t ? '先手' : '后手'}</span>
              ) : null}
            </div>
          );
          return (
            <Fragment key={t}>
              {t === 1 ? <span class="versus-vs">VS</span> : null}
              <div class={`versus-team${active ? ' active' : ''}${t === 1 ? ' right' : ''}`} style={{ ['--team' as string]: TEAM_COLOR[t] }}>
                {head}
                <div class={`versus-seats${t === 1 ? ' right' : ''}`}>
                  {room.seats[t].map((st, i) => (
                    <SeatAvatar
                      key={i}
                      seat={st}
                      team={t}
                      index={i}
                      mine={st?.userId === me}
                      host={!!st && st.userId === room.hostId}
                      captain={i === 0 && !!st && !st.bot}
                      playing={playing}
                      active={active && turn?.seat === i}
                      say={st ? sayOf(st.userId) : undefined}
                      away={awayLeft(st, t)}
                      canRemove={!playing && !!st?.bot && canManage(t)}
                      onRemove={() => send({ t: 'removeBot', team: t, seat: i })}
                      onTap={() => tapSeat(t, i)}
                    />
                  ))}
                </div>
              </div>
            </Fragment>
          );
        })}
      </div>

      {/* 规则条：开局前显示几v几、规则、局时步时（房主点开修改，改完闪一下）；开局后变成轮到谁 + 倒计时 */}
      {playing && turn ? (
        <div
          class={`turnbar${myTurn && !turnAck && (game?.roster[turn.team].length ?? 0) > 1 ? ' turn-pulse' : ''}`}
          style={{ background: TEAM_COLOR[turn.team], ['--pulse' as string]: TEAM_COLOR[turn.team] }}
          onClick={() => setTurnAck(true)}
          data-guide="status"
        >
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {myTurn ? <>轮到<b class="turn-you">你</b>了</> : `轮到 ${nameOf(turn.userId)}`}（{turn.opening ? '开局' : turn.stone === 'black' ? '黑' : '白'} · 第 {stones.length + 1} 手）
          </span>
          <span class="num" style={{ fontSize: '18px', padding: '0 8px', borderRadius: '8px', flex: 'none', background: stepLeft < 10_000 ? '#c2272d' : 'rgba(255,255,255,0.18)' }} aria-label="本步剩余时间">
            {fmt(stepLeft)}
          </span>
        </div>
      ) : (
        <div
          class={`rule-bar${ruleFlash ? ' turn-pulse' : ''}${isHost && !playing ? ' editable' : ''}`}
          style={{ ['--pulse' as string]: '#e0a100' }}
          role={isHost && !playing ? 'button' : undefined}
          tabIndex={isHost && !playing ? 0 : undefined}
          aria-label={isHost && !playing ? `本局规则：${ruleLine}，${ruleSub}，点击修改` : undefined}
          onClick={isHost && !playing ? () => setSheet('settings') : undefined}
          data-guide="status"
        >
          <span class="grow" style={{ minWidth: 0 }}>
            <span class="rule-big">{ruleLine}</span>
            <span class="rule-sub">{ruleSub}</span>
          </span>
          {startLeft !== null ? (
            <span class="rule-count" role="status" aria-live="polite">
              {startLeft} 秒后开局
            </span>
          ) : isHost && !playing ? (
            <span class="rule-edit">✎ 修改</span>
          ) : null}
          <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', flex: 'none' }}>
            <RuleHelpButton rule={shownConfig.rule} opening={shownConfig.opening} />
          </span>
        </div>
      )}

      {playing && request && !iAnswer && (request.kind !== 'resign' || mySeat?.team === request.team) ? (
        <div class="banner num" style={{ background: 'var(--chip)', color: 'var(--ink)' }}>
          {request.by === me ? '你' : nameOf(request.by)} {request.kind === 'resign' ? '提议认输，等待队友同意' : `请求${REQUEST_NAMES[request.kind]}，等待${teamName(request.team === 0 ? 1 : 0)}回应`}… {Math.ceil(requestLeft / 1000)} 秒
        </div>
      ) : null}

      {!playing ? (
        <>
          {/* 局后自由棋盘：上一局的终局留在棋盘上，座位上的人接着摆；同时点只认最先到的一下（rev 版本号） */}
          {free ? (
            <>
              <div class={`board-wrap${endedHere ? ' ended' : free.gameId && !freeAtEnd ? ' sandbox' : ''}`} data-guide="free">
                {endedHere && game ? (
                  <span class={`board-state ${endMood === 'lose' ? 'lost' : game.result?.kind === 'draw' ? 'drawn' : 'ended'}`}>
                    已终局 · {endMood === 'win' ? '我方胜' : endMood === 'lose' ? '我方负' : resultText(game, gameTeamName).title}
                  </span>
                ) : free.gameId && !freeAtEnd ? (
                  <span class="board-state sandbox">局后摆棋 · 不计入对局</span>
                ) : null}
                <Board
                  winLine={endedHere && game ? winLineOf(game) : undefined}
                  badMove={endedHere && game?.result?.kind === 'win' && game.result.reason === 'forbidden' ? game.moves[game.moves.length - 1] : undefined}
                  stones={free.moves}
                  showNumbers={showNumbers}
                  showCoords={showCoords}
                  altFrom={free.kept < free.moves.length ? free.kept : undefined}
                  marks={freeMarks}
                  onPick={
                    canFree
                      ? (p) => {
                          if (!freeLive) return;
                          if (free.moves.some((m) => m.x === p.x && m.y === p.y)) return;
                          send({ t: 'free', op: { op: 'play', x: p.x, y: p.y }, rev: free.rev });
                        }
                      : undefined
                  }
                />
              </div>
              <div class="under-board">
                <span class="grow small muted" style={{ minWidth: 0 }}>
                  {freeCaption}
                  <span class="tiny" style={{ display: 'block' }}>{hint}</span>
                </span>
                {canFree ? (
                  <>
                    <button class="btn btn-sm" style={{ minHeight: '36px' }} disabled={free.moves.length === 0} onClick={() => freeLive && send({ t: 'free', op: { op: 'back' }, rev: free.rev })}>
                      悔一步
                    </button>
                    {free.gameId ? (
                      <button class="btn btn-sm" style={{ minHeight: '36px' }} disabled={freeAtEnd} onClick={() => freeLive && send({ t: 'free', op: { op: 'reset' }, rev: free.rev })}>
                        回到终局
                      </button>
                    ) : null}
                  </>
                ) : null}
              </div>
            </>
          ) : null}
        </>
      ) : (
        <>
          <div class="board-wrap" onPointerDown={() => setTurnAck(true)}>
            {game ? (
              <span class="board-state live">
                <i />
                对局中 · 第 {game.moves.length + 1} 手
              </span>
            ) : null}
            <OpeningBadge label={openingLabel} animate={!!openingLabel && game?.moves.length === Math.max(openingLabel.pattern.length, 1) || (!!game?.config.balancedOpening && game.moves.length === game.openingMoves)} />
            <Board
              stones={stones}
              showNumbers={showNumbers}
              showCoords={showCoords}
              marks={hintsOn && myTurn && !opening ? blackForbidden : undefined}
              allowed={forced?.points}
              ghosts={opening?.ghosts}
              preview={preview && turn && !opening ? { ...preview, stone: turn.stone } : null}
              onPick={
                opening
                  ? opening.onPick
                  : myTurn
                  ? (p) => {
                      if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
                      // 强制着法以外的点不能下
                      if (forced && !forced.points.some((f) => f.x === p.x && f.y === p.y)) return;
                      // 点一下出预览圈，再点同一个点就落子；点别处就把圈挪过去。禁手点必须按“确定”。
                      const same = preview && preview.x === p.x && preview.y === p.y;
                      const forbidden = blackForbidden.some((f) => f.x === p.x && f.y === p.y);
                      if (same && !forbidden && !(request && request.kind !== 'resign')) {
                        send({ t: 'move', x: p.x, y: p.y });
                        setPreview(null);
                      } else setPreview(p);
                    }
                  : undefined
              }
            />
          </div>

          <div style={{ padding: '8px 12px 0' }}>
            {forced && !preview ? (
              <div class="small" style={{ color: '#1f7a45', fontWeight: 700, marginBottom: '6px' }}>
                {myTurn ? FORCED_TEXT[forced.reason] : `强制着法：${turn!.stone === 'black' ? '黑' : '白'}方${FORCED_TEXT_OTHER[forced.reason]}`}（绿圈是能下的点）
              </div>
            ) : null}
            {opening ? (
              opening.panel
            ) : preview && myTurn ? (
              <div class="card row" style={{ padding: '8px 8px 8px 14px' }}>
                <span class="grow">
                  {previewForbidden ? (
                    <>
                      落子于 <b>{toCoord(preview)}</b>？
                    </>
                  ) : (
                    <>
                      再点一次 <b>{toCoord(preview)}</b> 落子
                    </>
                  )}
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
            ) : mySeat ? (
              <div class="stack" style={{ gap: '8px' }}>
                {myAuto ? (
                  <div class="card row auto-bar" role="status">
                    <span class="grow">
                      <b>托管中</b> · 机器人正在替你下棋
                      <span class="small muted" style={{ display: 'block' }}>悔棋、和棋还是由你和队友决定</span>
                    </span>
                    <button class="btn btn-primary btn-sm" style={{ minHeight: '40px' }} onClick={() => send({ t: 'auto', on: false })}>
                      取消托管
                    </button>
                  </div>
                ) : null}
                {/* 悔棋、和棋任意回合都能发起；悔棋撤回到本队最近一手 */}
                <div class="game-acts">
                  <button class="game-act" disabled={!!request || undoLeftMine === 0 || !canUndoNow} onClick={() => send({ t: 'undo' })}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
                    悔棋 {undoLeftMine}
                  </button>
                  <button class="game-act" disabled={!!request} onClick={() => send({ t: 'draw' })}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9h14" /><path d="M5 15h14" /></svg>
                    和棋
                  </button>
                  <button class="game-act" disabled={!!request} onClick={() => setSheet('resign')}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4" /><path d="M5 4h12l-2 4 2 4H5" /></svg>
                    认输
                  </button>
                  {canAuto && (away.manual || away.premium) ? (
                    <button class="game-act" disabled={!!myAuto} onClick={() => (away.premium ? setSheet('auto') : send({ t: 'auto', on: true }))}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="8" width="14" height="11" rx="3" /><path d="M12 4v4" /><circle cx="9.5" cy="13.5" r="1" /><circle cx="14.5" cy="13.5" r="1" /></svg>
                      托管
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
            {myTurn && tapTip && !opening ? (
              <div class="tap-tip" role="note">
                点一下出现红圈，<b>再点同一处</b>才落子；点别处可以换位置。
                <div class="row" style={{ justifyContent: 'flex-end', marginTop: '6px' }}>
                  <button
                    onClick={() => {
                      markGuideSeen('tap');
                      setTapTip(false);
                    }}
                  >
                    知道了
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </>
      )}

      {/* 最新 3 条消息，最新的在最上面；点一下打开聊天 */}
      <button class="recent-msgs" onClick={openChat} aria-label={unread ? `聊天，${unread} 条新消息，点开查看` : '打开聊天'}>
        {/* 开局后上面的规则栏就不显示了：在信息栏顶上常驻一行本局规则 */}
        {playing ? (
          <span class="recent-rule">
            <i>规则</i>
            {ruleLine} · {ruleSub}
          </span>
        ) : null}
        {chatSilenced ? (
          <span class="muted">对局中房主关闭了棋手聊天，结束后可以看到</span>
        ) : latest3.length === 0 ? (
          <span class="muted">还没有消息，点这里打个招呼</span>
        ) : (
          latest3.map((m) => (
            <span key={m.id} class={`recent-line${m.userId === null ? ' sys' : ''}`}>
              {m.userId === null ? null : <b style={{ color: msgColor(m.userId) }}>{m.userId === me ? '我' : m.nickname}：</b>}
              {m.text}
            </span>
          ))
        )}
      </button>

      <div class="watermark">赫兹出品 · 必属精品</div>

      {/* 底部操作栏：聊天、历史对局、观战，右边两个按钮随状态变 */}
      <div class="action-bar">
        <button class="bar-btn" onClick={openChat} data-guide="chat" aria-label={unread ? `聊天，${unread} 条新消息` : '聊天'}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12z" /></svg>
          聊天
          {unread ? <span class="unread num" aria-hidden="true">{unread > 99 ? '99+' : unread}</span> : null}
        </button>
        <button class="bar-btn" onClick={() => setHistoryOpen(true)} data-guide="history">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></svg>
          历史对局
        </button>
        <button data-spec-btn class={`bar-btn${specOpen ? ' on' : ''}`} onClick={() => setSpecOpen(!specOpen)} aria-expanded={specOpen} aria-label={`观战 ${room.spectators.length} 人，点开查看`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
          观战 {room.spectators.length}
        </button>
        <div class="bar-main" key={playing ? "play" : mySeat ? "seat" : "watch"}>
          {playing ? (
            <>
              <button class={`bar-toggle${showNumbers ? ' on' : ''}`} aria-pressed={showNumbers} onClick={() => setShowNumbers(!showNumbers)}>
                手数
              </button>
              <button class={`bar-toggle${showCoords ? ' on' : ''}`} aria-pressed={showCoords} onClick={() => setShowCoords(!showCoords)}>
                坐标
              </button>
            </>
          ) : mySeat ? (
            <>
              <button class="bar-toggle" onClick={() => send({ t: 'stand' })}>
                下来观战
              </button>
              <button class={`bar-go${myReady ? ' soft' : ''}`} onClick={() => send({ t: 'ready', ready: !myReady })} data-guide="ready">
                {myReady ? '取消准备' : '准备'}
              </button>
            </>
          ) : (
            ([0, 1] as const).map((t) => {
              const seat = room.seats[t].findIndex((x) => !x);
              return (
                <button key={t} class="bar-go" style={{ background: TEAM_COLOR[t] }} disabled={seat < 0} onClick={() => send({ t: 'sit', team: t, seat })} data-guide={t === 0 ? 'ready' : undefined}>
                  {seat < 0 ? `${teamName(t)}满了` : `出战 ${teamName(t)}`}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* 弹幕：不在座位上的人（观众）说的话从右往左飘过 */}
      {danmaku.length ? (
        <div class="danmaku-layer" aria-hidden="true" style={guideOn ? { zIndex: 210 } : undefined}>
          {danmaku.map((m) => (
            <span key={m.id} class="danmaku" style={{ top: `${(m.id % 3) * 32}px` }}>
              <b>{m.userId === me ? '我' : m.nickname}</b>：{m.text}
            </span>
          ))}
        </div>
      ) : null}

      <Presence show={!!(historyOpen)}>{() => <HistoryDialog roomId={room.id} onClose={() => setHistoryOpen(false)} />}</Presence>

      <Presence show={!!(chatOpen)}>{() => (
        <div class="overlay" onClick={closeChat}>
          <div class="sheet" style={{ gap: '10px' }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="聊天">
            <div class="row">
              <span class="bold grow" style={{ fontSize: '17px' }}>
                聊天
              </span>
              <button class="btn btn-sm" onClick={closeChat}>
                收起
              </button>
            </div>
            <ChatPanel
              bare
              messages={chat}
              mode={chatMode}
              role={chatRole}
              playing={playing}
              me={me}
              muted={room.muted.includes(me)}
              silenced={playing && chatRole !== 'spectator' && !!room.config.silencePlayers}
              gameId={playing ? game?.id ?? null : null}
              onSend={(channel, text) => send({ t: 'chat', channel, text })}
              onEmote={(kind) => {
                send({ t: 'emote', kind });
                // 发完关掉聊天，好看到自己的头像变脸
                setChatOpen(false);
              }}
            />
          </div>
        </div>
      )}</Presence>

      {!playing && !guideOn ? (
        <button class="guide-replay" aria-label="新手引导" onClick={() => setGuideOn(true)}>
          ?
        </button>
      ) : null}
      {guideOn ? <Guide name="room" steps={guideSteps} chapters={['分享', '座位', '复盘', '聊天']} finishLabel="开始下棋" onClose={() => (setGuideOn(false), setSheet('none'))} /> : null}

      <Presence show={!!(sheet === 'settings')}>{() => <SettingsSheet config={room.config} onClose={() => setSheet('none')} onSave={(patch) => send({ t: 'config', patch })} />}</Presence>

      <Presence show={!!(sheet === 'invite')}>{() => (
        <InviteDialog roomId={room.id} config={room.config} onClose={() => setSheet('none')} />
      )}</Presence>

      <Presence show={!!(sheet === 'addBot' && seatPick)}>{() => seatPick && (
        <div class="overlay" onClick={() => setSheet('none')}>
          <div class="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={`${teamName(seatPick.team)} ${seatPick.seat + 1} 号位`}>
            <span class="bold" style={{ fontSize: '17px' }}>
              {teamName(seatPick.team)} · {seatPick.seat + 1} 号位{seatPick.seat === 0 ? '（队长）' : ''}
            </span>
            <button
              class="btn btn-block btn-primary"
              onClick={() => {
                send({ t: 'sit', team: seatPick.team, seat: seatPick.seat });
                setSheet('none');
              }}
            >
              {mySeat ? '换到这里' : '我坐这里'}
            </button>
            <span class="small muted">或者放一个机器人：</span>
            <div class="row" style={{ flexWrap: 'wrap', gap: '8px' }}>
              {BOT_LEVELS.filter((lv) => site.bots.levels.includes(lv) && botLevelsForRule(room.config.rule).includes(lv)).map((lv) => (
                <button
                  key={lv}
                  class="chip"
                  style={{ minHeight: '44px', padding: '0 16px', fontSize: '15px' }}
                  onClick={() => {
                    send({ t: 'addBot', team: seatPick.team, seat: seatPick.seat, level: lv });
                    setSheet('none');
                  }}
                >
                  AI · {BOT_LEVEL_NAMES[lv]}
                </button>
              ))}
            </div>
            <button class="btn btn-block" style={{ background: 'var(--chip)', border: 'none' }} onClick={() => setSheet('none')}>
              取消
            </button>
          </div>
        </div>
      )}</Presence>

      <Presence show={!!(sheet === 'member' && memberTarget)}>{() => memberTarget && (
        <div class="overlay pop-catch" onClick={() => setSheet('none')}>
          <div class="pop" style={popStyle(memberAnchor)} onClick={(e) => e.stopPropagation()} role="menu" aria-label={memberTarget.nickname}>
            <span class="pop-title">{memberTarget.nickname}</span>
            {memberTarget.userId !== me ? (
              <>
                <button class={`pop-item${propsOpen ? ' on' : ''}`} aria-expanded={propsOpen} onClick={() => setPropsOpen(!propsOpen)}>
                  <span>扔道具</span>
                  <span class="pop-peek" aria-hidden="true">{propsOpen ? '▴' : '🌹🥚🐧'}</span>
                </button>
                <div class={`pop-fold${propsOpen ? ' open' : ''}`}>
                  <div class="pop-fold-inner">
                    <div class="prop-grid" role="group" aria-label={`扔给 ${memberTarget.nickname}`}>
                      {PROP_KINDS.map((p) => (
                        <button
                          key={p.k}
                          class="prop-pick"
                          tabIndex={propsOpen ? 0 : -1}
                          aria-label={p.name}
                          onClick={() => {
                            unlockPropSound();
                            send({ t: 'prop', to: memberTarget.userId, kind: p.k });
                            setSheet('none');
                          }}
                        >
                          <span class="prop-icon" aria-hidden="true">{p.icon}</span>
                          <span class="prop-name">{p.name.replace(/^扔/, '')}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            ) : null}
            {isHost && !targetSeat?.bot ? (
              <button class="pop-item" onClick={() => (send({ t: 'transferHost', userId: memberTarget.userId }), setSheet('none'))}>
                转让房主
              </button>
            ) : null}
            {!targetSeat?.bot && targetSeat && !playing && targetTeam !== null && canManage(targetTeam) ? (
              <button class="pop-item" onClick={() => (send({ t: 'unseat', userId: memberTarget.userId }), setSheet('none'))}>
                请下座位
              </button>
            ) : null}
            {isHost && !targetSeat?.bot ? (
              <button class="pop-item" onClick={() => (send({ t: 'mute', userId: memberTarget.userId, muted: !room.muted.includes(memberTarget.userId) }), setSheet('none'))}>
                {room.muted.includes(memberTarget.userId) ? '解除禁言' : '禁言'}
              </button>
            ) : null}
            {targetSeat?.bot ? null : isHost && targetInGame ? (
              targetReplaceable ? (
                <>
                  <span class="pop-note">掉线超过 {secText(away.autoSeconds)}，选人接替：</span>
                  {onlineSpectators.length === 0 ? <span class="pop-note">现在没有在线的观众</span> : null}
                  {onlineSpectators.map((sp) => (
                    <button key={sp.userId} class="pop-item" onClick={() => (send({ t: 'substitute', userId: memberTarget.userId, by: sp.userId }), setSheet('none'))}>
                      由 {sp.userId === me ? '我' : sp.nickname} 接替
                    </button>
                  ))}
                </>
              ) : null
            ) : isHost ? (
              <button class="pop-item danger" onClick={() => (send({ t: 'kick', userId: memberTarget.userId }), setSheet('none'))}>
                请出房间
              </button>
            ) : null}
          </div>
        </div>
      )}</Presence>

      {/* 观战名单：点底栏“观战 N”展开 */}
      {specOpen ? <div class="drawer-catch" onClick={() => setSpecOpen(false)} /> : null}
      <div class={`spec-drawer${specOpen ? ' open' : ''}`} aria-hidden={specOpen ? undefined : 'true'}>
        <div class="spec-drawer-inner">
          <div class="spec-drawer-body" role="region" aria-label="观战席">
            <span class="bold" style={{ fontSize: '17px' }}>
              观战席 · {room.spectators.length} 人
            </span>
            <div class="spec-grid">
              {room.spectators.length === 0 ? <span class="small muted">暂时没有观众</span> : null}
              {room.spectators.map((sp) => (
                <button
                  key={sp.userId}
                  class={`spec-card${sp.online ? '' : ' offline'}`}
                  aria-label={`${sp.nickname}${sp.userId === room.hostId ? '，房主' : ''}${sp.online ? '' : '，离线'}`}
                  onClick={() => {
                    setSpecOpen(false);
                    openMember(sp);
                  }}
                >
                  <span class="spec-avatar">
                    <AvatarCircle avatar={sp.avatar} name={sp.nickname} size={36} color="#8a7f6c" />
                    {sp.userId === room.hostId ? <span class="spec-tag">主</span> : null}
                  </span>
                  <span class="spec-name">{sp.userId === me ? '我' : sp.nickname}</span>
                  {room.muted.includes(sp.userId) || !sp.online ? <span class="spec-state">{!sp.online ? '离线' : '禁言'}</span> : null}
                </button>
              ))}
            </div>
            <span class="tiny muted">点观众可以扔道具{isHost ? '、转让房主、禁言、请出房间' : ''}。昵称和头像在首页右上角修改</span>
          </div>
        </div>
      </div>

      <Presence show={leaveAsk}>{() => (
        <div class="overlay" onClick={() => setLeaveAsk(false)}>
          <div class="dialog" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-label="离开房间">
            <span class="bold" style={{ fontSize: '18px' }}>离开房间？</span>
            <span class="small muted">你是房主，离开后房主会自动转给房间里的其他人。</span>
            <div class="row">
              <button class="btn grow" onClick={() => setLeaveAsk(false)}>
                留下
              </button>
              <button
                class="btn btn-primary grow"
                onClick={() => {
                  setLeaveAsk(false);
                  send({ t: 'leave' });
                  window.setTimeout(() => {
                    client.current?.stop();
                    leaveTo('/');
                  }, 150);
                }}
              >
                离开
              </button>
            </div>
          </div>
        </div>
      )}</Presence>

      <Presence show={!!(sheet === 'auto')}>{() => (
        <div class="overlay" onClick={() => setSheet('none')}>
          <div class="dialog" onClick={(e) => e.stopPropagation()}>
            <span class="bold" style={{ fontSize: '18px' }}>让机器人替你下</span>
            <span class="small muted">托管期间你随时可以取消，自己接着下。</span>
            {away.manual ? (
              <button class="btn" onClick={() => { send({ t: 'auto', on: true }); setSheet('none'); }}>
                托管（{BOT_LEVEL_NAMES[away.manualLevel]}）
              </button>
            ) : null}
            <button class="btn btn-primary" onClick={() => { send({ t: 'auto', on: true, premium: true }); setSheet('none'); }}>
              高级托管（{BOT_LEVEL_NAMES[away.premiumLevel]}）
            </button>
          </div>
        </div>
      )}</Presence>
      <Presence show={!!(sheet === 'resign')}>{() => (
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
      )}</Presence>

      {fxFor && game?.id === fxFor && game.result ? (
        <ResultFx
          key={fxFor}
          mood={endMood}
          title={endMood === 'win' ? '胜利' : endMood === 'lose' ? '惜败' : game.result.kind === 'draw' ? '和棋' : `${gameTeamName(game.result.winner)}胜`}
          sub={resultText(game).sub}
          color={game.result.kind === 'win' ? (game.result.winner === 0 ? '#2f6fdb' : '#d92d20') : '#8a7f6c'}
          onDone={() => setFxFor(null)}
        />
      ) : null}

      <Presence show={!!(resultFor && !fxFor && game?.id === resultFor && game.result)}>{() => game && (
        <div class="overlay" onClick={() => setResultFor(null)}>
          <div class="dialog" onClick={(e) => e.stopPropagation()}>
            <span class="bold" style={{ fontSize: '22px' }}>
              {endMood === 'win' ? '🎉 我方获胜' : endMood === 'lose' ? '我方惜败' : game.result?.kind === 'win' ? `${gameTeamName(game.result.winner)}获胜` : '和棋'}
            </span>
            <span class="small muted">{resultText(game).sub}</span>
            <span class="small">下一局自动交换先后手，{mySeat ? '点“准备”就能再来一局' : '想参加就点空位坐下'}。</span>
            <div class="row">
              <button
                class="btn grow"
                onClick={async () => {
                  const out = await shareGame(game.id, roomId, `五子棋对局 · ${resultText(game, gameTeamName).title} · 共 ${game.moves.length} 手`);
                  if (shareToast[out]) flash(shareToast[out]);
                }}
              >
                分享这盘
              </button>
              <button class="btn btn-primary grow" onClick={() => setResultFor(null)}>
                好的
              </button>
            </div>
          </div>
        </div>
      )}</Presence>

      <Presence show={!!(request && iAnswer && playing)}>{() => request && (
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
      )}</Presence>

      {toast ? <div class="toast">{toast}</div> : null}
    </div>
  );
}

/**
 * 选手位上的一个头像。队长（1 号位）头上戴皇冠，房主有“主”角标，机器人有“AI”角标；
 * 已准备直接在头像上盖一个对号；掉线头像变灰，下面挂红色“掉线 N”；对局中轮到的人外圈闪。
 */
function SeatAvatar({
  seat,
  team,
  index,
  mine,
  host,
  captain,
  playing,
  active,
  say,
  away,
  canRemove,
  onRemove,
  onTap,
}: {
  seat: SeatView | null;
  team: TeamId;
  index: number;
  mine: boolean;
  host: boolean;
  captain: boolean;
  playing: boolean;
  active: boolean;
  /** 刚说的话，显示成头上的气泡 */
  say?: string;
  /** 掉线倒计时（秒、剩余比例） */
  away?: { left: number; frac: number } | null;
  canRemove: boolean;
  onRemove: () => void;
  onTap: () => void;
}) {
  const color = TEAM_COLOR[team];
  const offline = !!seat && !seat.bot && !seat.online;
  const ready = !playing && !!seat && (seat.ready || !!seat.bot);
  const name = !seat ? '空位' : mine ? '我' : seat.bot ? seat.nickname.replace(/^机器人[·・]?/, '') : seat.nickname;
  const status = !seat ? '空位' : `${seat.nickname}${captain ? '（队长）' : ''}${seat.bot ? '' : offline ? '，掉线' : playing ? '' : seat.ready ? '，已准备' : '，未准备'}`;
  return (
    <div class="sv">
      {say ? <span class="say" key={say}>{say}</span> : null}
      <button class="sv-btn" onClick={onTap} aria-label={`${TEAM_NAMES[team]} ${index + 1} 号位：${status}`}>
        <span
          data-uid={seat?.userId}
          class={`sv-circle${!seat ? ' empty' : ''}${offline ? ' offline' : ''}${active ? ' active' : ''}`}
          style={seat ? { background: seat.bot ? '#4a453d' : seat.avatar ? '#fff7e6' : color, ['--team' as string]: color, boxShadow: mine && !active ? `0 0 0 2px #fff, 0 0 0 4px #e0a100` : undefined } : undefined}
        >
          {captain ? (
            <svg class="sv-crown" viewBox="0 0 20 13" aria-hidden="true">
              <path d="M1 12V3l5 4 4-6 4 6 5-4v9z" fill="#e0a100" stroke="#fff" stroke-width="1.2" stroke-linejoin="round" />
            </svg>
          ) : null}
          {!seat ? '+' : seat.bot ? '机' : avatarImage(seat.avatar) ? <img class="avatar-img" src={avatarImage(seat.avatar)!} alt="" draggable={false} /> : seat.avatar ? <span class="sv-emoji">{seat.avatar}</span> : Array.from(seat.nickname)[0]}
          {ready ? (
            <span class="sv-ready" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 12l5 5 9-10" />
              </svg>
            </span>
          ) : null}
          {host ? <span class="sv-badge host">主</span> : null}
          {seat?.bot ? <span class="sv-badge ai">AI</span> : null}
          {seat?.auto ? <span class="sv-badge auto">托管</span> : null}
        </span>
        {offline ? <span class="sv-off num">掉线{away ? ` ${away.left}` : ''}</span> : <span class="sv-label">{name}</span>}
      </button>
      {canRemove ? (
        <button class="sv-remove" aria-label={`移除${TEAM_NAMES[team]} ${index + 1} 号位的机器人`} onClick={onRemove}>
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      ) : null}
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
  const choice = ruleChoiceOf(c);
  const [adv, setAdv] = useState(false);
  const counts = useSite().balancedCounts;
  // 平衡开局库还是空的：先不列这条规则（当前就是它时照常显示）
  const usable = (x: (typeof RULE_CHOICES)[number]) => !counts || choice.key === x.key || (x.opening === 'balancedFree' ? counts.freestyle > 0 : x.opening === 'balancedRenju' ? counts.renju > 0 : true);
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
              // 棋手禁言单独发：不用大家重新准备，房间里会有一条系统提示
              if (!!c.silencePlayers !== !!config.silencePlayers) onSave({ silencePlayers: !!c.silencePlayers });
              onSave({ teamSizes: c.teamSizes, rule: c.rule, opening: c.opening, clock: c.clock });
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
        <div class="stack" style={{ gap: '10px' }}>
          <span class="small muted row" style={{ gap: '8px' }}>
            规则
            <RuleHelpButton rule={c.rule} opening={c.opening} />
          </span>
          {RULE_GROUPS.map((g) => (
            <div key={g} class="stack" style={{ gap: '6px' }}>
              <span class="tiny bold">{g}</span>
              <div class="row" style={{ flexWrap: 'wrap', gap: '6px' }}>
                {RULE_CHOICES.filter((x) => x.group === g && usable(x)).map((x) => (
                  <button key={x.key} class={`chip${choice.key === x.key ? ' on' : ''}`} aria-pressed={choice.key === x.key} onClick={() => set({ rule: x.rule, opening: x.opening })}>
                    {x.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <span class="small muted" style={{ lineHeight: 1.5 }}>
            {choice.desc}
          </span>
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">计时（超时判负，最大 999）</span>
          <Stepper label="局时（每队共用）" unit="分" value={Math.round(c.clock.gameSeconds / 60)} min={1} max={999} onChange={(v) => setClock({ gameSeconds: v * 60 })} />
          <Stepper label="步时" unit="秒" value={c.clock.moveSeconds} min={5} max={999} step={5} onChange={(v) => setClock({ moveSeconds: v })} />
          <Stepper label="每步加秒" unit="秒" value={c.clock.incrementSeconds} min={0} max={999} onChange={(v) => setClock({ incrementSeconds: v })} />
        </div>
        <span class="tiny muted">坐满后全员准备，3 秒后自动开局。悔棋每队每局 {c.undoLimit} 次，聊天为一个频道。</span>
        {/* 高级设置：默认收起，放在最下面，不显眼 */}
        <button class="adv-toggle" aria-expanded={adv} onClick={() => setAdv(!adv)}>
          高级设置 <span aria-hidden="true">{adv ? '▲' : '▼'}</span>
        </button>
        {adv ? (
          <div class="adv-box">
            <label class="adv-row">
              <span class="grow stack" style={{ gap: '2px' }}>
                <span class="bold" style={{ fontSize: '14px' }}>对局中棋手禁言</span>
                <span class="tiny muted" style={{ lineHeight: 1.5 }}>开了以后，对局中下棋的人不能发言，也看不到任何聊天，只看系统提示；观众照常聊。防止场外指导。</span>
              </span>
              <input type="checkbox" class="switch" checked={!!c.silencePlayers} onChange={(e) => set({ silencePlayers: (e.currentTarget as HTMLInputElement).checked })} />
            </label>
          </div>
        ) : null}
      </div>
    </div>
  );
}


/** 闲置解散预告：倒计时 + “我还在”。任何操作都会取消预告 */
function CloseWarning({ at, onAlive }: { at: number | null; onAlive: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!at) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [at]);
  if (!at) return null;
  const left = Math.max(0, Math.ceil((at - now) / 1000));
  return (
    <div class="close-warn" role="alert">
      <span class="grow">
        房间很久没人操作了，<b class="num">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</b> 后自动解散
      </span>
      <button class="btn btn-sm btn-primary" onClick={onAlive}>我还在</button>
    </div>
  );
}

/** 成员弹框的位置：贴在头像下方，水平居中对齐头像；下面放不下就放上面。没有位置时放屏幕中间 */
function popStyle(r: DOMRect | null): Record<string, string> {
  const W = 216;
  if (!r) return { left: '50%', top: '30%', transform: 'translateX(-50%)' };
  const vw = window.innerWidth;
  const left = Math.max(8, Math.min(vw - W - 8, r.left + r.width / 2 - W / 2));
  const below = window.innerHeight - r.bottom;
  return below > 300 || below > r.top ? { left: `${left}px`, top: `${r.bottom + 6}px` } : { left: `${left}px`, bottom: `${window.innerHeight - r.top + 6}px` };
}
