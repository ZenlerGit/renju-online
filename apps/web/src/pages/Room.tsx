import { Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'preact/hooks';
import {
  getRule,
  MAX_TEAM_SIZE,
  ruleChoiceOf,
  configSummary,
  versusLabel,
  DUO_NAMES,
  isDuoMode,
  duoDesc,
  duoText,
  canUnban,
  activeDuoScheme,
  duoRules,
  type DuoMode,
  type SiteRule,
  toCoord,
  BOT_LEVELS,
  BOT_LEVEL_NAMES,
  ruleReady,
  shortDuration,
  stepLabel,
  teamLabel,
  ROOM_NAME_MAX,
  botLevelsForRule,
  type BotLevel,
  type ConfigPatch,
  type GameConfig,
  type FxSwitch,
  type GameResult,
  type GameView,
  type RequestKind,
  type Point,
  type RoomView,
  type SeatView,
  type TeamId,
  isBotId,
  EMOTE_KINDS,
  type EmoteKind,
  type VoteView,
  BAR_ITEMS,
  type BarItem,
  type BarState,
} from '@renju/core';
import { flipFrom, popIn } from '../flip.ts';
import { RoomClient, type ConnState } from '../net.ts';
import { PROFILE_EVENT, getAvatar, getBlocked, getNickname, getUserId, rememberRoom, setBlocked, type BlockedUser } from '../identity.ts';
import { track } from '../track.ts';
import { Board as BoardModel, FORBIDDEN_NAMES, FORCED_TEXT, FORCED_TEXT_OTHER, type ForbiddenKind, type ForcedMoves } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { OpeningBadge } from '../components/OpeningBadge.tsx';
import { botLevelOf, matchOpeningLabel } from '@renju/core';
import { useOpeningInput } from '../components/Opening.tsx';
import { HistoryDialog } from '../components/HistoryDialog.tsx';
import { SimpleHistory } from '../components/room/SimpleHistory.tsx';
import { OPEN_GAME_EVENT } from '../components/AnalysisBadge.tsx';
import { Presence, lastTapRect } from '../components/Presence.tsx';
import { NicknameGate } from '../components/NicknameGate.tsx';
import { PickMode, usePicking } from '../components/PickMode.tsx';
import { AvatarCircle, useNamed } from '../components/Profile.tsx';
import { PROP_KINDS, ghostAvatar, playProp } from '../props/play.ts';
import { isEmoteKind, propPicks, propSoundOf } from '../props/packs.ts';
import type { PropKind } from '@renju/core';
import { EMOTE_MS, playEmote } from '../props/emote.ts';
import { playMoveFx } from '../props/move.ts';
import { propSound, unlockPropSound } from '../props/sound.ts';
import { useSite } from '../site.ts';
import { playCountdownTick, playVoice, isMuted, playStone, playTurn, unlockAudio } from '../sound.ts';
import { readQueued } from '../speech.ts';
import { ResultFx } from '../components/ResultFx.tsx';
import { GameEnd } from '../components/room/GameEnd.tsx';
import { AGAIN_URL, MatchCover } from '../match/MatchCover.tsx';
import { PlayerRecord } from '../match/parts.tsx';
import { RankChange } from '../match/parts.tsx';
import { GearIcon, SettingsMenu } from '../components/Settings.tsx';
import { usePrefs } from '../prefs.ts';
import { ChatPanel } from '../components/Chat.tsx';
import { Pick } from '../components/Pick.tsx';
import { InviteDialog, inWeChat, inviteTitle } from '../components/Invite.tsx';
import { Guide, guideSeen, HostNote, markGuideSeen, WeChatMenuArt, type GuideStep } from '../components/Guide.tsx';
import { CHAT_HISTORY, voiceUrl, type ChatMessage } from '@renju/core';
import { RuleHelpButton } from '../components/RuleHelp.tsx';
import { PickListButton } from '../components/RulePicker.tsx';
import { RulePicker } from '../components/RulePicker.tsx';
import { RoomHistory } from '../components/RoomHistory.tsx';
import {
  ROOM_ACTIONS,
  itemLabelOf,
  getEffectiveOpeningLayout,
  getEffectiveRoomLayout,
  simpleRoomLayout,
  type RoomActionId,
} from '../components/room/roomLayout.ts';
import { useMode } from '../mode.ts';
import { SimpleSeatRow, type CornerSeat } from '../components/room/SimpleSeats.tsx';
import { roomSwitch } from '../components/room/switches.ts';
import { SimpleRulesSheet } from '../components/room/SimpleRules.tsx';
import { DuoBar, DuoCover, DuoResult, duoRole, duoTask, DuoTaskBar, type DuoTask } from '../components/room/Duo.tsx';
import { DuoCoach, DuoSpot } from '../components/room/DuoCoach.tsx';
import { RoomActionButton, RoomBottomBar, SeatAvatar, SwipeHint, countdownStyle, type ActionRuntime } from '../components/room/RoomChrome.tsx';
import { preloadWalls, preloadWhenIdle } from '../engine/files.ts';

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

/** team 给出队名（xx队），没给用黑方 / 白方（按这局的执子） */
function resultText(g: GameView, team: (t: TeamId) => string = (t) => (g.colors[t] === 'black' ? '黑方' : '白方')): { title: string; sub: string } {
  const r = g.result as GameResult;
  if (r.kind === 'draw') return { title: '和棋', sub: r.reason === 'board-full' ? '棋盘下满' : '双方同意和棋' };
  // 原因写输的一方：「白方认输」「黑方超时」，不写「对方」（看的人容易以为是对手认输）
  const lose = team(r.winner === 0 ? 1 : 0);
  const why = { five: '连成五子', resign: `${lose}认输`, forbidden: `${lose}禁手（${r.forbidden ? FORBIDDEN_NAMES[r.forbidden] : ''}）`, timeout: `${lose}超时`, 'gave-five': `${lose}连成五子`, away: `${lose}掉线超时` }[r.reason];
  return { title: `${team(r.winner)}获胜`, sub: `${why} · 共 ${g.moves.length} 手` };
}

export function RoomPage({ roomId }: { roomId: string }) {
  const site = useSite();
  /** 简易模式：这台设备的显示方式，房间本身不分 */
  const simple = useMode(site) === 'simple';
  const simpleCfg = site.simple;
  const siteRef = useRef(site);
  siteRef.current = site;
  const me = getUserId();
  const [room, setRoom] = useState<RoomView | null>(null);
  const roomRef = useRef<RoomView | null>(null);
  roomRef.current = room;
  const [conn, setConn] = useState<ConnState>('connecting');
  /** 点了返回、正在离开：连接是自己断的，不提示重连 */
  const [leaving, setLeaving] = useState(false);
  const dropped = conn !== 'open' && !leaving;
  const [fatal, setFatal] = useState<string | null>(null);
  // 房间已解散、并且是点链接进来的（不是输入房间号）：显示这里下过的对局
  const [showHistory, setShowHistory] = useState(false);
  // 记下是不是输入房间号进的，然后把地址栏里的 ?via=id 去掉（微信里转发的是地址栏链接）
  const byId = useMemo(() => new URLSearchParams(location.search).get('via') === 'id', []);
  // 怎么进的房间（看网址）：?g=对局号 是点别人分享的某一局进来的，按观众进、直接打开那一局；
  // 没有就有空位先坐下。读完把网址收拾干净
  const entry = useMemo(() => {
    const q = new URLSearchParams(location.search);
    const g = q.get('g');
    const out = { game: g && /^[\w-]{8,64}$/.test(g) ? g : null };
    history.replaceState(null, '', out.game ? `${location.pathname}?g=${out.game}` : location.pathname);
    return out;
  }, []);
  // 起好名字才自动入座
  const named = useNamed();
  const { picking, ask: askPick, done: donePick } = usePicking();
  const [toast, setToast] = useState('');
  const [preview, setPreview] = useState<Point | null>(null);
  // 个人设置（手数、坐标、特效…）：本机记住；没改过的、简易模式没显示的用后台默认（prefs.ts）
  const prefs = usePrefs(site);
  const showNumbers = prefs.get('numbers');
  const showCoords = prefs.get('coords');
  const hintsOn = prefs.get('hints');
  const oneTap = prefs.get('oneTap');
  const fx = { fxMove: prefs.get('fxMove'), fxEmote: prefs.get('fxEmote'), fxProp: prefs.get('fxProp'), voice: prefs.get('voice'), danmaku: prefs.get('danmaku'), result: prefs.get('result'), bubble: prefs.get('bubble'), hideSpecChat: prefs.get('hideSpecChat') };
  // 屏蔽的人（本机）：看不到他说的话、表情、道具，也听不到他的语音
  const [blocked, setBlockedS] = useState<BlockedUser[]>(getBlocked);
  const blockedIds = useMemo(() => new Set(blocked.map((b) => b.userId)), [blocked]);
  const toggleBlock = (u: BlockedUser) => {
    const next = blockedIds.has(u.userId) ? blocked.filter((b) => b.userId !== u.userId) : [...blocked, u];
    setBlockedS(next);
    setBlocked(next);
  };
  /** 这个人的消息、表情、道具要不要藏起来（屏蔽了，或对局中屏蔽观众聊天）；每次渲染更新 */
  const hideRef = useRef<(id: string | null) => boolean>(() => false);
  const fxRef = useRef(fx);
  fxRef.current = fx;
  const [sheet, setSheet] = useState<'none' | 'settings' | 'invite' | 'rename' | 'member' | 'resign' | 'addBot' | 'auto'>('none');
  const [botTeam, setBotTeam] = useState<TeamId>(0);
  /** 简易模式点空位旁的「加机器人」：加在这个座位上（null 就是本队第一个空位） */
  const [botSeat, setBotSeat] = useState<number | null>(null);
  /** 加 AI 菜单在点的「AI」按钮下面弹出 */
  const [botAnchor, setBotAnchor] = useState<DOMRect | null>(null);
  const [pendingCyberBot, setPendingCyberBot] = useState<{ team: TeamId; seat: number; level: BotLevel } | null>(null);
  const [confirmStopAi, setConfirmStopAi] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(!!entry.game);
  /** 历史对局弹层打开时直接看哪一局（点分享链接进来、房间解散后点列表） */
  const [historyGame, setHistoryGame] = useState<string | null>(entry.game);
  const openHistory = (gameId: string | null = null) => (setHistoryGame(gameId), setHistoryOpen(true));
  // 右上角“第 X 局分析好了”点进来：直接打开那盘
  useEffect(() => {
    const on = (e: Event) => openHistory((e as CustomEvent<string>).detail);
    window.addEventListener(OPEN_GAME_EVENT, on);
    return () => window.removeEventListener(OPEN_GAME_EVENT, on);
  }, []);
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
  const [leaveAsk, setLeaveAsk] = useState(false);
  /** 简易模式对局中点返回：先确认退出会判负 */
  const [exitAsk, setExitAsk] = useState(false);
  /** 顶栏齿轮：打开的设置弹框贴着齿轮显示 */
  const [prefsAnchor, setPrefsAnchor] = useState<DOMRect | null>(null);
  const [seatPick, setSeatPick] = useState<{ team: TeamId; seat: number; anchor: DOMRect } | null>(null);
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
    const c = new RoomClient(roomId, () => ({ userId: me, nickname: getNickname(), avatar: getAvatar() }), {
      onRoom: (r) => {
        // 对局刚结束：弹出结果
        if (lastStatus.current === 'playing' && r.status === 'waiting' && r.game?.result) {
          setResultFor(r.game.id);
          if (fxRef.current.result && siteRef.current.fx.result) setFxFor(r.game.id);
        }
        lastStatus.current = r.status;
        skew.current = Date.now() - r.now;
        setRoom(r);
      },
      onState: setConn,
      onError: (m) => flash(m),
      onEmote: (from, kind) => {
        if (!fxRef.current.fxEmote || hideRef.current(from) || !isEmoteKind(kind)) return;
        const seat = document.querySelector<HTMLElement>(`.sv-circle[data-uid="${CSS.escape(from)}"]`);
        const sp = seat ? null : roomRef.current?.spectators.find((s) => s.userId === from);
        // 观众没有座位：先在底栏上方把他拎出来，再变脸
        const el = seat ?? (sp ? ghostAvatar(sp, 'solo', EMOTE_MS + 200) : null);
        if (!el) return;
        window.setTimeout(() => playEmote(kind, el), seat ? 0 : 300);
      },
      onProp: (from, to, kind) => {
        if (!fxRef.current.fxProp || hideRef.current(from)) return;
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
        if (!isMuted()) propSound(propSoundOf(kind));
      },
      onChat: (msgs, reset) => {
        setChat((old) => (reset ? msgs : [...old, ...msgs].slice(-CHAT_HISTORY * 2)));
        // 历史记录（进房、重连）不冒泡
        const said = reset ? [] : msgs.filter((m) => m.userId !== null);
        if (!said.length) return;
        if (!chatOpenRef.current) setUnread((n) => n + said.filter((m) => m.userId !== me && !hideRef.current(m.userId)).length);
        setRecent((old) => [...old, ...said].slice(-8));
        // 快捷语配了语音：放最后一句（后台“快捷短语”里上传）
        const voices = new Map(siteRef.current.chat.phrases.filter((p) => p.voice).map((p) => [p.text, p.voice!]));
        const voiced = said.filter((m) => voices.has(m.text) && !hideRef.current(m.userId)).pop();
        if (voiced && fxRef.current.voice && siteRef.current.fx.voice && !roomRef.current?.config.noVoice) playVoice(voiceUrl(voices.get(voiced.text)!), voiced.userId!, siteRef.current.chat.voiceGapSeconds);
        // 后台开了房间聊天朗读：别人说的话念出来（配了语音文件的快捷语不再念，免得两遍）；声音关着就不念
        if (siteRef.current.speech.roomChat && !isMuted()) {
          for (const m of said) if (m.userId !== me && !hideRef.current(m.userId) && !voices.has(m.text)) readQueued(m.text);
        }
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
  // 在房间里改了名字、头像，马上告诉大家
  useEffect(() => {
    const on = () => getNickname() && send({ t: 'rename', nickname: getNickname(), avatar: getAvatar() });
    addEventListener(PROFILE_EVENT, on);
    return () => removeEventListener(PROFILE_EVENT, on);
  }, []);
  // 最近进过的房间记下房间名（首页「最近进过」里显示）；没起名字的记「某某的房间」
  const hostNick = room ? [...room.seats.flat(), ...room.spectators].find((p) => p?.userId === room.hostId)?.nickname : undefined;
  const roomName = room?.config.name || (hostNick ? `${hostNick}的房间` : '');
  useEffect(() => {
    if (room && !room.match) rememberRoom(roomId, roomName || undefined);
  }, [roomName, !!room]);

  useEffect(() => {
    // 先起名、选游玩方式，再引导；搅局先看搅局的教程，不叠通用引导
    if (!named || picking || guideAuto.current || room?.status !== 'waiting' || room.match || room.config.duo || guideSeen('room') || (simple && !simpleCfg.guide)) return;
    guideAuto.current = true;
    setGuideOn(true);
  }, [room?.status, named, picking]);
  const [duoGuide, setDuoGuide] = useState(false);
  useEffect(() => {
    if (named && !picking && room?.status === 'waiting' && room.config.duo && !guideSeen(`ban-${room.config.duo}`)) setDuoGuide(true);
  }, [room?.status, room?.config.duo, named, picking]);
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
  /** 执子：开关开时，对局结束到下一局开始前，仍按刚下完那局的颜色 */
  const stoneIsBlack = (t: TeamId): boolean =>
    game && (playing || roomSwitch('resultByFinishedGame')) ? game.colors[t] === 'black' : room?.config.firstTeam === t;
  const turn = playing ? game?.turn ?? null : null;
  /** 搅局：正在走的这一手，和现在要我点什么 */
  const duo = playing ? room?.duo : undefined;
  const duoAsk = duo?.ask ?? null;
  const myTurn = !!turn && (game?.config.duo ? !!duoAsk && duo!.waiting.includes(me) : turn.userId === me);
  /** 第一次轮到选好点、放干扰点、猜：遮住别的，教一次；做完了记下来 */
  const spotAsk = myTurn && !duo?.cover ? duoAsk : null;
  const spot = spotAsk && !guideSeen(`ban-${spotAsk}`) ? spotAsk : null;
  useEffect(() => (spotAsk ? () => markGuideSeen(`ban-${spotAsk}`) : undefined), [spotAsk]);
  const isHost = room?.hostId === me;
  const request = room?.request ?? null;
  const hasOfflineSeat = !!room?.seats.some((team) => team.some((s) => s && !s.bot && !s.online && !!s.offlineSince && !s.auto));
  const clientNow = useTicker(playing || !!request || !!room?.startAt || !!room?.vote || hasOfflineSeat);
  // 开局阶段的输入（摆子、选颜色、打点、选点）
  const opening = useOpeningInput(game, turn, myTurn, send, (id) => game?.nicknames[id] ?? '?', getEffectiveOpeningLayout(site), oneTap);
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

  // 进房先坐空位，坐满了才留在观战席。点分享的某一局进来、从复盘推演返回的不自动坐
  const autoSat = useRef(false);
  const seatFly = useRef(false);
  useEffect(() => {
    if (!room || !named || autoSat.current) return;
    autoSat.current = true;
    if (entry.game || room.status !== 'waiting' || mySeat) return;
    // 房主先坐 0 队（建房时按房主执色定了 0 队先手还是后手），其他人先坐黑方（先手）
    // 搅局先坐到房主旁边
    const first = room.hostId === me || room.config.duo ? 0 : room.config.firstTeam;
    for (const t of [first, first === 0 ? 1 : 0] as TeamId[]) {
      const i = room.seats[t].findIndex((st) => !st);
      if (i < 0) continue;
      seatFly.current = true;
      send({ t: 'sit', team: t, seat: i });
      return;
    }
  }, [!!room, named]);
  // 入座动效：头像从棋盘中间飞到座位上
  useLayoutEffect(() => {
    if (!seatFly.current || !mySeat) return;
    seatFly.current = false;
    const el = document.querySelector<HTMLElement>(`.sv-circle[data-uid="${CSS.escape(me)}"]`);
    const stage = document.querySelector<HTMLElement>('.board-stage');
    if (!el || !stage) return;
    const b = stage.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    flipFrom(el, { left: b.left + b.width / 2 - r.width, top: b.top + b.height / 2 - r.height, width: r.width * 2, height: r.height * 2 }, 900);
  }, [mySeat?.team, mySeat?.seat]);


  // 落子音效：同一局里手数增加时响一下（进房间、悔棋、换局不响）
  const moveCount = game?.moves.length ?? 0;
  // 用 useLayoutEffect：新棋子在画到屏幕之前就先藏好（等头像踩下去才出现），不会闪一下
  useLayoutEffect(() => {
    const prev = lastMoves.current;
    if (game && prev && prev.game === game.id && moveCount > prev.n) {
      // 只多了一手：下棋的人头像跳到棋盘上踩一脚；一次来好几手（重连、开局摆子）就只响一声
      const mv = game.moves[moveCount - 1];
      const seat = mv && moveCount === prev.n + 1 ? document.querySelector<HTMLElement>(`.sv-circle[data-uid="${CSS.escape(mv.by)}"]`) : null;
      if (!mv || !fxRef.current.fxMove || !siteRef.current.fx.move || !playMoveFx(seat, document.querySelector<SVGSVGElement>('.board-wrap svg.board'), mv.x, mv.y)) playStone();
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
  const titleBase = room ? inviteTitle(roomId, room.config) : `房间 ${roomId} · 群弈五子棋`;
  useEffect(() => {
    document.title = titleBase;
  }, [titleBase]);

  useEffect(() => {
    if (!myTurn) setPreview(null);
  }, [myTurn]);
  /** 搅局：正在挑一个禁点用 🛡️ 消除 */
  const [unban, setUnban] = useState(false);
  useEffect(() => (setPreview(null), setUnban(false)), [duo?.key, duo?.power]);

  // 复盘（局后摆棋）：本机切换，座位上的人进复盘自动取消准备；开局时自动退出
  const [review, setReview] = useState(false);
  const [ruleDragX, setRuleDragX] = useState<number | null>(null);
  const ruleSwipe = useRef<{ x: number; y: number; active: boolean; fromReview: boolean; id: number } | null>(null);
  useEffect(() => {
    if (playing) {
      setReview(false);
      setRuleDragX(null);
      ruleSwipe.current = null;
    }
  }, [playing]);
  /** 顶栏规则胶囊点开的详情 */
  const [ruleTip, setRuleTip] = useState(false);
  /** 简易模式底栏「⋯」的菜单 */
  const [barPanel, setBarPanel] = useState<'none' | 'more'>('none');
  /** 复盘“前进”用：退回去的那几手 */
  const trail = useRef<{ x: number; y: number }[]>([]);
  /** 房主不在座时的投票横幅：点过 × 的那次投票不再显示 */
  const [bannerOff, setBannerOff] = useState('');

  // 后台预下载 AI 权重时，先下这个房间规则要用的（机器人和复盘分析在这台设备上算）
  const roomRule = room?.config.rule;
  useEffect(() => {
    if (roomRule) preloadWhenIdle(roomRule, site.web.features.enginePreloadMetered);
    if (room?.config.duo === 'pick3') void preloadWalls();
  }, [roomRule, room?.config.duo, site.web.features.enginePreloadMetered]);

  // 规则变了（房主改了，或投票通过）：新规则在棋盘中间亮一下，再回到该在的位置
  const ruleKey = room ? JSON.stringify([room.config.duo, room.config.teamSizes, room.config.rule, room.config.opening, room.config.clock, room.config.undoLimit]) : '';
  const prevRuleKey = useRef('');
  const prevConfig = useRef<GameConfig | null>(null);
  /** 最近一次投票（通过后要标出谁同意了）：投票结束后 2 秒内还算数 */
  const lastVote = useRef<{ vote: VoteView; at: number } | null>(null);
  if (room?.vote) lastVote.current = { vote: room.vote, at: Date.now() };
  const [ruleFlash, setRuleFlash] = useState<{ from: GameConfig; vote: VoteView | null } | null>(null);
  useEffect(() => {
    const prev = prevRuleKey.current;
    const from = prevConfig.current;
    prevRuleKey.current = ruleKey;
    prevConfig.current = room?.config ?? null;
    if (!prev || !ruleKey || prev === ruleKey || !from || playing) return;
    const lv = lastVote.current && Date.now() - lastVote.current.at < 2000 ? lastVote.current.vote : null;
    lastVote.current = null;
    setRuleFlash({ from, vote: lv });
    const t = window.setTimeout(() => setRuleFlash(null), 1800);
    return () => window.clearTimeout(t);
  }, [ruleKey]);

  // 规则卡：在棋盘中间（card）、刚改过亮一下（flash）、收进顶栏（top）。换位置时从旧位置弹过去
  const ruleEl = useRef<HTMLElement | null>(null);
  const ruleWhere = useRef('');
  const ruleWhereNow = useRef('');
  const ruleRect = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    const el = ruleEl.current;
    if (el?.getAnimations().length) return;
    const noFlip = ruleWhere.current === 'under' || ruleWhereNow.current === 'under';
    if (!noFlip && el && ruleRect.current && ruleWhere.current && ruleWhere.current !== ruleWhereNow.current) flipFrom(el, ruleRect.current);
    ruleWhere.current = ruleWhereNow.current;
    ruleRect.current = el?.getBoundingClientRect() ?? null;
  });
  // 底栏按钮：留下的平移到新位置，新出现的从右边弹进来
  const barRef = useRef<HTMLDivElement | null>(null);
  const barRects = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const old = barRects.current;
    const next = new Map<string, DOMRect>();
    bar.querySelectorAll<HTMLElement>('[data-k]').forEach((el, i) => {
      const k = el.dataset.k!;
      const was = old.get(k);
      if (el.getAnimations().length) return void next.set(k, was ?? el.getBoundingClientRect());
      const r = el.getBoundingClientRect();
      if (was && (Math.abs(was.left - r.left) > 1 || Math.abs(was.width - r.width) > 1)) flipFrom(el, was);
      else if (!was && old.size) popIn(el, { dx: 48, dy: 0, scale: 0.8, delay: i * 25 });
      next.set(k, r);
    });
    barRects.current = next;
  });
  // 棋盘第一优先级：始终横向铺满可用宽度，不因竖向空间不足而缩小棋盘
  const pageRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const fitKey = useRef('');
  const fitDone = useRef('');
  const fitBoard = () => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.style.maxWidth = '';
  };
  useLayoutEffect(() => {
    if (fitDone.current === fitKey.current) return;
    fitDone.current = fitKey.current;
    fitBoard();
  });
  // 页面宽度：算两队座位能不能放进一行
  const [pageW, setPageW] = useState(() => Math.min(480, window.innerWidth));
  useEffect(() => {
    const f = () => {
      setPageW(pageRef.current?.clientWidth || Math.min(480, window.innerWidth));
      fitBoard();
    };
    window.addEventListener('resize', f);
    setPageW(pageRef.current?.clientWidth || Math.min(480, window.innerWidth));
    return () => window.removeEventListener('resize', f);
  }, []);
  // 观战条：点开从原地展开
  const [specOpen, setSpecOpen] = useState(false);
  const specRef = useRef<HTMLDivElement | null>(null);
  const specRect = useRef<DOMRect | null>(null);
  const toggleSpec = (open: boolean) => {
    specRect.current = specRef.current?.getBoundingClientRect() ?? null;
    setSpecOpen(open);
  };
  useLayoutEffect(() => {
    // 观战条：平滑展开/收起，不回弹（阻尼 1）
    if (specRect.current) flipFrom(specRef.current, specRect.current, 360, 1);
    specRect.current = null;
  }, [specOpen]);
  const [renameText, setRenameText] = useState('');
  // 投票、悔棋求和的回应框：在棋盘中间弹出来
  const voteBoxKey = room?.vote ? room.vote.by + room.vote.expiresAt : '';
  const reqBoxKey = room?.request ? room.request.kind + room.request.expiresAt : '';
  useLayoutEffect(() => {
    popIn(document.querySelector('.bo-box'), { dy: 24, scale: 0.9 });
  }, [voteBoxKey, reqBoxKey]);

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
        {showHistory ? <RoomHistory roomId={roomId} onOpen={(id) => openHistory(id)} /> : null}
        <a class="btn btn-primary" href="/">
          回到首页，新开一局
        </a>
        <Presence show={historyOpen}>{() => <HistoryDialog roomId={roomId} gameId={historyGame} alive={false} onClose={() => setHistoryOpen(false)} />}</Presence>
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
  const rosterIds = new Set(game ? [...game.roster[0], ...game.roster[1]] : []);
  const amPlayer = !!(room.status === 'playing' && rosterIds.has(me));
  const hideUser = (id: string | null) => !!id && id !== me && (blockedIds.has(id) || (fx.hideSpecChat && amPlayer && !rosterIds.has(id)));
  hideRef.current = hideUser;
  const visibleChat = chat.filter((m) => !hideUser(m.userId));
  const showBubble = fx.bubble && site.fx.bubble;
  /** 开关 chatOnlyWhenRoom：人多时（座位超过 2 人）不挂气泡，省出位置 */
  const crowded = room.seats[0].length + room.seats[1].length > 2 && roomSwitch('chatOnlyWhenRoom');
  const sayOf = (id: string) => (showBubble && !crowded && !hideUser(id) ? [...recent].reverse().find((m) => m.userId === id)?.text : undefined);
  const danmaku = fx.danmaku && site.fx.danmaku ? recent.filter((m) => m.userId && !seatedIds.has(m.userId) && !hideUser(m.userId)) : [];
  const propsOn = site.fx.prop && !room.config.noProps;
  const emotesOn = site.fx.emote && !room.config.noEmotes;
  // 计时：当前行动方的已用时间从 turnStart 算起；剩余局时小于步时时，步时同样从剩余局时开始倒计时
  const elapsed = game && turn ? Math.max(0, serverNow - game.clock.turnStart) : 0;
  /** 棋手头像上的步时；搅局每一步的倒计时在横幅上 */
  const stepSeconds = game && !game.config.duo ? game.config.clock.moveSeconds : 0;
  const bankLeft = (t: TeamId) => (game ? game.clock.remaining[t] - (turn?.team === t ? elapsed : 0) : 0);
  const stepLeft = game && turn ? Math.min(stepSeconds ? stepSeconds * 1000 - elapsed : Infinity, bankLeft(turn.team)) : 0;
  // 轮到自己最后 10 秒：沉闷读秒提示音（每秒只响一次）
  const lastTickSecRef = useRef<string>('');
  useEffect(() => {
    if (!playing || !myTurn || !game || !turn || stepLeft <= 0 || stepLeft > 10_000) {
      lastTickSecRef.current = '';
      return;
    }
    const sec = Math.ceil(stepLeft / 1000);
    const key = `${game.id}:${game.moves.length}:${turn.team}:${turn.seat}:${sec}`;
    if (lastTickSecRef.current !== key) {
      lastTickSecRef.current = key;
      playCountdownTick(sec <= 3);
    }
  }, [playing, myTurn, game?.id, game?.moves.length, turn?.team, turn?.seat, Math.ceil(stepLeft / 1000)]);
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
  const canAuto = playing && !!game && !game.config.duo && !!mySeat && game.roster[mySeat.team].length > 1;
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
  /** 黑方 / 白方：对局中按执子，等待中按先手（先手执黑） */
  const sideOf = (t: TeamId): string => (stoneIsBlack(t) ? '黑方' : '白方');
  /** 队名：第一个真人的名字前三个字 + 队（AI 不当队长）；全是机器人用难度名 + AI队；没人就是黑方 / 白方 */
  const teamName = (t: TeamId): string => teamLabel(room.seats[t].map((st) => st?.userId), nameOf, sideOf(t));
  /** 上一局的队名：按那局的名单（座位后来空了也不变） */
  const gameTeamName = (t: TeamId): string => (game ? teamLabel(game.roster[t], nameOf, game.colors[t] === 'black' ? '黑方' : '白方') : teamName(t));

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
  /** 能不能在这一队加机器人。搅局只有房主能在对面有空位时加，加了就是换成打机器人 */
  const canBotIn = (t: TeamId) => canManage(t) && (!room.config.duo || (isHost && t === 1 && room.seats[1].some((st) => !st)));
  const roleOf = (t: TeamId, i: number) => (room.config.duo && room.seats[t].length > 1 ? duoRole(duo, room.seats[t][i]?.userId, t) : undefined);
  /** 禁点规则：对局里用这一局的，开局前用后台现在的方案 */
  const duoBan = (playing && game?.config.duoBan) || activeDuoScheme(site.duo);
  const task: DuoTask | null = !duo || !game?.config.duo ? null : unban ? { tone: 'star', icon: '🛡️', title: duoText(site.duo.texts, 'unban'), sub: duoText(site.duo.texts, 'unbanSub') } : duoTask(site.duo.texts, duo, game.config.duo, duoBan, me, game.colors);
  const duoLeft = duo ? Math.max(0, Math.round((duo.until - serverNow) / 1000)) : 0;
  /** 选点、放干扰点的小字遮罩上说过了，横幅不再重复 */
  const saidOnCover = site.duo.readySeconds > 0 && myTurn && duoAsk !== 'guess' && !unban;
  const duoHow = (c: GameConfig) => {
    const level = c.duo === 'pick3' && !playing && isHost ? botLevelOf(room.seats[1][0]?.userId) : null;
    return c.duo ? (
      <span class="duo-hows">
        <button class="duo-how" onClick={() => setDuoGuide(true)}>怎么玩</button>
        {level === null ? null : (
          <button class="duo-how" onClick={(e) => { setBotTeam(1); setBotSeat(null); setBotAnchor(e.currentTarget.getBoundingClientRect()); setSheet('addBot'); }}>机器人：{BOT_LEVEL_NAMES[level]} ▾</button>
        )}
      </span>
    ) : null;
  };
  const hostName = nameOf(room.hostId) === '?' ? '' : nameOf(room.hostId);
  const ruleLine = shownConfig.duo ? DUO_NAMES[shownConfig.duo] : `${versusLabel(shownConfig)} · ${ruleChoiceOf(shownConfig).name}`;
  const chatSilenced = playing && chatRole !== 'spectator' && !!room.config.silencePlayers;
  // 棋盘下的信息栏（像直播弹幕）：大家说的话最多 3 条，房间动态（扔道具、发表情、进出房间…）只留最新 1 条，
  // 一起按时间排，最新的在最上面，越旧越淡
  const latest3 = (() => {
    const said = visibleChat.filter((m) => m.userId !== null).slice(simple ? -2 : -3);
    const event = [...visibleChat].reverse().find((m) => m.userId === null);
    const all = event && !simple ? [...said, event] : said;
    return all.sort((a, b) => visibleChat.indexOf(b) - visibleChat.indexOf(a));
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
      if (room.cyberMode) {
        flash('赛博斗蛐蛐模式下不能上座');
        return;
      }
      send({ t: 'sit', team: t, seat: i });
      return;
    }
    openMember(st);
  };

  // 下过一手就算学会了点两下落子
  const tapRef = useRef(false);
  if (myTurn && tapTip && !duo && !opening) tapRef.current = true;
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
  const vote = room.vote;
  const voteLeft = vote ? Math.max(0, vote.expiresAt - serverNow) : 0;
  const voteKey = vote ? `${vote.by}:${vote.expiresAt}` : '';
  /** 轮到我投票：座位上、有票、还没表态 */
  const iVote = !!vote && !playing && !!mySeat && vote.voters.includes(me) && !vote.approved.includes(me) && !vote.rejected.includes(me) && voteLeft > 0;
  /** 房主不在座：横幅，不理不算拒绝 */
  const hostBanner = !!vote && isHost && !vote.hostSeated && bannerOff !== voteKey && voteLeft > 0;
  const canPropose = !playing && (isHost || !!mySeat);
  const proposeWhy = room.startAt ? '倒计时中不能改规则' : vote && !isHost ? '正在投票，等这次结束' : '';
  const resultShowing = !!game?.result && !playing && ((!!fxFor && game.id === fxFor) || (!!resultFor && game.id === resultFor));
  // 只有开始对局/显示结算时才把规则框飞到顶栏；点「查看棋盘」（review）时缩小成棋盘下方正中的返回按钮
  const where: 'card' | 'flash' | 'top' | 'under' = ruleFlash && !playing ? 'flash' : playing || resultShowing ? 'top' : review ? 'under' : 'card';
  ruleWhereNow.current = where;
  const ruleName = (c: GameConfig) => (c.duo ? DUO_NAMES[c.duo] : `${versusLabel(c)} · ${ruleChoiceOf(c).name}`);
  /** 规则名；指定开局旁边有「开局列表」，进房的人都能看房主选了哪些 */
  const ruleTitle = (c: GameConfig) => (
    <div class="rc-title">
      <p class="rc-nm">{ruleName(c)}</p>
      {c.opening === 'pick' ? <PickListButton picks={c.picks} /> : null}
    </div>
  );
  const gameMin = (c: GameConfig) => Math.round((c.clock.gameSeconds / 60) * 100) / 100;
  /** 规则几格：局时、步时、加时（搅局不加时）；和 from 不一样的标黄 */
  const ruleKv = (c: GameConfig, from?: GameConfig | null) => {
    const chg = (a: unknown, b: unknown) => (from && JSON.stringify(a) !== JSON.stringify(b) ? ' chg' : '');
    return (
      <div class="rk">
        <span class={'rk-i' + chg(c.clock.gameSeconds, from?.clock.gameSeconds)}><b class="num">{gameMin(c)} 分</b>局时</span>
        <span class={'rk-i' + chg(c.clock.moveSeconds, from?.clock.moveSeconds)}><b class="num">{stepLabel(c.clock.moveSeconds)}</b>步时</span>
        {c.duo ? null : <span class={'rk-i' + chg(c.clock.incrementSeconds, from?.clock.incrementSeconds)}><b class="num">{c.clock.incrementSeconds ? shortDuration(c.clock.incrementSeconds) : '不加'}</b>加时</span>}
      </div>
    );
  };
  /** 投票里每个人的态度 */
  const voterChips = (v: VoteView) => (
    <div class="vchips">
      {v.voters.map((id) => {
        const st = v.by === id ? ['ok', '发起'] : v.approved.includes(id) ? ['ok', '同意'] : v.rejected.includes(id) ? ['no', '反对'] : ['pd', '待定'];
        return (
          <span key={id} class="vchip">
            {nameOf(id)}
            <em class={st[0]}>{st[1]}</em>
          </span>
        );
      })}
      {allSeats.some((st) => st?.bot) ? <span class="vchip"><em class="pd">机器人默认同意</em></span> : null}
    </div>
  );
  const voteSummary = (c: GameConfig) => `局时 ${gameMin(c)} 分 · 步时 ${stepLabel(c.clock.moveSeconds)} · 加时 ${c.clock.incrementSeconds ? shortDuration(c.clock.incrementSeconds) : '不加'}`;
  const enterReview = () => {
    if (myReady) send({ t: 'ready', ready: false });
    setReview(true);
    setRuleTip(false);
  };
  // 复盘的“前进”：记住退回去的那几手，前进就照着摆回来
  if (free) {
    const t = trail.current;
    const onTrail = t.length >= free.moves.length && free.moves.every((m, i) => t[i]!.x === m.x && t[i]!.y === m.y);
    if (!onTrail) trail.current = free.moves.map((m) => ({ x: m.x, y: m.y }));
  }
  const nextFree = free ? trail.current[free.moves.length] : undefined;
  const inRoster = playing && !!mySeat;
  // 底栏：开局后的观众平铺（watch）；开局前观众「查看棋盘 / 显示规则」；选手开局前「查看棋盘」「想换规则」，看棋盘时「显示规则」「后退」「前进」；对局中「悔棋」「认输」「求和」
  const barMode: 'watch' | 'pre-watch' | 'watch-review' | 'seat' | 'seat-review' | 'play' = inRoster ? 'play' : playing ? 'watch' : mySeat ? (review ? 'seat-review' : 'seat') : review ? 'watch-review' : 'pre-watch';
  const closePanels = () => setBarPanel('none');

  // 两队座位永远保持一行（1v1～4v4 同高不跳动棋盘）；单队 >= 3 人时切紧凑模式，保证 8 人同排且倒计时不重叠
  const seatNeed = (n: number) => Math.max(58, n * 42 + Math.max(0, n - 1) * 2 + 10);
  const oneRow = true;
  const denseTeam = room.seats[0].length >= 3 || room.seats[1].length >= 3;
  /** 加入某一方：坐这一队第一个空位 */
  const sitIn = (t: TeamId) => {
    const i = room.seats[t].findIndex((st) => !st);
    if (i >= 0) send({ t: 'sit', team: t, seat: i });
  };
  /** 离开房间回首页 */
  const leaveRoom = (to = '/battle') => {
    setLeaving(true);
    send({ t: 'leave' });
    window.setTimeout(() => {
      client.current?.stop();
      location.href = to;
    }, 150);
  };
  /** 对局中我这队只有我一个人：退出就认输 */
  const soloInGame = !!(playing && game && mySeat && game.roster[mySeat.team].length === 1);
  const roomTitle = room.config.name || `${hostName}的房间`;
  const isAllBotSeated = allSeats.length > 0 && allSeats.every((st) => !!st && st.bot !== undefined);
  const isAllBotGame = playing && !!game && [...game.roster[0], ...game.roster[1]].every((id) => id.startsWith('bot:'));
  const cyberMode = !!room.cyberMode || isAllBotGame;

  const guideSteps: GuideStep[] = [
    { target: 'share', chapter: '分享', title: '把房间分享给朋友', onEnter: () => (setSheet('none'), closePanels()), body: <>点右上角<b>分享</b>，可以发<b>链接</b>，也可以发<b>海报</b>。朋友点开链接、或长按海报识别二维码，就直接进到这个房间。</> },
    { target: ['share-copy', 'share-send'], union: true, chapter: '分享', title: '链接还是海报，随你选', onEnter: () => setSheet('invite'), body: <>海报两边的 <b>‹ ›</b> 换样式，一共 4 种。<br /><b>分享</b>：把海报图片直接发出去。<br /><b>复制链接</b>：复制一句邀请文字和链接，粘贴到群里就行。</> },
    ...(wechat
      ? ([
          { target: 'wechat-menu', chapter: '分享', title: '在微信里：点右上角 ···', onEnter: () => setSheet('none'), body: <>点右上角 <b>···</b>，选<b>「发送给朋友」</b>，挑好友或群就发出去了，对方收到的是一张带标题的卡片。</>, art: <WeChatMenuArt pick="send" /> },
          { target: 'wechat-menu', chapter: '分享', title: '收成浮窗，下次一点就回来', body: <>等朋友的时候想去聊天？点 <b>···</b> 选<b>「浮窗」</b>，房间会收在微信里。回微信后点浮窗，直接回到这个房间，不用再翻聊天记录找链接。</>, art: <WeChatMenuArt pick="float" /> },
        ] as GuideStep[])
      : []),
    { target: 'teams', chapter: '座位', title: '选座位', onEnter: () => setSheet('none'), body: <>进房间会自动坐到空位上，坐满了才进观战席。点空位 <b>+</b> 可以换座位，头像上打了 ✓ 表示已准备。<b>1 号位是队长</b>（戴皇冠，机器人不当队长），赢了显示「队长名+队获胜」。</>, art: <HostNote>队长可以点队伍框右上角的 <b>AI</b> 给本队加机器人，点机器人头像上的 × 移除，房主两队都能管。点队员可以请他下座位，点别人头像可以扔道具、转让房主。</HostNote> },
    { target: ['ready', 'status'], chapter: '座位', title: '准备，自动开局', body: <>坐下后点棋盘中间的<b>「准备」</b>。全员准备后三秒开局，倒计时里点「取消准备」可以叫停。</> },
    { target: 'status', chapter: '规则', title: '想玩别的规则', body: <>棋盘中间是本局规则。点底栏<b>「想换规则」</b>改规则：房主改完直接生效；其他人提交后座位上的人投票，有人反对就不改。改完所有人重新准备。</> },
    { target: 'free', chapter: '复盘', title: '查看棋盘', body: <>点底栏<b>「查看棋盘」</b>，上一局的终局留在棋盘上，<b>座位上的人</b>可以接着摆、后退、前进（第一局前也能空盘摆），观众只能看。点「显示规则」回来。看棋盘会自动取消准备。</> },
    { target: ['history', 'more'], chapter: '复盘', title: '历史对局', body: <>在底栏<b>「历史对局」</b>（底栏放不下时在「更多」里）看这个房间下过的每一局。点<b>「去复盘」</b>打开复盘推演，可以接着摆、让 AI 分析。</> },
    { target: 'chat', chapter: '聊天', title: '打开聊天', body: <>点这里打开聊天，有新消息会显示红点。最新几条消息显示在棋盘下方，观战的人在底栏上方。昵称和头像在首页右上角修改。</> },
    { target: 'teams', chapter: '聊天', title: '气泡和弹幕', onEnter: demoChat, body: <><b>座位上的人</b>说话，会冒在他的头像旁边，6 秒后消失。<br /><b>观众</b>说的话变成弹幕，从屏幕上方飘过，不挡落子。</> },
    { target: 'settings', chapter: '聊天', title: '觉得乱？可以关掉', onEnter: () => setSheet('none'), body: <>右上角<b>齿轮</b>：换主题，还有<b>「特效与聊天」</b>：落子、表情、道具特效，语音、弹幕、气泡、结算动画都能关；下棋时还能屏蔽观众聊天。点别人头像可以<b>屏蔽 TA</b>。{isHost ? <>你是房主，也可以在这里关掉整个房间的道具、表情和语音。</> : null}</> },
  ];

  // 全员准备后的开局倒计时（秒）
  const startLeft = room.startAt ? Math.max(0, Math.ceil((room.startAt - serverNow) / 1000)) : null;
  const tip = playing
    ? ''
    : review
      ? freeCaption + (mySeat ? '' : ' · 你只能看')
      : !mySeat
        ? simple
          ? '你在观战，点「加入游戏」坐下'
          : '你在观战席，点棋盘上的「加入」或空位 + 入座'
        : filled < allSeats.length
          ? `等待坐满：还差 ${allSeats.length - filled} 个座位`
          : !allReady
            ? `还差 ${allSeats.filter((st) => st && !st.ready).length} 人准备，都准备好就自动开局`
            : '都准备好了，马上开局';
  // 棋盘大小只在这些时候重算：进房、人数变、开局/结束（对局中什么都不能让棋盘变大小或挪位置）、窗口大小变。
  // 开局前状态变化（入座、复盘、提示文字）也会重算；聊天行数不算，下面固定留了 4 行的位置。
  fitKey.current = playing
    ? ['play', game?.id, oneRow, room.seats[0].length, room.seats[1].length].join()
    : [!!mySeat, review, where, tip, oneRow, room.seats[0].length, room.seats[1].length, startLeft !== null].join();

  const icon = (d: string) => <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: d }} />;
  const IC = {
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12z"/>',
    hist: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/>',
    bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4M9 14v.2M15 14v.2"/>',
  };
  /** 规则卡（棋盘中间）：本局规则 / 刚改的规则 / 正在投票的提议 */
  const ruleCard = (
    <div class={`rcard${where === 'flash' ? ' flash' : ''}`} ref={(el) => void (where !== 'top' && (ruleEl.current = el))} data-guide="status">
      <p class="rc-lb">
        {where === 'flash' ? <span class="ok">规则已更改 · 准备已清零</span> : vote ? <span>{vote.by === me ? '你' : nameOf(vote.by)} 提议改规则 · {Math.ceil(voteLeft / 1000)} 秒</span> : '本局规则'}
        {startLeft === null && !vote && !room.config.duo ? <RuleHelpButton rule={room.config.rule} opening={room.config.opening} /> : null}
      </p>
      {ruleTitle(vote && where !== 'flash' ? vote.config : room.config)}
      {room.config.duo ? <p class="rc-hint">{duoDesc(site.duo.texts, room.config.duo)}</p> : null}
      {vote && where !== 'flash' ? ruleKv(vote.config, room.config) : ruleKv(room.config, where === 'flash' ? ruleFlash!.from : null)}
      {duoHow(room.config)}
      {vote && where !== 'flash' ? voterChips(vote) : where === 'flash' && ruleFlash?.vote ? voterChips({ ...ruleFlash.vote, approved: [...ruleFlash.vote.approved, room.hostId] }) : null}
      {vote && where !== 'flash' && !iVote ? <p class="rc-hint">现在是：{ruleName(room.config)}</p> : null}
    </div>
  );

  /** 每方时间的说法：「每方 10 分钟」，有步时、加时再加在后面 */
  const timeLine = (c: GameConfig) =>
    `每方 ${gameMin(c)} 分钟` + (c.clock.moveSeconds ? ` · 每步 ${shortDuration(c.clock.moveSeconds)}` : '') + (c.clock.incrementSeconds ? ` · 每步加 ${shortDuration(c.clock.incrementSeconds)}` : '');
  /** 简易模式的规则卡：人数和规则、每方时间、更换规则 */
  const simpleCard = (() => {
    const c = vote && where !== 'flash' ? vote.config : room.config;
    return (
      <div class={`rcard${where === 'flash' ? ' flash' : ''}`} ref={(el) => void (where !== 'top' && (ruleEl.current = el))} data-guide="status">
        {where === 'flash' || vote ? (
          <p class="rc-lb">{where === 'flash' ? <span class="ok">规则已更改 · 准备已清零</span> : <span>{vote!.by === me ? '你' : nameOf(vote!.by)} 提议改规则 · {Math.ceil(voteLeft / 1000)} 秒</span>}</p>
        ) : null}
        {ruleTitle(c)}
        {c.duo ? <p class="rc-hint">{duoDesc(site.duo.texts, c.duo)}</p> : null}
        <p class="s-time">{timeLine(c)}</p>
        {duoHow(c)}
        {vote && where !== 'flash' ? voterChips(vote) : null}
        {vote && where !== 'flash' && !iVote ? <p class="rc-hint">现在是：{ruleName(room.config)} · {timeLine(room.config)}</p> : null}
        {canPropose && !vote && startLeft === null ? (
          <button class="s-change" onClick={() => (proposeWhy ? flash(proposeWhy) : setSheet('settings'))}>
            更换规则
          </button>
        ) : null}
      </div>
    );
  })();

  // ---------- 布局槽位（支持 /debug/room 本地实时套用） ----------
  const barState: BarState = barMode === 'pre-watch' ? 'preWatch' : barMode === 'watch-review' ? 'watchReview' : barMode === 'seat-review' ? 'seatReview' : barMode;
  const openingLayout = useMemo(() => getEffectiveOpeningLayout(site), [site]);
  const roomLayout = useMemo(() => (simple ? simpleRoomLayout(simpleCfg.roomLayout?.layout) : getEffectiveRoomLayout(site)), [site, simple]);
  const slots = roomLayout[barState];
  /** 复盘（非正常对局）只显示开局名角标、不弹大图：退到第 3 手之前匹配不上自动消失，重新打到第 3 手再出现 */
  const reviewOpeningLabel = free ? matchOpeningLabel(free.moves, site.openingLabels) : null;

  /** 这个按钮现在能不能出现 */
  const actionAvail = (k: RoomActionId): boolean => {
    if (k === 'auto') return canAuto && (away.manual || away.premium);
    if (k === 'reset') return barState === 'seatReview' && !!free?.gameId;
    if (k === 'rules') return canPropose;
    if (k === 'guide') return !playing;
    if (k === 'ready' || k === 'stand') return !playing && !!mySeat;
    if (k === 'join0' || k === 'join1' || k === 'join') return !playing && !mySeat;
    if (k === 'view') return !playing && !review;
    if (k === 'unreview') return !playing && review;
    if (k === 'bwd' || k === 'fwd') return !playing && review && !!mySeat;
    if (k === 'undo' && game?.config.duo) return false;
    if (k === 'undo' || k === 'resign' || k === 'draw') return playing && !!mySeat;
    return true;
  };
  const resolveRuntime = (k: RoomActionId): ActionRuntime => {
    const closeAnd = (fn: () => void) => () => {
      closePanels();
      fn();
    };
    switch (k) {
      case 'chat': return { unread, onClick: closeAnd(openChat) };
      case 'hist': return { onClick: closeAnd(() => openHistory()) };
      case 'guide': return { onClick: closeAnd(() => setGuideOn(true)) };
      case 'auto': return { disabled: !!myAuto, onClick: closeAnd(() => (away.premium ? setSheet('auto') : send({ t: 'auto', on: true }))) };
      case 'reset': return { disabled: freeAtEnd, onClick: closeAnd(() => free && freeLive && send({ t: 'free', op: { op: 'reset' }, rev: free.rev })) };
      case 'view': return { onClick: closeAnd(enterReview) };
      case 'unreview': return { onClick: closeAnd(() => setReview(false)) };
      case 'bwd': return { disabled: !free?.moves.length, onClick: closeAnd(() => free && freeLive && free.moves.length > 0 && send({ t: 'free', op: { op: 'back' }, rev: free.rev })) };
      case 'fwd': return { disabled: !nextFree, onClick: closeAnd(() => free && freeLive && nextFree && send({ t: 'free', op: { op: 'play', x: nextFree.x, y: nextFree.y }, rev: free.rev })) };
      case 'rules': return { onClick: closeAnd(() => (proposeWhy ? flash(proposeWhy) : setSheet('settings'))) };
      case 'undo': return { label: `悔棋 ${undoLeftMine}`, disabled: !!request || undoLeftMine === 0 || !canUndoNow, onClick: closeAnd(() => (track('undo'), send({ t: 'undo' }))) };
      case 'resign': return { disabled: !!request, onClick: closeAnd(() => setSheet('resign')) };
      case 'draw': return { disabled: !!request, onClick: closeAnd(() => (track('draw_offer'), send({ t: 'draw' }))) };
      case 'ready': return { label: myReady ? '取消准备' : '准备', tone: myReady ? 'cancel' : 'go', onClick: closeAnd(() => send({ t: 'ready', ready: !myReady })) };
      case 'stand': return { onClick: closeAnd(() => send({ t: 'stand' })) };
      case 'join0': {
        const t = room.config.firstTeam;
        const full = room.seats[t].every(Boolean);
        const nm = simple ? sideOf(t) : teamName(t);
        return { label: full ? `${nm}已满` : `加入${nm}`, disabled: full, onClick: closeAnd(() => sitIn(t)) };
      }
      case 'join1': {
        const t: TeamId = room.config.firstTeam === 0 ? 1 : 0;
        const full = room.seats[t].every(Boolean);
        const nm = simple ? sideOf(t) : teamName(t);
        return { label: full ? `${nm}已满` : `加入${nm}`, disabled: full, onClick: closeAnd(() => sitIn(t)) };
      }
      case 'join': {
        const seated = (t: TeamId) => room.seats[t].filter(Boolean).length;
        const open = ([room.config.firstTeam, room.config.firstTeam === 0 ? 1 : 0] as TeamId[]).filter((t) => room.seats[t].some((st) => !st));
        const t = open.sort((a, b) => seated(a) - seated(b))[0];
        return { label: t === undefined ? '座位满了' : '加入游戏', disabled: t === undefined || !!room.cyberMode, onClick: closeAnd(() => t !== undefined && sitIn(t)) };
      }
      case 'share': return { onClick: closeAnd(() => setSheet('invite')) };
      case 'gap': return { onClick: () => {} };
      case 'settings': return { active: !!prefsAnchor, onClick: (e) => setPrefsAnchor(prefsAnchor ? null : (e.currentTarget as HTMLElement).getBoundingClientRect()) };
    }
  };
  /** 区域里能出现的按钮；只剩「空位」时整块不显示 */
  const slotActions = (list: typeof slots.under) => {
    const shown = list.filter((x) => actionAvail(x.id));
    return shown.some((x) => x.id !== 'gap') ? shown : [];
  };
  const ruleLeftActions = slotActions(slots.ruleLeft).filter((item) => item.id !== 'view');
  const ruleRightActions = slotActions(slots.ruleRight);
  const cardActions = slotActions(slots.card);
  const underActions = slotActions(slots.under);

  /** 简易模式的一排座位：t 队，bottom 是下面一排 */
  const simpleRow = (t: TeamId, bottom: boolean) => {
    const dark = stoneIsBlack(t);
    const active = playing && turn?.team === t;
    const stepOn = playing && !!stepSeconds;
    return (
      <SimpleSeatRow
        team={t}
        stone={dark ? 'black' : 'white'}
        marks={roomSwitch('teamColorMarks')}
        side={sideOf(t)}
        clock={fmt(playing && game ? bankLeft(t) : room.config.clock.gameSeconds * 1000)}
        clockActive={!!active}
        clockLow={playing && bankLeft(t) < 30_000}
        bottom={bottom}
        seats={room.seats[t].map((st, i) => {
          const seatActive = duo ? !!st && duo.waiting.includes(st.userId) : !!active && turn?.seat === i;
          const off = awayLeft(st, t);
          const chip: CornerSeat['chip'] = !st
            ? null
            : !st.bot && !st.online
              ? { text: off ? `掉线 ${off.left}` : '掉线', tone: 'off' }
              : !playing
                ? st.ready || st.bot ? { text: '已准备', tone: 'ok' } : { text: '未准备', tone: 'wait' }
                : stepOn
                  ? { text: `步时 ${fmt(seatActive ? stepLeft : stepSeconds * 1000)}`, tone: seatActive ? (stepLeft <= 10_000 ? 'last10' : 'on') : 'step' }
                  : null;
          return { seat: st, index: i, mine: st?.userId === me, host: !!st && st.userId === room.hostId, chip, active: seatActive, say: st ? sayOf(st.userId) : undefined, canRemove: !playing && !!st?.bot && canManage(t), canBot: !st && canBotIn(t), role: roleOf(t, i) };
        })}
        onTap={(i) => tapSeat(t, i)}
        onRemove={(i) => send({ t: 'removeBot', team: t, seat: i })}
        onBot={(i, el) => {
          setBotTeam(t);
          setBotSeat(i);
          setBotAnchor(el.getBoundingClientRect());
          setSheet('addBot');
        }}
        onChoose={(i, el) => setSeatPick({ team: t, seat: i, anchor: el.getBoundingClientRect() })}
      />
    );
  };
  /** 简易模式：自己这队在下面；观战时先手队在下面 */
  /** 下面一排固定是先手队，不跟着「我」走：点上面的空位就能看到自己上去 */
  const bottomTeam: TeamId = room.config.firstTeam;
  const topTeam: TeamId = bottomTeam === 0 ? 1 : 0;
  /** 四角头像布局（简易模式，完整模式普通对局也用）：双人搅局和赛博斗蛐蛐还用原来的队伍框 */
  const corner = simple || (!duo && !cyberMode && !prefs.get('classicLayout'));

  return (
    <div class={`page room-page${cyberMode ? ' cyber-mode' : ''}${simple ? ' simple-mode' : ''}`} ref={pageRef}>
      {/* 顶部悬浮信息栏：返回、房间名、房间号、（收起时的）规则胶囊、分享、设置。设置全房间只有这一处 */}
      <header class="room-island glass">
        <a
          class="ri-icon plain"
          href="/battle"
          aria-label="返回房间列表"
          onClick={(e) => {
            // 返回就是离开房间
            e.preventDefault();
            if (playing && mySeat) setExitAsk(true);
            else if (isHost && [...room.seats.flat(), ...room.spectators].some((p) => p && !('bot' in p && p.bot) && p.userId !== me)) setLeaveAsk(true);
            else leaveRoom();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </a>
        <span class="ri-title">
          {isHost ? (
            <button class="ri-name" aria-label={`房间名：${roomTitle}，点一下改名`} onClick={() => (setRenameText(room.config.name ?? ''), setSheet('rename'))}>
              <b>{roomTitle}</b>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
            </button>
          ) : (
            <b>{roomTitle}</b>
          )}
          <span class="num">房间号 {room.id}{dropped ? ' · 重连中…' : ''}</span>
        </span>
        <span class="grow" />
        {where === 'top' ? (
          <button
            class={`ri-chip${review ? '' : ' q'}`}
            ref={(el) => void (el && (ruleEl.current = el))}
            aria-label={review ? `规则：${ruleName(shownConfig)}` : `本局规则：${ruleName(shownConfig)}，点开看详情`}
            aria-expanded={review ? undefined : ruleTip}
            onClick={() => !review && setRuleTip(!ruleTip)}
            data-guide="status"
          >
            <span class="ri-chip-t">{ruleName(shownConfig)}</span>
            {review ? null : <i aria-hidden="true">?</i>}
          </button>
        ) : null}
        {simple ? (
          <button class="s-invite" onClick={() => setSheet('invite')} data-guide="share">
            邀请好友
          </button>
        ) : (
          <button class="ri-icon" aria-label="分享" onClick={() => setSheet('invite')} data-guide="share">
            {icon(IC.share)}
          </button>
        )}
        <button
          class={`ri-icon${prefsAnchor ? ' on' : ''}`}
          aria-label="设置"
          aria-haspopup="menu"
          aria-expanded={!!prefsAnchor}
          data-guide="settings"
          onClick={(e) => setPrefsAnchor(prefsAnchor ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())}
        >
          <GearIcon />
        </button>
      </header>

      {cyberMode ? (
        <div class="cyber-mode-banner" role="status" aria-label="赛博斗蛐蛐模式">
          <span class="cyber-dot" aria-hidden="true" />
          <span>赛博斗蛐蛐模式</span>
          <span class="cyber-tag">AI vs AI</span>
        </div>
      ) : null}

      {seatPick ? (
        <>
          <div class="drawer-catch clear" style={{ zIndex: 80 }} onClick={() => setSeatPick(null)} />
          <div class="pop" role="menu" style={{ zIndex: 81, top: seatPick.anchor.bottom + 6, left: Math.max(8, Math.min(window.innerWidth - 176, seatPick.anchor.left - 40)), width: '168px' }}>
            <button class="pop-item" role="menuitem" onClick={() => (setSeatPick(null), tapSeat(seatPick.team, seatPick.seat))}>加入座位</button>
            <button
              class="pop-item"
              role="menuitem"
              onClick={() => {
                const pk = seatPick;
                setSeatPick(null);
                setBotTeam(pk.team);
                setBotSeat(pk.seat);
                setBotAnchor(pk.anchor);
                setSheet('addBot');
              }}
            >
              加机器人
            </button>
          </div>
        </>
      ) : null}
      <SettingsMenu
        anchor={prefsAnchor}
        onClose={() => setPrefsAnchor(null)}
        blocked={blocked}
        onUnblock={toggleBlock}
        room={{ config: room.config, isHost, onRoomSwitch: (k, on) => send({ t: 'config', patch: { [k]: on } }) }}
      />
      {/* 顶栏规则胶囊的详情（对局中、看结果时） */}
      {ruleTip && where === 'top' && !review ? (
        <>
          <div class="drawer-catch clear" onClick={() => setRuleTip(false)} />
          <div class="rule-tip" role="dialog" aria-label="本局规则">
            <span class="rc-lb">本局规则</span>
            {ruleTitle(shownConfig)}
            {ruleKv(shownConfig)}
            {shownConfig.duo ? <><span>{duoDesc(site.duo.texts, shownConfig.duo)}</span>{duoHow(shownConfig)}</> : <RuleHelpButton rule={shownConfig.rule} opening={shownConfig.opening} class="rule-tip-help">看规则图解</RuleHelpButton>}
          </div>
        </>
      ) : null}
      {/* 房主不在座：有人提议改规则，顶部横幅，可以直接通过或否决；不理也不算拒绝 */}
      {hostBanner && vote ? (
        <div class="vote-banner" role="alert">
          <button class="vb-x" aria-label="先不管" onClick={() => setBannerOff(voteKey)}>×</button>
          <p>
            <b>{nameOf(vote.by)}</b> 提议改为 {ruleName(vote.config)}
            <span>{voteSummary(vote.config)}</span>
          </p>
          <div class="row">
            <button class="btn grow" onClick={() => send({ t: 'vote', accept: false })}>否决</button>
            <button class="btn btn-primary grow" onClick={() => send({ t: 'vote', accept: true })}>直接通过</button>
          </div>
          <s style={{ animationDuration: `${Math.max(0, vote.expiresAt - room.now)}ms` }} />
        </div>
      ) : null}
      <CloseWarning at={room.closeAt ?? null} onAlive={() => send({ t: 'alive' })} />
      {dropped ? <div class="banner">连接中断，正在重连。你的座位会保留。</div> : null}

      {/* 座位永远单排固定高度（1v1～4v4 不跳动棋盘）；人多时紧凑显示。简易模式是上下两排四角 */}
      {corner ? simpleRow(topTeam, false) : <div class={`seat-strip one${denseTeam ? ' dense' : ''}`} data-guide="teams">
        {([0, 1] as const).map((t) => {
          const active = playing && turn?.team === t;
          const black = playing && game ? game.colors[t] === 'black' : null;
          // 队伍框按执子定深浅：执黑（先手，交换后随执子对调）深色、棋子黑；执白浅色、棋子白。等待阶段按先手定
          const dark = stoneIsBlack(t);
          const last10 = active && stepLeft <= 10_000;
          const labelName = teamName(t);
          const sideTitle = labelName && labelName !== sideOf(t) ? `${sideOf(t)}(${labelName})` : sideOf(t);
          return (
            <div
              key={`team${t}`}
              class={`tbox glass t${t} ${dark ? 'fr-dark' : 'fr-light'}${active ? ' active' : ''}${active && myTurn && !turnAck && (game?.roster[t].length ?? 0) > 1 ? ' turn-pulse' : ''}`}
              style={{ ['--pulse' as string]: dark ? '#3a4049' : '#c9b58c', ...(oneRow ? { flex: `${seatNeed(room.seats[t].length)} 1 0` } : null) }}
              onClick={active ? () => setTurnAck(true) : undefined}
            >
              <div class="tb-top">
                <span class="tb-n">
                  {black !== null ? <i class={`tb-dot ${black ? 'bk' : 'wh'}`} aria-hidden="true" /> : <i class={`tb-dot ${dark ? 'bk' : 'wh'}`} aria-hidden="true" />}
                  <b>{sideTitle}</b>
                </span>
                {playing && game ? (
                  <span class="tb-clock num" aria-label="剩余局时" style={bankLeft(t) < 30_000 ? { color: '#e03131' } : undefined}>{fmt(bankLeft(t))}</span>
                ) : (
                  <span class="tb-sub">{room.config.firstTeam === t ? '先手' : '后手'}</span>
                )}
              </div>
              <span class="tb-seats">
                {room.seats[t].map((st, i) => {
                  const seatActive = duo ? !!st && duo.waiting.includes(st.userId) : active && turn?.seat === i;
                  return (
                    <SeatAvatar
                      key={i}
                      seat={st}
                      team={t}
                      index={i}
                      stone={dark ? 'black' : 'white'}
                      mine={st?.userId === me}
                      host={!!st && st.userId === room.hostId}
                      captain={i === 0 && !!st && !st.bot && !room.config.duo}
                      role={roleOf(t, i)}
                      playing={playing}
                      active={seatActive}
                      stepText={seatActive && stepSeconds ? fmt(stepLeft) : undefined}
                      last10={seatActive && last10}
                      say={st ? sayOf(st.userId) : undefined}
                      away={awayLeft(st, t)}
                      canRemove={!playing && !!st?.bot && canManage(t)}
                      onRemove={() => send({ t: 'removeBot', team: t, seat: i })}
                      onTap={() => tapSeat(t, i)}
                    />
                  );
                })}
              </span>
              {/* 最后 10 秒：大号红字读秒放在行动方队伍框上，不挡棋盘；位置/大小可在 /debug/room 调 */}
              {playing && active && stepLeft > 0 && last10 ? (
                <span key={Math.ceil(stepLeft / 1000)} class="tb-last10 num" aria-hidden="true" style={countdownStyle(openingLayout.countdown)}>
                  {Math.ceil(stepLeft / 1000)}
                </span>
              ) : null}
              {canBotIn(t) ? (
                <button
                  class="tb-ai"
                  style={openingLayout.aiBtn ? { top: `${openingLayout.aiBtn.y}%`, right: `${100 - openingLayout.aiBtn.x}%`, transform: `scale(${openingLayout.aiBtn.scale})`, transformOrigin: 'right top' } : undefined}
                  aria-label={`给${sideOf(t)}加机器人`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setBotTeam(t);
                    setBotSeat(null);
                    setBotAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                    setSheet('addBot');
                  }}
                >
                  {icon(IC.bot)}添加AI机器人
                </button>
              ) : null}
            </div>
          );
        })}
      </div>}

      {/* 棋盘：规则卡、倒计时、投票、悔棋求和请求都叠在棋盘上 */}
      <div
        class={`board-stage${spot ? ' duo-spot' : ''}`}
        ref={stageRef}
        onPointerDown={(e) => {
          if (playing || where === 'top' || simple) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          const el = e.target as HTMLElement | null;
          if (el?.closest('.rc-btns, .rc-corner, button, a, input, .b-edge-pull')) return;
          ruleSwipe.current = { x: e.clientX, y: e.clientY, active: false, fromReview: review, id: e.pointerId };
        }}
        onPointerMove={(e) => {
          const st = ruleSwipe.current;
          if (!st || st.id !== e.pointerId) return;
          const dx = e.clientX - st.x;
          const dy = e.clientY - st.y;
          if (!st.active) {
            if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
            if (Math.abs(dy) > Math.abs(dx)) {
              ruleSwipe.current = null;
              return;
            }
            if (!st.fromReview && dx < 0) return;
            if (st.fromReview && dx > 0) return;
            st.active = true;
          }
          setRuleDragX(st.fromReview ? Math.min(0, dx) : Math.max(0, dx));
        }}
        onPointerUp={(e) => {
          const st = ruleSwipe.current;
          if (!st || st.id !== e.pointerId) return;
          ruleSwipe.current = null;
          if (!st.active) {
            setRuleDragX(null);
            return;
          }
          const dx = e.clientX - st.x;
          const threshold = Math.max(56, (stageRef.current?.clientWidth ?? 320) * 0.2);
          if (!st.fromReview && dx > threshold) setReview(true);
          else if (st.fromReview && -dx > threshold) setReview(false);
          setRuleDragX(null);
        }}
        onPointerCancel={() => {
          ruleSwipe.current = null;
          setRuleDragX(null);
        }}
      >
        {/* 局后摆棋：「返回准备」放在棋盘上方坐标那一行中间 */}
        {!playing && review ? (
          <button type="button" class="review-return-top" onClick={() => setReview(false)}>
            返回准备
          </button>
        ) : null}
        {playing ? (
          <>
          {spot ? <DuoSpot ask={spot} /> : null}
          {task ? <DuoTaskBar task={saidOnCover ? { ...task, sub: undefined } : task} left={duo!.step === 'reveal' || duo!.cover ? null : duoLeft} /> : null}
          <div class={`board-wrap${task ? ` duo-frame ${task.tone}` : ''}`} onPointerDown={() => setTurnAck(true)}>
            {game && !task ? (
              <span class="board-state live">
                <i />
                {opening
                  ? `开局 · ${opening.hint}`
                  : isAllBotGame && room.aiPaused
                    ? `赛博斗蛐蛐 · 已暂停（第 ${game.moves.length} 手）`
                      : `对局中 · 第 ${game.moves.length + 1} 手${turn ? ` · ${myTurn ? '轮到你' : `轮到 ${nameOf(turn.userId)}`}` : ''}`}
              </span>
            ) : null}
            {playing && opening ? opening.panel : null}
            {task && duo?.cover ? <DuoCover texts={site.duo.texts} task={task} fake={duoAsk === 'fake'} stone={game!.colors[duo.team]} left={duoLeft} onReady={(place) => send({ t: 'duoReady', key: duo.key, place })} /> : null}
            <OpeningBadge
              label={openingLabel}
              moves={stones}
              rule={game?.config.rule}
              layout={openingLayout}
              animate={
                (!!openingLabel && (
                  game?.moves.length === Math.max(openingLabel.pattern.length, 1)
                  || game?.moves.length === 4
                  || game?.moves.length === 5
                ))
                || (!!game?.config.balancedOpening && game.moves.length === game.openingMoves)
              }
            />
            <Board
              stones={stones}
              showNumbers={showNumbers}
              showCoords={showCoords}
              marks={hintsOn && myTurn && !opening ? blackForbidden : undefined}
              allowed={forced?.points ?? opening?.allowed}
              ghosts={opening?.ghosts}
              preview={preview && turn && !opening ? { ...preview, stone: turn.stone } : null}
              duoMarks={duo?.marks}
              bans={game?.bans}
              bansPick={unban}
              onPick={
                opening
                  ? opening.onPick
                  : unban
                    ? (p) => {
                        const near = game!.bans!.filter(canUnban).map((b) => ({ b, d: Math.max(Math.abs(b.x - p.x), Math.abs(b.y - p.y)) })).sort((a, b) => a.d - b.d)[0];
                        if (near && near.d <= 1) send({ t: 'duoPower', key: duo!.key, x: near.b.x, y: near.b.y });
                        setUnban(false);
                      }
                  : game?.config.duo
                    ? duoAsk && myTurn
                      ? (p) => {
                          // 猜点：点在 ? 上或紧挨着就算，点一下就定；其他步骤和平时落子一样点两下
                          if (duoAsk === 'guess') {
                            const near = duo!.marks.map((m) => ({ m, d: Math.max(Math.abs(m.x - p.x), Math.abs(m.y - p.y)) })).sort((a, b) => a.d - b.d)[0];
                            if (near && near.d <= 1) send({ t: 'duoPoint', key: duo!.key, x: near.m.x, y: near.m.y });
                            return;
                          }
                          if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
                          if (game.bans?.some((b) => b.x === p.x && b.y === p.y && (b.stone === 'both' || b.stone === turn?.stone))) return;
                          // 放干扰点一定点两下：第一下队友能看到
                          if ((oneTap && duoAsk !== 'fake') || (preview && preview.x === p.x && preview.y === p.y)) {
                            send({ t: 'duoPoint', key: duo!.key, x: p.x, y: p.y });
                            setPreview(null);
                          } else {
                            setPreview(p);
                            if (duoAsk === 'fake') send({ t: 'duoAim', key: duo!.key, x: p.x, y: p.y });
                          }
                        }
                      : undefined
                  : isAllBotGame && room.aiPaused && isHost
                    ? (p) => {
                        if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
                        send({ t: 'aiControl', op: 'play', x: p.x, y: p.y });
                      }
                    : myTurn
                      ? (p) => {
                          if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
                          // 强制着法以外的点不能下
                          if (forced && !forced.points.some((f) => f.x === p.x && f.y === p.y)) return;
                          // 点一下出圈，再点同一个点落子，点别处圈挪过去；开了「单机落子」点一下直接落子。禁手点总要点两下
                          const same = preview && preview.x === p.x && preview.y === p.y;
                          const forbidden = blackForbidden.some((f) => f.x === p.x && f.y === p.y);
                          if ((same || (oneTap && !forbidden)) && !(request && request.kind !== 'resign')) {
                            send({ t: 'move', x: p.x, y: p.y });
                            setPreview(null);
                          } else setPreview(p);
                        }
                      : undefined
              }
            />
          </div>
          </>
        ) : free ? (
          <div class={`board-wrap${review && free.gameId && !freeAtEnd ? ' sandbox' : endedHere ? ' ended' : ''}`}>
            {review ? (
              <span class="board-state sandbox">{mySeat ? '摆棋 · 不计入对局' : '看棋盘 · 只能看'}</span>
            ) : endedHere && game && where !== 'card' ? (
              <span class={`board-state ${endMood === 'lose' ? 'lost' : game.result?.kind === 'draw' ? 'drawn' : 'ended'}`}>
                已终局 · {endMood === 'win' ? '我方胜' : endMood === 'lose' ? '我方负' : resultText(game, gameTeamName).title}
              </span>
            ) : null}
            {review ? (
              <OpeningBadge label={reviewOpeningLabel} moves={free.moves} rule={freeRule} layout={openingLayout} />
            ) : null}
            <Board
              winLine={endedHere && game ? winLineOf(game) : undefined}
              badMove={endedHere && game?.result?.kind === 'win' && game.result.reason === 'forbidden' ? game.moves[game.moves.length - 1] : undefined}
              stones={free.moves}
              showNumbers={showNumbers || review}
              showCoords={showCoords}
              altFrom={review && free.kept < free.moves.length ? free.kept : undefined}
              marks={review ? freeMarks : undefined}
              onPick={
                review && canFree
                  ? (p) => {
                      if (!freeLive) return;
                      if (free.moves.some((m) => m.x === p.x && m.y === p.y)) return;
                      send({ t: 'free', op: { op: 'play', x: p.x, y: p.y }, rev: free.rev });
                    }
                  : undefined
              }
            />
          </div>
        ) : null}

        {/* 落子提示：叠在棋盘最下面一行坐标上，不挡棋子，也不让棋盘挪动 */}
        {playing && myTurn && preview && !opening ? (
          <span class={`b-hint${previewForbidden ? ' bad' : ''}`} role="status">
            {previewForbidden ? `${toCoord(preview)} 是禁手（${FORBIDDEN_NAMES[previewForbidden.kind]}），再点一次落下即判负` : request && request.kind !== 'resign' ? '等对方回应请求后才能落子' : `再点一次 ${toCoord(preview)} ${duo ? '确定' : '落子'}`}
          </span>
        ) : null}

        {/* 棋盘中间：倒计时、规则卡（左右槽位）、开局前按钮与等待准备提示；支持右滑整体挪动渐隐查看复盘 */}
        {!playing && (where !== 'top' || startLeft !== null) ? (
          <>
            <div
              class={`b-mid${where !== 'top' ? ' swipeable' : ''}${ruleDragX !== null ? ' dragging' : ''}${where === 'under' && ruleDragX === null ? ' swiped-away' : ''}`}
              style={
                ruleDragX !== null
                  ? review
                    ? {
                        transform: `translateX(${Math.max(0, (stageRef.current?.clientWidth ?? 320) * 0.85 + ruleDragX)}px)`,
                        opacity: Math.min(1, Math.max(0, -ruleDragX / ((stageRef.current?.clientWidth ?? 320) * 0.7))),
                      }
                    : {
                        transform: `translateX(${Math.max(0, ruleDragX)}px)`,
                        opacity: Math.max(0, 1 - ruleDragX / ((stageRef.current?.clientWidth ?? 320) * 0.75)),
                      }
                  : undefined
              }
            >
              {startLeft !== null ? (
                <div class="b-count" role="status" aria-live="polite">
                  <b class="num">{startLeft}</b>
                  <span>秒后开局 · 取消准备可打断</span>
                </div>
              ) : null}
              {where !== 'top' ? (
                <>
                  {simple ? null : <SwipeHint />}
                  <div class="rcard-wrap">
                    {simple ? simpleCard : ruleCard}
                    {ruleLeftActions.length ? (
                      <div class="rc-corner rc-corner-l">
                        {ruleLeftActions.map((item, i) => (
                          <RoomActionButton key={`${item.id}${i}`} item={item} slot="ruleLeft" rt={resolveRuntime(item.id)} />
                        ))}
                      </div>
                    ) : null}
                    {ruleRightActions.length ? (
                      <div class="rc-corner rc-corner-r">
                        {ruleRightActions.map((item, i) => (
                          <RoomActionButton key={`${item.id}${i}`} item={item} slot="ruleRight" rt={resolveRuntime(item.id)} />
                        ))}
                      </div>
                    ) : null}
                  </div>
                  {!playing && cyberMode ? (
                    isHost ? (
                      <div class="rc-btns">
                        <button
                          class="rc-btn cyber-exit"
                          type="button"
                          onClick={() => send({ t: 'aiControl', op: 'exitCyber' })}
                        >
                          退出赛博斗蛐蛐
                        </button>
                        <button
                          class="rc-btn cyber-start"
                          type="button"
                          disabled={!isAllBotSeated}
                          onClick={() => send({ t: 'start' })}
                        >
                          开始
                        </button>
                      </div>
                    ) : (
                      <p class="rc-status-note" role="status">赛博斗蛐蛐模式 · 等待房主开始</p>
                    )
                  ) : cardActions.length ? (
                    <div class="rc-btns">
                      {cardActions.map((item, i) => (
                        <RoomActionButton key={`${item.id}${i}`} item={item} slot="card" rt={resolveRuntime(item.id)} />
                      ))}
                    </div>
                  ) : null}
                  {!cyberMode && tip ? <p class="rc-status-note" role="status">{tip}</p> : null}
                </>
              ) : null}
            </div>
            {where === 'under' ? (
              <button type="button" class="b-edge-pull" aria-label="左滑或点击返回规则" onClick={() => setReview(false)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                <span>规<br />则</span>
              </button>
            ) : null}
          </>
        ) : null}

        {/* 棋盘中间最上层：轮到我投票 / 回应悔棋求和 */}
        {iVote && vote ? (
          <div class="b-top">
            <div class="bo-box" role="alertdialog" aria-label="改规则投票">
              <p class="rc-lb">
                <b>{nameOf(vote.by)}</b> 发起，想改为
              </p>
              {ruleTitle(vote.config)}
              <p class="rc-hint">{voteSummary(vote.config)}</p>
              {ruleKv(vote.config, room.config)}
              <p class="rc-hint">{isHost ? '你是房主：同意直接生效，拒绝直接否决' : `${Math.ceil(voteLeft / 1000)} 秒内不表态算拒绝`}</p>
              <div class="rc-btns">
                <button class="rc-btn" onClick={() => send({ t: 'vote', accept: false })}>
                  拒绝
                </button>
                <button class="rc-btn dark" onClick={() => send({ t: 'vote', accept: true })}>
                  同意 <span class="num">{Math.ceil(voteLeft / 1000)}</span>
                </button>
              </div>
            </div>
          </div>
        ) : request && iAnswer && playing ? (
          <div class="b-top">
            <div class="bo-box num" role="alertdialog" aria-label={REQUEST_NAMES[request.kind]}>
              <p class="rc-nm sm">
                {nameOf(request.by)} {request.kind === 'resign' ? '提议认输' : `请求${REQUEST_NAMES[request.kind]}`}
              </p>
              <p class="rc-hint">
                {request.kind === 'undo' ? '同意后撤回双方各最近一手，由原来的人重新下。' : request.kind === 'draw' ? '同意后本局以和棋结束。' : '需要队友全部同意，本局判负。'}
                计时不暂停，{Math.ceil(requestLeft / 1000)} 秒内不回应视为拒绝。
              </p>
              <div class="rc-btns">
                <button class="rc-btn" onClick={() => send({ t: 'answer', accept: false })}>
                  拒绝
                </button>
                <button class="rc-btn dark" onClick={() => send({ t: 'answer', accept: true })}>
                  同意
                </button>
              </div>
            </div>
          </div>
        ) : playing && request && (request.kind !== 'resign' || mySeat?.team === request.team) ? (
          <span class="b-pending num">
            {request.by === me ? '你' : nameOf(request.by)} {request.kind === 'resign' ? '提议认输，等待队友同意' : `请求${REQUEST_NAMES[request.kind]}，等${sideOf(request.team === 0 ? 1 : 0)}回应`} · {Math.ceil(requestLeft / 1000)} 秒
          </span>
        ) : null}
      </div>
      <div class="board-mark">{site.texts.watermark}</div>

      {/* 棋盘下：操作栏、开局操作、强制着法、托管提示、第一次落子提示 */}
      <div class="under-board">
        {playing && game?.config.duo ? <DuoBar game={game} view={duo} need={site.duo.hearts} texts={site.duo.texts} power={site.duo.power} myTeam={mySeat?.team ?? null} picking={unban} onPower={() => (duo?.power === 'fake' ? send({ t: 'duoPower', key: duo.key }) : (setPreview(null), setUnban(!unban)))} /> : null}
        {playing && isAllBotGame ? (
          isHost ? (
            <div class="ai-ctrl-row" role="group" aria-label="赛博斗蛐蛐控制">
              <button
                type="button"
                class="ai-ctrl-btn"
                disabled={!room.aiPaused || !game?.moves.length}
                onClick={() => send({ t: 'aiControl', op: 'back' })}
              >
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M9.5 1.5L2.5 6l7 4.5z" /></svg>
                <span>后退</span>
              </button>
              <button
                type="button"
                class="ai-ctrl-btn primary"
                onClick={() => send({ t: 'aiControl', op: room.aiPaused ? 'resume' : 'pause' })}
              >
                {room.aiPaused ? '继续' : '暂停'}
              </button>
              <button
                type="button"
                class="ai-ctrl-btn danger"
                onClick={() => setConfirmStopAi(true)}
              >
                停止
              </button>
              <button
                type="button"
                class="ai-ctrl-btn"
                disabled={!room.aiPaused || !room.aiCanForward}
                onClick={() => send({ t: 'aiControl', op: 'forward' })}
              >
                <span>前进</span>
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 1.5L9.5 6l-7 4.5z" /></svg>
              </button>
            </div>
          ) : (
            <div class="ai-ctrl-tip">
              {room.aiPaused ? '赛博斗蛐蛐已暂停 · 仅房主可操作' : '赛博斗蛐蛐进行中 · 仅房主可操作'}
            </div>
          )
        ) : !playing && review ? (
          <div class="review-nav-row">
            <button
              type="button"
              class="review-arrow-btn"
              aria-label="后退一手"
              disabled={!mySeat || !free?.moves.length}
              onClick={() => mySeat && free && freeLive && free.moves.length > 0 && send({ t: 'free', op: { op: 'back' }, rev: free.rev })}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <span class="grow" />
            <button
              type="button"
              class="review-arrow-btn"
              aria-label="前进一手"
              disabled={!mySeat || !nextFree}
              onClick={() => mySeat && free && freeLive && nextFree && send({ t: 'free', op: { op: 'play', x: nextFree.x, y: nextFree.y }, rev: free.rev })}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        ) : underActions.length ? (
          <div class="under-actions">
            {underActions.map((item, i) => (
              <RoomActionButton key={`${item.id}${i}`} item={item} slot="under" rt={resolveRuntime(item.id)} />
            ))}
          </div>
        ) : null}
        {playing && forced && !preview ? (
          <div class="small" style={{ color: '#1f7a45', fontWeight: 700 }}>
            {myTurn ? FORCED_TEXT[forced.reason] : `强制着法：${turn!.stone === 'black' ? '黑' : '白'}方${FORCED_TEXT_OTHER[forced.reason]}`}（绿圈是能下的点）
          </div>
        ) : null}
        {null}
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
        {myTurn && tapTip && !duo && !opening && !oneTap ? (
          <div class="tap-tip" role="note">
            点一下出现圆圈，<b>再点同一处</b>才落子；点别处可以换位置。设置里开「单机落子」可以点一下直接下。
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

      {corner ? simpleRow(bottomTeam, true) : null}
      {tip && (where === 'top' || playing) && !simple ? <p class="room-tip small muted">{tip}</p> : null}

      {/* 最新几条消息（系统消息最多一行，最新的在上面）；点开聊天 */}
      <div class="room-feed">
        <button class="feed-lines" onClick={openChat} aria-label={unread ? `聊天，${unread} 条新消息，点开查看` : '打开聊天'}>
          {chatSilenced ? (
            <span class="feed-line sys">对局中棋手不能聊天，结束后可以看到</span>
          ) : latest3.length === 0 ? (
            <span class="feed-line sys">还没有消息，点这里打个招呼</span>
          ) : (
            latest3.map((m) => (
              <span key={m.id} class={`feed-line${m.userId === null ? ' sys' : ''}`}>
                {m.userId === null ? null : <b style={{ color: msgColor(m.userId) }}>{m.userId === me ? `${m.nickname}（我）` : m.nickname}：</b>}
                {m.text}
              </span>
            ))
          )}
        </button>
      </div>
      <div ref={endRef} />


      {/* 观战条：悬浮在底栏上方，点开原地展开成观战席 */}
      {specOpen ? <div class="drawer-catch clear" onClick={() => toggleSpec(false)} /> : null}
      <div class={`spec-float glass${specOpen ? ' open' : ''}${specOpen ? '' : ' s-hide'}`} ref={specRef}>
        {specOpen ? (
          <div class="spec-float-body" role="region" aria-label="观战席">
            <div class="spec-grid">
              {room.spectators.length === 0 ? <span class="small muted">暂时没有观众</span> : null}
              {room.spectators.map((sp) => (
                <button
                  key={sp.userId}
                  class={`spec-card${sp.online ? '' : ' offline'}`}
                  aria-label={`${sp.nickname}${sp.userId === room.hostId ? '，房主' : ''}${sp.online ? '' : '，离线'}`}
                  onClick={() => {
                    toggleSpec(false);
                    openMember(sp);
                  }}
                >
                  <span class="spec-avatar">
                    <AvatarCircle avatar={sp.avatar} name={sp.nickname} size={36} color="#8a7f6c" />
                    {sp.userId === room.hostId ? <span class="spec-tag">主</span> : null}
                  </span>
                  <span class="spec-name">{sp.nickname}</span>
                  {room.muted.includes(sp.userId) || !sp.online ? <span class="spec-state">{!sp.online ? '离线' : '禁言'}</span> : null}
                </button>
              ))}
            </div>
            <span class="tiny muted">点观众可以扔道具、屏蔽{isHost ? '、转让房主、禁言、请出房间' : ''}</span>
          </div>
        ) : null}
        <button data-spec-btn class="watch-pill" onClick={() => toggleSpec(!specOpen)} aria-expanded={specOpen} aria-label={`观战 ${room.spectators.length} 人，点开查看`}>
          {icon(IC.eye)}观战 {room.spectators.length}
          {room.spectators.length ? (
            <span class="watch-avs" aria-hidden="true">
              {room.spectators.slice(0, 5).map((sp) => (
                <AvatarCircle key={sp.userId} avatar={sp.avatar} name={sp.nickname} size={18} color="#8a7f6c" />
              ))}
            </span>
          ) : null}
          {specOpen ? <span class="watch-x" aria-hidden="true">收起</span> : null}
        </button>
      </div>

      <RoomBottomBar
        barRef={barRef}
        simple={simple}
        inGame={playing && !!mySeat}
        items={slots.bar.filter((item) => item.id !== 'gap' && actionAvail(item.id))}
        moreOpen={barPanel === 'more'}
        onMore={(open) => setBarPanel(open ? 'more' : 'none')}
        specOpen={specOpen}
        onSpec={() => (closePanels(), toggleSpec(!specOpen))}
        specCount={room.spectators.length}
        resolveRuntime={resolveRuntime}
        noUndo={!!game?.config.duo}
      />

      {/* 弹幕：不在座位上的人（观众）说的话从右往左飘过 */}
      {danmaku.length ? (
        <div class="danmaku-layer" aria-hidden="true" style={guideOn ? { zIndex: 210 } : undefined}>
          {danmaku.map((m) => (
            <span key={m.id} class="danmaku" style={{ top: `${(m.id % 3) * 32}px` }}>
              <b>{m.userId === me ? `${m.nickname}（我）` : m.nickname}</b>：{m.text}
            </span>
          ))}
        </div>
      ) : null}

      <Presence show={historyOpen}>{() => (simple ? <SimpleHistory roomId={roomId} gameId={historyGame} onClose={() => setHistoryOpen(false)} /> : <HistoryDialog roomId={roomId} gameId={historyGame} alive onClose={() => setHistoryOpen(false)} />)}</Presence>
      {historyOpen ? null : <NicknameGate inRoom={roomId} onNamed={askPick} />}
      {picking ? <PickMode onDone={donePick} /> : null}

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
              messages={visibleChat}
              mode={chatMode}
              role={chatRole}
              playing={playing}
              me={me}
              muted={room.muted.includes(me)}
              members={[...new Set([...room.seats.flat(), ...room.spectators].flatMap((p) => (p && !('bot' in p && p.bot) && p.userId !== me ? [p.nickname] : [])))]}
              myName={getNickname()}
              silenced={playing && chatRole !== 'spectator' && !!room.config.silencePlayers}
              gameId={playing ? game?.id ?? null : null}
              onSend={(channel, text) => send({ t: 'chat', channel, text })}
              onEmote={emotesOn ? (kind) => {
                send({ t: 'emote', kind });
                // 发完关掉聊天，好看到自己的头像变脸
                setChatOpen(false);
              } : undefined}
            />
          </div>
        </div>
      )}</Presence>

      {guideOn ? <Guide name="room" steps={guideSteps} chapters={['分享', '座位', '规则', '复盘', '聊天']} finishLabel="开始下棋" onClose={() => (setGuideOn(false), setSheet('none'))} /> : null}

      {duoGuide && shownConfig.duo ? <DuoCoach mode={shownConfig.duo} rule={duoBan} power={site.duo.power} need={site.duo.hearts} onClose={() => (markGuideSeen(`ban-${shownConfig.duo}`), setDuoGuide(false))} /> : null}

      <Presence show={!!(sheet === 'settings')}>{() =>
        simple ? (
          <SimpleRulesSheet
            config={room.config}
            host={isHost}
            hostTeam={room.seats[1].some((st) => st?.userId === room.hostId) ? 1 : 0}
            onClose={() => setSheet('none')}
            onSave={(patch) => send(isHost ? { t: 'config', patch } : { t: 'propose', patch })}
          />
        ) : (
          <SettingsSheet
            config={room.config}
            host={isHost}
            onClose={() => setSheet('none')}
            onSave={(patch) => send(isHost ? { t: 'config', patch } : { t: 'propose', patch })}
          />
        )
      }</Presence>

      {/* 房主改房间名 */}
      <Presence show={sheet === 'rename' && isHost}>{() => (
        <div class="overlay" onClick={() => setSheet('none')}>
          <form
            class="dialog"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="改房间名"
            onSubmit={(e) => {
              e.preventDefault();
              send({ t: 'config', patch: { name: renameText.trim() } });
              setSheet('none');
            }}
          >
            <span class="bold" style={{ fontSize: '18px' }}>改房间名</span>
            <input class="input" maxLength={ROOM_NAME_MAX} placeholder={`最多 ${ROOM_NAME_MAX} 字，空着就叫「${hostName}的房间」`} value={renameText} onInput={(e) => setRenameText((e.currentTarget as HTMLInputElement).value)} />
            <div class="row">
              <button type="button" class="btn grow" onClick={() => setSheet('none')}>
                取消
              </button>
              <button type="submit" class="btn btn-primary grow">
                保存
              </button>
            </div>
          </form>
        </div>
      )}</Presence>

      <Presence show={!!(sheet === 'invite')}>{() => (
        <InviteDialog roomId={room.id} config={room.config} onClose={() => setSheet('none')} />
      )}</Presence>

      {/* 队伍框右上角 AI：队长管本队，房主两队都能管。在按钮下面弹出难度菜单，加在第一个空位上；移除点头像上的 × */}
      <Presence show={sheet === 'addBot' && canManage(botTeam)}>{() => {
        const row = room.seats[botTeam];
        const empty = botSeat !== null && !row[botSeat] ? botSeat : row.findIndex((x) => !x);
        const willBeAllBotsFull = !room.config.duo && empty >= 0 && ([0, 1] as const).every((t) =>
          room.seats[t].every((s, idx) => (t === botTeam && idx === empty) || (!!s && s.bot !== undefined)),
        );
        // 在点的「AI」按钮下面弹出难度菜单，点一下就加；删机器人用头像上的 ×
        return (
          <div class="overlay pop-catch" onClick={() => setSheet('none')}>
            <div class="pop" style={popStyle(botAnchor)} onClick={(e) => e.stopPropagation()} role="menu" aria-label={`${teamName(botTeam)}加机器人`}>
              <span class="pop-title">{room.config.duo ? '机器人难度' : empty >= 0 ? `加机器人到 ${empty + 1} 号位` : `${teamName(botTeam)}坐满了`}</span>
              {empty >= 0 || room.config.duo ? (
                BOT_LEVELS.filter((lv) => site.bots.levels.includes(lv) && botLevelsForRule(room.config.rule).includes(lv)).map((lv) => (
                  <button
                    key={lv}
                    class="pop-item"
                    role="menuitem"
                    onClick={() => {
                      setSheet('none');
                      if (willBeAllBotsFull && !room.cyberMode) setPendingCyberBot({ team: botTeam, seat: empty, level: lv });
                      else (track('add_bot'), send({ t: 'addBot', team: botTeam, seat: Math.max(0, empty), level: lv }));
                    }}
                  >
                    AI · {BOT_LEVEL_NAMES[lv]}
                  </button>
                ))
              ) : (
                <span class="pop-note">点机器人头像上的 × 可以移除</span>
              )}
            </div>
          </div>
        );
      }}</Presence>

      {pendingCyberBot ? (
        <div class="cyber-backdrop" onClick={() => setPendingCyberBot(null)}>
          <div class="cyber-dialog" role="alertdialog" aria-modal="true" aria-labelledby="cyber-title" onClick={(e) => e.stopPropagation()}>
            <span class="cyber-badge">AI vs AI</span>
            <h3 id="cyber-title" class="cyber-title">开启赛博斗蛐蛐？</h3>
            <p class="cyber-sub">两边已全部是电脑，开局后可随时暂停、前进/后退摆棋或停止本局</p>
            <div class="cyber-actions">
              <button type="button" class="cyber-btn-no" onClick={() => setPendingCyberBot(null)}>
                算了
              </button>
              <button
                type="button"
                class="cyber-btn-go"
                onClick={() => {
                  track('add_bot');
                  send({ t: 'addBot', team: pendingCyberBot.team, seat: pendingCyberBot.seat, level: pendingCyberBot.level });
                  send({ t: 'aiControl', op: 'enterCyber' });
                  setPendingCyberBot(null);
                }}
              >
                斗！
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmStopAi ? (
        <div class="cyber-backdrop" onClick={() => setConfirmStopAi(false)}>
          <div class="cyber-dialog" role="alertdialog" aria-modal="true" aria-labelledby="cyber-stop-title" onClick={(e) => e.stopPropagation()}>
            <h3 id="cyber-stop-title" class="cyber-title">确定结束对局吗？</h3>
            <p class="cyber-sub">结束后将保留机器人座位，可随时重新点「开始」</p>
            <div class="cyber-actions">
              <button type="button" class="cyber-btn-no" onClick={() => setConfirmStopAi(false)}>
                继续看
              </button>
              <button
                type="button"
                class="cyber-btn-go"
                onClick={() => {
                  send({ t: 'aiControl', op: 'stop' });
                  setConfirmStopAi(false);
                }}
              >
                结束对局
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <Presence show={!!(sheet === 'member' && memberTarget)}>{() => memberTarget && (
        <div class="overlay pop-catch" onClick={() => setSheet('none')}>
          <div class="pop" style={popStyle(memberAnchor)} onClick={(e) => e.stopPropagation()} role="menu" aria-label={memberTarget.nickname}>
            <span class="pop-title">{memberTarget.nickname}</span>
            {targetSeat?.bot ? null : <PlayerRecord id={memberTarget.userId} cfg={site.match.rating} />}
            {memberTarget.userId !== me && propsOn ? (
              <>
                <button class={`pop-item${propsOpen ? ' on' : ''}`} aria-expanded={propsOpen} onClick={() => setPropsOpen(!propsOpen)}>
                  <span>扔道具</span>
                  <span class="pop-peek" aria-hidden="true">{propsOpen ? '▴' : '🌹🥚🐧'}</span>
                </button>
                <div class={`pop-fold${propsOpen ? ' open' : ''}`}>
                  <div class="pop-fold-inner">
                    <div class="prop-grid" role="group" aria-label={`扔给 ${memberTarget.nickname}`}>
                      {propPicks(PROP_KINDS).map((p) => (
                        <button
                          key={p.k}
                          class="prop-pick"
                          tabIndex={propsOpen ? 0 : -1}
                          aria-label={p.name}
                          onClick={() => {
                            unlockPropSound();
                            send({ t: 'prop', to: memberTarget.userId, kind: p.k as PropKind });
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
            {memberTarget.userId !== me && !targetSeat?.bot ? (
              <button class="pop-item" onClick={() => (toggleBlock({ userId: memberTarget.userId, nickname: memberTarget.nickname }), setSheet('none'))}>
                {blockedIds.has(memberTarget.userId) ? '取消屏蔽' : '屏蔽 TA'}
              </button>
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
                  leaveRoom();
                }}
              >
                离开
              </button>
            </div>
          </div>
        </div>
      )}</Presence>

      <Presence show={exitAsk}>{() => (
        <div class="overlay" onClick={() => setExitAsk(false)}>
          <div class="dialog" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-label="退出房间">
            <span class="bold" style={{ fontSize: '18px' }}>退出房间？</span>
            <span class="small muted">{soloInGame ? '正在对局，退出就算认输，本局判负。' : '正在对局，退出后由机器人替你下完这一局。'}</span>
            <div class="row">
              <button class="btn grow" onClick={() => setExitAsk(false)}>
                接着下
              </button>
              <button
                class="btn btn-primary grow"
                onClick={() => {
                  setExitAsk(false);
                  if (soloInGame) (track('resign'), send({ t: 'resign' }));
                  leaveRoom();
                }}
              >
                {soloInGame ? '认输退出' : '退出'}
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
              {resignMates > 0 ? `需要在线的 ${resignMates} 位队友都同意，` : ''}认输后本局结束，我方判负。
            </span>
            <div class="row">
              <button class="btn grow" onClick={() => setSheet('none')}>
                再想想
              </button>
              <button
                class="btn btn-primary grow"
                onClick={() => {
                  track('resign');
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

      <Presence show={!!(resultFor && !fxFor && game?.id === resultFor && game.result)}>{() => {
        if (!game?.result) return null;
        const r = game.result;
        const at = new Date(game.startedAt);
        const player = (id: string) => {
          const st = allSeats.find((x) => x?.userId === id);
          const bot = botLevelOf(id) !== null;
          return { name: bot ? (game.nicknames[id] ?? st?.nickname ?? '机器人').replace(/^机器人[·・]?/, '') : nameOf(id), avatar: st?.avatar ?? room.spectators.find((m) => m.userId === id)?.avatar, bot, me: id === me };
        };
        return (
          <GameEnd
            game={game}
            roomId={roomId}
            teams={[game.roster[0].map(player), game.roster[1].map(player)]}
            title={r.kind === 'win' ? `${game.colors[r.winner] === 'black' ? '黑方' : '白方'}胜` : '和棋'}
            info={`${ruleName(game.config)} · ${resultText(game).sub} · ${at.getMonth() + 1}月${at.getDate()}日 ${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`}
            winLine={winLineOf(game)}
            onAgain={
              mySeat
                ? () => {
                    if (!myReady) send({ t: 'ready', ready: true });
                    setResultFor(null);
                  }
                : undefined
            }
            onMatch={mySeat && room.match?.stage === 'over' ? () => leaveRoom(AGAIN_URL) : undefined}
            extra={game.duo ? <DuoResult game={game} nameOf={nameOf} /> : room.match?.changes?.[me] ? <RankChange {...room.match.changes[me]} /> : undefined}
            onReview={simple ? undefined : () => (setResultFor(null), openHistory(game.id))}
            onClose={() => {
              // 关掉就是留在座位上、不准备
              if (mySeat && myReady) send({ t: 'ready', ready: false });
              setResultFor(null);
            }}
            flash={flash}
          />
        );
      }}</Presence>

      <MatchCover room={room} me={me} skew={skew.current} onLeave={() => leaveRoom()} onAgain={() => leaveRoom(AGAIN_URL)} />

      {toast ? <div class="toast">{toast}</div> : null}
    </div>
  );
}

/** 改规则：房主保存直接生效（人数也能改）；其他人提交后座位上的人投票（人数锁着）。规则分两级（分类 + 规则），时间一行三个下拉框 */
function SettingsSheet({ config, host, onClose, onSave }: { config: GameConfig; host: boolean; onClose: () => void; onSave: (p: ConfigPatch) => void }) {
  const site = useSite();
  const o = site.options;
  const [c, setC] = useState<GameConfig>(structuredClone(config));
  const set = (patch: Partial<GameConfig>) => setC({ ...c, ...patch });
  const setClock = (patch: Partial<GameConfig['clock']>) => setC({ ...c, clock: { ...c.clock, ...patch } });
  const [adv, setAdv] = useState(false);
  const cur = (r: { key: string; rule: string; opening: string; duo?: DuoMode }) => (c.duo ? r.duo === c.duo : !r.duo && r.rule === c.rule && r.opening === c.opening);
  /** 双人成棋：房主能换进换出；别人只能改时间 */
  const duoModes = host ? [...new Set([...(config.duo ? [config.duo] : []), ...site.duo.modes])] : config.duo ? [config.duo] : [];
  // 开不了局的（平衡开局库没有、没标边角点）先不列；当前就是它时照常显示
  const rules = [...duoRules({ modes: duoModes, texts: site.duo.texts }), ...(host || !config.duo ? site.rules.filter((r) => r.enabled && (cur(r) || ruleReady(site, r))) : [])];
  const choice = rules.find(cur);
  const desc = choice?.desc ?? ruleChoiceOf(c).desc;
  const pickRule = (r: SiteRule) => {
    const duo = r.duo;
    // 普通玩法和双人成棋互换时，时间换成那边的默认值
    const d = duo ? site.duo : site.defaults;
    const clock = !duo === !c.duo ? c.clock : { gameSeconds: d.minutes * 60, moveSeconds: d.moveSeconds, incrementSeconds: duo ? 0 : site.defaults.incrementSeconds };
    set({ duo, clock, rule: r.rule, opening: r.opening, ...(c.duo && !duo ? { teamSizes: site.defaults.teamSizes, undoLimit: site.defaults.undoLimit, silencePlayers: false } : {}) });
  };
  const withCur = (list: number[], v: number) => (list.includes(v) ? list : [...list, v].sort((a, b) => a - b));
  const minutes = Math.round(c.clock.gameSeconds / 60);
  const max = Math.min(MAX_TEAM_SIZE, o.maxTeamSize);
  /** 先手队执黑 */
  const blackTeam = c.firstTeam;
  return (
    <div class="overlay" onClick={onClose}>
      <div class="dialog create-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={host ? '改规则' : '想换规则'}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>
            {host ? '改规则' : '想换规则'}
          </span>
          <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={onClose}>
            取消
          </button>
        </div>
        <span class="tiny muted">{host ? '你是房主，保存后立即生效，所有人重新准备。' : '提交后座位上的人投票，有人反对就不改；通过后所有人重新准备。'}</span>
        <RulePicker site={site} rules={rules} value={choice?.key ?? ''} picks={c.picks} onPick={pickRule} onPicks={(p) => set({ picks: p })} />
        <div class="cs-row">
          <span class="cs-label">人数</span>
          {c.duo ? (
            <span class="bold">{c.duo === 'stir' ? '2人 vs 2人' : '2人 vs 机器人'}</span>
          ) : host ? (
            ([blackTeam, blackTeam === 0 ? 1 : 0] as TeamId[]).map((t, k) => (
              <Fragment key={t}>
                {k === 1 ? <span class="muted cs-vs">vs</span> : null}
                <span class="cs-side">{k === 0 ? '黑方' : '白方'}</span>
                <Pick
                  label={k === 0 ? '黑方人数' : '白方人数'}
                  value={c.teamSizes[t]}
                  options={Array.from({ length: max }, (_, i) => [i + 1, `${i + 1}人`] as [number, string])}
                  onChange={(n) => set({ teamSizes: t === 0 ? [n, c.teamSizes[1]] : [c.teamSizes[0], n] })}
                  wide
                />
              </Fragment>
            ))
          ) : (
            <span class="bold">{versusLabel(c)}<span class="tiny muted"> · 只有房主能改</span></span>
          )}
        </div>
        <div class="cs-row">
          <span class="cs-label">时间</span>
          <span class="cs-sub">局时</span>
          <Pick label="每方局时" value={minutes} options={withCur(o.minutes, minutes).map((m) => [m, `${m}分`])} onChange={(m) => setClock({ gameSeconds: m * 60 })} wide />
          <span class="cs-sub">步时</span>
          <Pick label="步时" value={c.clock.moveSeconds} options={withCur(c.duo ? o.moveSeconds.filter(Boolean) : o.moveSeconds, c.clock.moveSeconds).map((v) => [v, stepLabel(v)])} onChange={(v) => setClock({ moveSeconds: v })} wide />
          {c.duo ? null : <><span class="cs-sub">加时</span>
          <Pick label="每步加时" value={c.clock.incrementSeconds} options={withCur(o.incrementSeconds, c.clock.incrementSeconds).map((v) => [v, v === 0 ? '不加' : shortDuration(v)])} onChange={(v) => setClock({ incrementSeconds: v })} wide /></>}
        </div>
        <span class="small muted cs-desc">{desc}</span>
        {/* 高级设置：默认收起，只有房主能改；搅局没有可改的 */}
        {host && !c.duo ? (
          <button class="cs-adv" aria-expanded={adv} onClick={() => setAdv(!adv)}>
            高级设置 <span aria-hidden="true">{adv ? '⌄' : '›'}</span>
          </button>
        ) : null}
        {host && !c.duo && adv ? (
          <div class="cs-row">
            <span class="cs-label">悔棋次数</span>
            <Pick label="悔棋次数" value={c.undoLimit} options={withCur(Array.from({ length: o.maxUndo + 1 }, (_, n) => n), c.undoLimit).map((n) => [n, n ? `每局每队 ${n} 次` : '不能悔棋'])} onChange={(n) => set({ undoLimit: n })} wide />
          </div>
        ) : null}
        {host && !c.duo && adv ? (
          <label class="adv-row">
            <span class="grow stack" style={{ gap: '2px' }}>
              <span class="bold" style={{ fontSize: '14px' }}>对局中棋手禁言</span>
              <span class="tiny muted" style={{ lineHeight: 1.5 }}>开了以后，对局中下棋的人不能发言，也看不到任何聊天，只看系统提示；观众照常聊。防止场外指导。</span>
            </span>
            <input type="checkbox" class="switch" checked={!!c.silencePlayers} onChange={(e) => set({ silencePlayers: (e.currentTarget as HTMLInputElement).checked })} />
          </label>
        ) : null}
        <button
          class="btn btn-accent"
          style={{ minHeight: '50px' }}
          disabled={!host && JSON.stringify([c.rule, c.opening, c.clock]) === JSON.stringify([config.rule, config.opening, config.clock])}
          onClick={() => {
            // 棋手禁言单独发：不用大家重新准备，房间里会有一条系统提示
            if (host && !c.duo && !config.duo && !!c.silencePlayers !== !!config.silencePlayers) onSave({ silencePlayers: !!c.silencePlayers });
            track('rule_change');
            if (c.duo) onSave(host ? { duo: c.duo, clock: c.clock } : { clock: c.clock });
            else onSave(host ? { ...(config.duo ? { duo: null } : {}), teamSizes: c.teamSizes, rule: c.rule, opening: c.opening, picks: c.picks, clock: c.clock, undoLimit: c.undoLimit } : { rule: c.rule, opening: c.opening, picks: c.picks, clock: c.clock });
            onClose();
          }}
        >
          {host ? '确定' : '发起更改'}
        </button>
        {!host ? <span class="tiny muted" style={{ textAlign: 'center', marginTop: '-6px' }}>都同意后更改成功</span> : null}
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

