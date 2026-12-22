import { track } from '../../track.ts';
import { useEffect, useMemo, useRef } from 'preact/hooks';
import { ruleChoiceOf, configSummary, versusLabel, shortDuration, stepLabel, teamLabel, type GameConfig, type SeatView, type TeamId, type VoteView, type BarState } from '@renju/core';
import { getNickname } from '../../identity.ts';
import { matchOpeningLabel } from '@renju/core';
import { lastTapRect } from '../../components/Presence.tsx';
import { playCountdownTick } from '../../sound.ts';
import { inWeChat } from '../../components/Invite.tsx';
import { HostNote, markGuideSeen, WeChatMenuArt, type GuideStep } from '../../components/Guide.tsx';
import { type ChatMessage } from '@renju/core';
import { RuleHelpButton } from '../../components/RuleHelp.tsx';
import { getEffectiveOpeningLayout, getEffectiveRoomLayout, simpleRoomLayout, type RoomActionId } from '../../components/room/roomLayout.ts';
import { SimpleSeatRow, type CornerSeat } from '../../components/room/SimpleSeats.tsx';
import { type ActionRuntime } from '../../components/room/RoomChrome.tsx';
import { SAY_MS } from './store.ts';
import { TEAM_COLOR, fmt, forbiddenPoints, freeForbidden, forcedFor, resultText } from './helpers.tsx';
import type { RoomBase } from './useRoomBase.tsx';

/** 房间页的后半段（房间已经到了）：座位、计时、聊天、规则卡、底栏这些由房间算出来的东西 */
export function useRoomView(b: RoomBase) {
  const { site, simple, simpleCfg, me, s, preview, hintsOn, fx, blockedIds, hideRef, setSheet, setBotTeam, setBotSeat, setBotAnchor, openHistory, memberTarget, setMemberTarget, setMemberAnchor, setPropsOpen, chat, unread, recent, setRecent, setGuideOn, tapTip, setTapTip, prefsAnchor, setPrefsAnchor, resultFor, fxFor, flash, send, openChat, game, playing, turn, myTurn, isHost, request, opening, serverNow, mySeat, freeLock, review, setReview, setRuleTip, setBarPanel, trail, bannerOff, ruleFlash, ruleEl, ruleWhereNow, fitKey } = b;
  const room = b.room!;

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
  const sayOf = (id: string) => (showBubble && !hideUser(id) ? [...recent].reverse().find((m) => m.userId === id)?.text : undefined);
  const danmaku = fx.danmaku && site.fx.danmaku ? recent.filter((m) => m.userId && !seatedIds.has(m.userId) && !hideUser(m.userId)) : [];
  const propsOn = site.fx.prop && !room.config.noProps;
  const emotesOn = site.fx.emote && !room.config.noEmotes;
  // 计时：当前行动方的已用时间从 turnStart 算起；剩余局时小于步时时，步时同样从剩余局时开始倒计时
  const elapsed = game && turn ? Math.max(0, serverNow - game.clock.turnStart) : 0;
  const bankLeft = (t: TeamId) => (game ? game.clock.remaining[t] - (turn?.team === t ? elapsed : 0) : 0);
  const stepLeft = game && turn ? Math.min(game.config.clock.moveSeconds ? game.config.clock.moveSeconds * 1000 - elapsed : Infinity, bankLeft(turn.team)) : 0;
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
  const canAuto = playing && !!game && !!mySeat && game.roster[mySeat.team].length > 1;
  const chatMode = room.config.chatMode;
  const chatRole: TeamId | 'spectator' = playing && game ? (game.roster[0].includes(me) ? 0 : game.roster[1].includes(me) ? 1 : 'spectator') : 'spectator';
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
  const sideOf = (t: TeamId): string => ((playing && game ? game.colors[t] === 'black' : room.config.firstTeam === t) ? '黑方' : '白方');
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
  const hostName = nameOf(room.hostId) === '?' ? '' : nameOf(room.hostId);
  const ruleLine = `${versusLabel(shownConfig)} · ${ruleChoiceOf(shownConfig).name}`;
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
  const ruleName = (c: GameConfig) => `${versusLabel(c)} · ${ruleChoiceOf(c).name}`;
  const gameMin = (c: GameConfig) => Math.round((c.clock.gameSeconds / 60) * 100) / 100;
  /** 规则四格：局时、步时、加时、悔棋；和 from 不一样的标黄 */
  const ruleKv = (c: GameConfig, from?: GameConfig | null) => {
    const chg = (a: unknown, b: unknown) => (from && JSON.stringify(a) !== JSON.stringify(b) ? ' chg' : '');
    return (
      <div class="rk">
        <span class={'rk-i' + chg(c.clock.gameSeconds, from?.clock.gameSeconds)}><b class="num">{gameMin(c)} 分</b>局时</span>
        <span class={'rk-i' + chg(c.clock.moveSeconds, from?.clock.moveSeconds)}><b class="num">{stepLabel(c.clock.moveSeconds)}</b>步时</span>
        <span class={'rk-i' + chg(c.clock.incrementSeconds, from?.clock.incrementSeconds)}><b class="num">{c.clock.incrementSeconds ? shortDuration(c.clock.incrementSeconds) : '不加'}</b>加时</span>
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
  const leaveRoom = () => {
    send({ t: 'leave' });
    window.setTimeout(() => {
      s.client?.stop();
      location.href = '/';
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
        {startLeft === null && !vote ? <RuleHelpButton rule={room.config.rule} opening={room.config.opening} /> : null}
      </p>
      <p class="rc-nm">{ruleName(vote && where !== 'flash' ? vote.config : room.config)}</p>
      {vote && where !== 'flash' ? ruleKv(vote.config, room.config) : ruleKv(room.config, where === 'flash' ? ruleFlash!.from : null)}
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
        <p class="rc-nm">{ruleName(c)}</p>
        <p class="s-time">{timeLine(c)}</p>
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
    const dark = playing && game ? game.colors[t] === 'black' : room.config.firstTeam === t;
    const active = playing && turn?.team === t;
    const stepOn = playing && !!game?.config.clock.moveSeconds;
    return (
      <SimpleSeatRow
        team={t}
        stone={dark ? 'black' : 'white'}
        side={sideOf(t)}
        clock={fmt(playing && game ? bankLeft(t) : room.config.clock.gameSeconds * 1000)}
        clockActive={!!active}
        clockLow={playing && bankLeft(t) < 30_000}
        bottom={bottom}
        seats={room.seats[t].map((st, i) => {
          const seatActive = !!active && turn?.seat === i;
          const off = awayLeft(st, t);
          const chip: CornerSeat['chip'] = !st
            ? null
            : !st.bot && !st.online
              ? { text: off ? `掉线 ${off.left}` : '掉线', tone: 'off' }
              : !playing
                ? st.ready || st.bot ? { text: '已准备', tone: 'ok' } : { text: '未准备', tone: 'wait' }
                : stepOn
                  ? { text: `步时 ${fmt(seatActive ? stepLeft : game!.config.clock.moveSeconds * 1000)}`, tone: seatActive ? (stepLeft <= 10_000 ? 'last10' : 'on') : 'step' }
                  : null;
          return { seat: st, index: i, mine: st?.userId === me, host: !!st && st.userId === room.hostId, chip, active: seatActive, say: st ? sayOf(st.userId) : undefined, canRemove: !playing && !!st?.bot && canManage(t), canBot: !st && canManage(t) };
        })}
        onTap={(i) => tapSeat(t, i)}
        onRemove={(i) => send({ t: 'removeBot', team: t, seat: i })}
        onBot={(i, el) => {
          setBotTeam(t);
          setBotSeat(i);
          setBotAnchor(el.getBoundingClientRect());
          setSheet('addBot');
        }}
      />
    );
  };
  /** 简易模式：自己这队在下面；观战时先手队在下面 */
  const bottomTeam: TeamId = mySeat ? mySeat.team : room.config.firstTeam;
  const topTeam: TeamId = bottomTeam === 0 ? 1 : 0;

  return { ...b, room, stones, openingLabel, blackForbidden, forced, previewForbidden, allSeats, filled, allReady, myReady, myName, shownConfig, summary, nameOf, seatedIds, rosterIds, amPlayer, hideUser, visibleChat, showBubble, sayOf, danmaku, propsOn, emotesOn, elapsed, bankLeft, stepLeft, lastTickSecRef, offlineSecs, away, secText, awayLeft, myAuto, canAuto, chatMode, chatRole, targetInGame, targetSeat, targetTeam, targetReplaceable, onlineSpectators, myTeamTurn, undoLeftMine, iAnswer, requestLeft, resignMates, captainOf, sideOf, teamName, gameTeamName, free, canFree, freeLive, freeRule, freeMarks, freeAtEnd, endedHere, myGameTeam, endMood, freeCaption, canManage, hostName, ruleLine, chatSilenced, latest3, msgColor, canUndoNow, openMember, tapSeat, tapRef, demoChat, wechat, vote, voteLeft, voteKey, iVote, hostBanner, canPropose, proposeWhy, resultShowing, where, ruleName, gameMin, ruleKv, voterChips, voteSummary, enterReview, nextFree, inRoster, barMode, closePanels, seatNeed, oneRow, denseTeam, sitIn, leaveRoom, soloInGame, roomTitle, isAllBotSeated, isAllBotGame, cyberMode, guideSteps, startLeft, tip, icon, IC, ruleCard, timeLine, simpleCard, barState, openingLayout, roomLayout, slots, reviewOpeningLabel, actionAvail, resolveRuntime, slotActions, ruleLeftActions, ruleRightActions, cardActions, underActions, simpleRow, bottomTeam, topTeam };
}

export type RoomModel = ReturnType<typeof useRoomView>;
