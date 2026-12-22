import { useEffect, useMemo, useRef, useLayoutEffect } from 'preact/hooks';
import { type GameConfig, type TeamId, type VoteView } from '@renju/core';
import { flipFrom, popIn } from '../../flip.ts';
import type { RoomClient } from '../../net.ts';
import { getUserId, rememberRoom, setBlocked, type BlockedUser } from '../../identity.ts';
import { useOpeningInput } from '../../components/Opening.tsx';
import { OPEN_GAME_EVENT } from '../../components/AnalysisBadge.tsx';
import { playMoveFx } from '../../props/move.ts';
import { useSite } from '../../site.ts';
import { playStone, playTurn, unlockAudio } from '../../sound.ts';
import { usePrefs } from '../../prefs.ts';
import { inviteTitle } from '../../components/Invite.tsx';
import { guideSeen } from '../../components/Guide.tsx';
import { getEffectiveOpeningLayout } from '../../components/room/roomLayout.ts';
import { useMode } from '../../mode.ts';
import { preloadWhenIdle } from '../../engine/files.ts';
import { connectRoom, createRoomStore, flashIn, openChatIn } from './store.ts';
import { setterOf } from '../../signals.ts';
import { useTicker } from './helpers.tsx';

/** 房间页的前半段：连房间、读设置、收状态，和不依赖房间已到的那些计算与副作用 */
export function useRoomBase(roomId: string) {
  const site = useSite();
  /** 简易模式：这台设备的显示方式，房间本身不分 */
  const simple = useMode(site) === 'simple';
  const simpleCfg = site.simple;
  const siteRef = useRef(site);
  siteRef.current = site;
  const me = getUserId();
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
  // 这个房间页的全部状态
  const s = useMemo(() => createRoomStore(entry.game), []);
  const room = s.room.value;
  const conn = s.conn.value;
  const fatal = s.fatal.value;
  const showHistory = s.showHistory.value;
  // 没起过名字：先进房间看到页面，再在上面弹起名框；起好名字才自动入座
  const named = s.named.value;
  const setNamed = setterOf(s.named);
  const toast = s.toast.value;
  const preview = s.preview.value;
  const setPreview = setterOf(s.preview);
  // 个人设置（手数、坐标、特效…）：本机记住；没改过的、简易模式没显示的用后台默认（prefs.ts）
  const prefs = usePrefs(site);
  const showNumbers = prefs.get('numbers');
  const showCoords = prefs.get('coords');
  const hintsOn = prefs.get('hints');
  const oneTap = prefs.get('oneTap');
  const fx = { fxMove: prefs.get('fxMove'), fxEmote: prefs.get('fxEmote'), fxProp: prefs.get('fxProp'), voice: prefs.get('voice'), danmaku: prefs.get('danmaku'), result: prefs.get('result'), bubble: prefs.get('bubble'), hideSpecChat: prefs.get('hideSpecChat') };
  // 屏蔽的人（本机）：看不到他说的话、表情、道具，也听不到他的语音
  const blocked = s.blocked.value;
  const setBlockedS = setterOf(s.blocked);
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
  const sheet = s.sheet.value;
  const setSheet = setterOf(s.sheet);
  const botTeam = s.botTeam.value;
  const setBotTeam = setterOf(s.botTeam);
  /** 简易模式点空位旁的「加机器人」：加在这个座位上（null 就是本队第一个空位） */
  const botSeat = s.botSeat.value;
  const setBotSeat = setterOf(s.botSeat);
  /** 加 AI 菜单在点的「AI」按钮下面弹出 */
  const botAnchor = s.botAnchor.value;
  const setBotAnchor = setterOf(s.botAnchor);
  const pendingCyberBot = s.pendingCyberBot.value;
  const setPendingCyberBot = setterOf(s.pendingCyberBot);
  const confirmStopAi = s.confirmStopAi.value;
  const setConfirmStopAi = setterOf(s.confirmStopAi);
  const historyOpen = s.historyOpen.value;
  const setHistoryOpen = setterOf(s.historyOpen);
  /** 历史对局弹层打开时直接看哪一局（点分享链接进来、房间解散后点列表） */
  const historyGame = s.historyGame.value;
  const setHistoryGame = setterOf(s.historyGame);
  const openHistory = (gameId: string | null = null) => (setHistoryGame(gameId), setHistoryOpen(true));
  // 右上角“第 X 局分析好了”点进来：直接打开那盘
  useEffect(() => {
    const on = (e: Event) => openHistory((e as CustomEvent<string>).detail);
    window.addEventListener(OPEN_GAME_EVENT, on);
    return () => window.removeEventListener(OPEN_GAME_EVENT, on);
  }, []);
  const memberTarget = s.memberTarget.value;
  const setMemberTarget = setterOf(s.memberTarget);
  /** 点开成员菜单时那个头像（或名字）的位置：弹框贴着它显示 */
  const memberAnchor = s.memberAnchor.value;
  const setMemberAnchor = setterOf(s.memberAnchor);
  const propsOpen = s.propsOpen.value;
  const setPropsOpen = setterOf(s.propsOpen);
  const chat = s.chat.value;
  const setChat = setterOf(s.chat);
  // 聊天收成顶栏图标：关着的时候数未读，新消息在说话人头上冒气泡，不在座位上的人发的就飘弹幕
  const chatOpen = s.chatOpen.value;
  const setChatOpen = setterOf(s.chatOpen);
  const unread = s.unread.value;
  const recent = s.recent.value;
  const setRecent = setterOf(s.recent);
  // 新手引导：第一次进房间（准备阶段）自动出现一次；右下角 ? 可以重看
  const guideOn = s.guideOn.value;
  const setGuideOn = setterOf(s.guideOn);
  const guideAuto = useRef(false);
  // 第一次轮到自己下时的落子提示
  const tapTip = s.tapTip.value;
  const setTapTip = setterOf(s.tapTip);
  const leaveAsk = s.leaveAsk.value;
  const setLeaveAsk = setterOf(s.leaveAsk);
  /** 简易模式对局中点返回：先确认退出会判负 */
  const exitAsk = s.exitAsk.value;
  const setExitAsk = setterOf(s.exitAsk);
  /** 顶栏齿轮：打开的设置弹框贴着齿轮显示 */
  const prefsAnchor = s.prefsAnchor.value;
  const setPrefsAnchor = setterOf(s.prefsAnchor);
  const lastMoves = useRef<{ game: string; n: number } | null>(null);
  const wasMyTurn = useRef(false);
  const resultFor = s.resultFor.value;
  const setResultFor = setterOf(s.resultFor);
  /** 结算动画正在播的那局；播完才弹结果框 */
  const fxFor = s.fxFor.value;
  const setFxFor = setterOf(s.fxFor);

  const flash = (text: string) => flashIn(s, text);

  useEffect(() => connectRoom(s, roomId, { me, byId, fx: () => fxRef.current, site: () => siteRef.current, hide: (id) => hideRef.current(id) }), [roomId]);

  const send = (msg: Parameters<RoomClient['send']>[0]) => s.client?.send(msg);
  // 最近进过的房间记下房间名（首页「最近进过」里显示）；没起名字的记「某某的房间」
  const hostNick = room ? [...room.seats.flat(), ...room.spectators].find((p) => p?.userId === room.hostId)?.nickname : undefined;
  const roomName = room?.config.name || (hostNick ? `${hostNick}的房间` : '');
  useEffect(() => {
    if (room) rememberRoom(roomId, roomName || undefined);
  }, [roomName, !!room]);

  useEffect(() => {
    if (guideAuto.current || room?.status !== 'waiting' || guideSeen('room') || (simple && !simpleCfg.guide)) return;
    guideAuto.current = true;
    setGuideOn(true);
  }, [room?.status]);
  const openChat = () => openChatIn(s);
  const closeChat = () => setChatOpen(false);

  const game = room?.game ?? null;
  const playing = room?.status === 'playing';
  const turn = playing ? game?.turn ?? null : null;
  const myTurn = !!turn && turn.userId === me;
  const isHost = room?.hostId === me;
  const request = room?.request ?? null;
  const hasOfflineSeat = !!room?.seats.some((team) => team.some((s) => s && !s.bot && !s.online && !!s.offlineSince && !s.auto));
  const clientNow = useTicker(playing || !!request || !!room?.startAt || !!room?.vote || hasOfflineSeat);
  // 开局阶段的输入（摆子、选颜色、打点、选点）
  const opening = useOpeningInput(game, turn, myTurn, send, (id) => game?.nicknames[id] ?? '?', getEffectiveOpeningLayout(site), oneTap);
  const serverNow = clientNow - s.skew;

  const mySeat = useMemo(() => {
    if (!room) return null;
    for (const t of [0, 1] as const) {
      const i = room.seats[t].findIndex((s) => s?.userId === me);
      if (i >= 0) return { team: t, seat: i };
    }
    return null;
  }, [room, me]);

  useEffect(() => unlockAudio(), []);

  // 进房先坐空位，坐满了才留在观战席；起好名字才坐。点分享的某一局进来、从复盘推演返回的不自动坐
  const autoSat = useRef(false);
  const seatFly = useRef(false);
  useEffect(() => {
    if (!room || !named || autoSat.current) return;
    autoSat.current = true;
    if (entry.game || room.status !== 'waiting' || mySeat) return;
    // 房主先坐 0 队（建房时按房主执色定了 0 队先手还是后手），其他人先坐黑方（先手）
    const first = room.hostId === me ? 0 : room.config.firstTeam;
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
  const freeLock = s.freeLock.value;
  const setFreeLock = setterOf(s.freeLock);
  useEffect(() => {
    if (!freeKey || !freeBy || freeBy === me) return;
    setFreeLock(true);
    const t = window.setTimeout(() => setFreeLock(false), 500);
    return () => window.clearTimeout(t);
  }, [freeKey]);

  // 轮到我时提示音；多人队伍里状态条一直脉动，点棋盘（或状态条）后停
  const turnAck = s.turnAck.value;
  const setTurnAck = setterOf(s.turnAck);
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

  // 复盘（局后摆棋）：本机切换，座位上的人进复盘自动取消准备；开局时自动退出
  const review = s.review.value;
  const setReview = setterOf(s.review);
  const ruleDragX = s.ruleDragX.value;
  const setRuleDragX = setterOf(s.ruleDragX);
  const ruleSwipe = useRef<{ x: number; y: number; active: boolean; fromReview: boolean; id: number } | null>(null);
  useEffect(() => {
    if (playing) {
      setReview(false);
      setRuleDragX(null);
      ruleSwipe.current = null;
    }
  }, [playing]);
  /** 顶栏规则胶囊点开的详情 */
  const ruleTip = s.ruleTip.value;
  const setRuleTip = setterOf(s.ruleTip);
  /** 简易模式底栏「⋯」的菜单 */
  const barPanel = s.barPanel.value;
  const setBarPanel = setterOf(s.barPanel);
  /** 复盘“前进”用：退回去的那几手 */
  const trail = useRef<{ x: number; y: number }[]>([]);
  /** 房主不在座时的投票横幅：点过 × 的那次投票不再显示 */
  const bannerOff = s.bannerOff.value;
  const setBannerOff = setterOf(s.bannerOff);

  // 后台预下载 AI 权重时，先下这个房间规则要用的（机器人和复盘分析在这台设备上算）
  const roomRule = room?.config.rule;
  useEffect(() => {
    if (roomRule) preloadWhenIdle(roomRule);
  }, [roomRule]);

  // 规则变了（房主改了，或投票通过）：新规则在棋盘中间亮一下，再回到该在的位置
  const ruleKey = room ? JSON.stringify([room.config.teamSizes, room.config.rule, room.config.opening, room.config.clock, room.config.undoLimit]) : '';
  const prevRuleKey = useRef('');
  const prevConfig = useRef<GameConfig | null>(null);
  /** 最近一次投票（通过后要标出谁同意了）：投票结束后 2 秒内还算数 */
  const lastVote = useRef<{ vote: VoteView; at: number } | null>(null);
  if (room?.vote) lastVote.current = { vote: room.vote, at: Date.now() };
  const ruleFlash = s.ruleFlash.value;
  const setRuleFlash = setterOf(s.ruleFlash);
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
  const pageW = s.pageW.value;
  const setPageW = setterOf(s.pageW);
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
  const specOpen = s.specOpen.value;
  const setSpecOpen = setterOf(s.specOpen);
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
  const renameText = s.renameText.value;
  const setRenameText = setterOf(s.renameText);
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

  return { roomId, site, simple, simpleCfg, siteRef, me, byId, entry, s, room, conn, fatal, showHistory, named, setNamed, toast, preview, setPreview, prefs, showNumbers, showCoords, hintsOn, oneTap, fx, blocked, setBlockedS, blockedIds, toggleBlock, hideRef, fxRef, sheet, setSheet, botTeam, setBotTeam, botSeat, setBotSeat, botAnchor, setBotAnchor, pendingCyberBot, setPendingCyberBot, confirmStopAi, setConfirmStopAi, historyOpen, setHistoryOpen, historyGame, setHistoryGame, openHistory, memberTarget, setMemberTarget, memberAnchor, setMemberAnchor, propsOpen, setPropsOpen, chat, setChat, chatOpen, setChatOpen, unread, recent, setRecent, guideOn, setGuideOn, guideAuto, tapTip, setTapTip, leaveAsk, setLeaveAsk, exitAsk, setExitAsk, prefsAnchor, setPrefsAnchor, lastMoves, wasMyTurn, resultFor, setResultFor, fxFor, setFxFor, flash, send, hostNick, roomName, openChat, closeChat, game, playing, turn, myTurn, isHost, request, hasOfflineSeat, clientNow, opening, serverNow, mySeat, autoSat, seatFly, moveCount, freeKey, freeBy, freeLock, setFreeLock, turnAck, setTurnAck, titleBase, review, setReview, ruleDragX, setRuleDragX, ruleSwipe, ruleTip, setRuleTip, barPanel, setBarPanel, trail, bannerOff, setBannerOff, roomRule, ruleKey, prevRuleKey, prevConfig, lastVote, ruleFlash, setRuleFlash, ruleEl, ruleWhere, ruleWhereNow, ruleRect, barRef, barRects, pageRef, stageRef, endRef, fitKey, fitDone, fitBoard, pageW, setPageW, specOpen, setSpecOpen, specRef, specRect, toggleSpec, renameText, setRenameText, voteBoxKey, reqBoxKey };
}

export type RoomBase = ReturnType<typeof useRoomBase>;
