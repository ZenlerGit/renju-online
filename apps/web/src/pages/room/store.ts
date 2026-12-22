import { signal, type Signal } from '@preact/signals';
import { CHAT_HISTORY, EMOTE_KINDS, voiceUrl, type BotLevel, type ChatMessage, type EmoteKind, type GameConfig, type Point, type RoomView, type SiteConfig, type TeamId, type VoteView } from '@renju/core';
import { RoomClient, type ConnState } from '../../net.ts';
import { getAvatar, getBlocked, getNickname, hasChosenNickname, rememberRoom, type BlockedUser } from '../../identity.ts';
import { guideSeen } from '../../components/Guide.tsx';
import { ghostAvatar, playProp } from '../../props/play.ts';
import { EMOTE_MS, playEmote } from '../../props/emote.ts';
import { propSound } from '../../props/sound.ts';
import { isMuted, playVoice } from '../../sound.ts';

/** 聊天气泡、弹幕停留多久 */
export const SAY_MS = 6000;

export type RoomSheet = 'none' | 'settings' | 'invite' | 'rename' | 'member' | 'resign' | 'addBot' | 'auto';

/** 设置一个状态：给新值，或者给「旧值 → 新值」的函数 */
export type Setter<T> = (v: T | ((old: T) => T)) => void;
export function setterOf<T>(sig: Signal<T>): Setter<T> {
  return (v) => {
    sig.value = typeof v === 'function' ? (v as (old: T) => T)(sig.peek()) : v;
  };
}

/** 本机的特效、聊天显示开关（房间里收到表情、道具、语音时看） */
export interface RoomFxPrefs {
  fxEmote: boolean;
  fxProp: boolean;
  voice: boolean;
  result: boolean;
}

/**
 * 一个房间页的全部状态：服务端推来的房间、连接、聊天，和页面上的弹层、面板开关。
 * 房间页和拆出去的小组件都直接读写这里的 signal。
 */
export function createRoomStore(entryGame: string | null) {
  return {
    room: signal<RoomView | null>(null),
    conn: signal<ConnState>('connecting'),
    /** 进不去房间的原因（房间解散、被请出…） */
    fatal: signal<string | null>(null),
    /** 房间已解散、并且是点链接进来的（不是输入房间号）：显示这里下过的对局 */
    showHistory: signal(false),
    /** 起过名字没有：没起过先弹起名框，起好才自动入座 */
    named: signal(hasChosenNickname()),
    toast: signal(''),
    /** 点了一下、还没确认的落子点 */
    preview: signal<Point | null>(null),
    /** 屏蔽的人（本机）：看不到他说的话、表情、道具，也听不到他的语音 */
    blocked: signal<BlockedUser[]>(getBlocked()),
    sheet: signal<RoomSheet>('none'),
    botTeam: signal<TeamId>(0),
    /** 简易模式点空位旁的「加机器人」：加在这个座位上（null 就是本队第一个空位） */
    botSeat: signal<number | null>(null),
    /** 加 AI 菜单在点的「AI」按钮下面弹出 */
    botAnchor: signal<DOMRect | null>(null),
    pendingCyberBot: signal<{ team: TeamId; seat: number; level: BotLevel } | null>(null),
    confirmStopAi: signal(false),
    historyOpen: signal(!!entryGame),
    /** 历史对局弹层打开时直接看哪一局（点分享链接进来、房间解散后点列表） */
    historyGame: signal<string | null>(entryGame),
    memberTarget: signal<{ userId: string; nickname: string } | null>(null),
    /** 点开成员菜单时那个头像（或名字）的位置：弹框贴着它显示 */
    memberAnchor: signal<DOMRect | null>(null),
    propsOpen: signal(false),
    chat: signal<ChatMessage[]>([]),
    chatOpen: signal(false),
    unread: signal(0),
    /** 刚说的话：座位上的人冒气泡，观众飘弹幕 */
    recent: signal<ChatMessage[]>([]),
    /** 新手引导：第一次进房间（准备阶段）自动出现一次 */
    guideOn: signal(false),
    /** 第一次轮到自己下时的落子提示 */
    tapTip: signal(!guideSeen('tap')),
    leaveAsk: signal(false),
    /** 对局中点返回：先确认退出会判负 */
    exitAsk: signal(false),
    /** 顶栏齿轮：打开的设置弹框贴着齿轮显示 */
    prefsAnchor: signal<DOMRect | null>(null),
    resultFor: signal<string | null>(null),
    /** 结算动画正在播的那局；播完才弹结果框 */
    fxFor: signal<string | null>(null),
    /** 局后摆棋：别人刚动过棋盘的半秒内，自己的点击不算 */
    freeLock: signal(false),
    /** 轮到我时状态条脉动，点过棋盘就停 */
    turnAck: signal(false),
    /** 复盘（局后摆棋）：本机切换 */
    review: signal(false),
    ruleDragX: signal<number | null>(null),
    /** 顶栏规则胶囊点开的详情 */
    ruleTip: signal(false),
    /** 简易模式底栏「⋯」的菜单 */
    barPanel: signal<'none' | 'more'>('none'),
    /** 房主不在座时的投票横幅：点过 × 的那次投票不再显示 */
    bannerOff: signal(''),
    /** 规则刚改过：新规则在棋盘中间亮一下 */
    ruleFlash: signal<{ from: GameConfig; vote: VoteView | null } | null>(null),
    /** 页面宽度：算两队座位能不能放进一行 */
    pageW: signal(Math.min(480, window.innerWidth)),
    /** 观战条展开 */
    specOpen: signal(false),
    renameText: signal(''),
    /** 本机时钟与服务端的差（本机 - 服务端） */
    skew: 0,
    client: null as RoomClient | null,
    toastTimer: 0,
    lastStatus: null as RoomView['status'] | null,
  };
}

export type RoomStore = ReturnType<typeof createRoomStore>;

export function flashIn(s: RoomStore, text: string): void {
  s.toast.value = text;
  window.clearTimeout(s.toastTimer);
  s.toastTimer = window.setTimeout(() => (s.toast.value = ''), 2500);
}

export function openChatIn(s: RoomStore): void {
  s.chatOpen.value = true;
  s.unread.value = 0;
}

/**
 * 连上房间：服务端推来的房间、聊天写进 store，表情、道具、语音直接在页面上播。
 * fx / site / hide 每次用时现读（设置和屏蔽名单会变）。返回断开函数
 */
export function connectRoom(
  s: RoomStore,
  roomId: string,
  opt: { me: string; byId: boolean; fx: () => RoomFxPrefs; site: () => SiteConfig; hide: (id: string | null) => boolean },
): () => void {
  const { me, byId, fx, site, hide } = opt;
  rememberRoom(roomId);
  const c = new RoomClient(roomId, () => ({ userId: me, nickname: getNickname(), avatar: getAvatar() }), {
    onRoom: (r) => {
      // 对局刚结束：弹出结果
      if (s.lastStatus === 'playing' && r.status === 'waiting' && r.game?.result) {
        s.resultFor.value = r.game.id;
        if (fx().result && site().fx.result) s.fxFor.value = r.game.id;
      }
      s.lastStatus = r.status;
      s.skew = Date.now() - r.now;
      s.room.value = r;
    },
    onState: (st) => (s.conn.value = st),
    onError: (m) => flashIn(s, m),
    onEmote: (from, kind) => {
      if (!fx().fxEmote || hide(from) || !(EMOTE_KINDS as readonly string[]).includes(kind)) return;
      const seat = document.querySelector<HTMLElement>(`.sv-circle[data-uid="${CSS.escape(from)}"]`);
      const sp = seat ? null : s.room.peek()?.spectators.find((m) => m.userId === from);
      // 观众没有座位：先在底栏上方把他拎出来，再变脸
      const el = seat ?? (sp ? ghostAvatar(sp, 'solo', EMOTE_MS + 200) : null);
      if (!el) return;
      window.setTimeout(() => playEmote(kind as EmoteKind, el), seat ? 0 : 300);
    },
    onProp: (from, to, kind) => {
      if (!fx().fxProp || hide(from)) return;
      const seatEl = (id: string) => document.querySelector<HTMLElement>(`.sv-circle[data-uid="${CSS.escape(id)}"]`);
      // 观众没有座位：在底栏上方临时冒出他的头像
      const ghost = (id: string, slot: 'target' | 'thrower') => {
        const sp = s.room.peek()?.spectators.find((m) => m.userId === id);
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
      s.chat.value = reset ? msgs : [...s.chat.peek(), ...msgs].slice(-CHAT_HISTORY * 2);
      // 历史记录（进房、重连）不冒泡
      const said = reset ? [] : msgs.filter((m) => m.userId !== null);
      if (!said.length) return;
      if (!s.chatOpen.peek()) s.unread.value += said.filter((m) => m.userId !== me && !hide(m.userId)).length;
      s.recent.value = [...s.recent.peek(), ...said].slice(-8);
      // 快捷语配了语音：放最后一句（后台“快捷短语”里上传）
      const st = site();
      const voices = new Map(st.chat.phrases.filter((p) => p.voice).map((p) => [p.text, p.voice!]));
      const voiced = said.filter((m) => voices.has(m.text) && !hide(m.userId)).pop();
      if (voiced && fx().voice && st.fx.voice && !s.room.peek()?.config.noVoice) playVoice(voiceUrl(voices.get(voiced.text)!), voiced.userId!, st.chat.voiceGapSeconds);
      const ids = new Set(said.map((m) => m.id));
      window.setTimeout(() => (s.recent.value = s.recent.peek().filter((m) => !ids.has(m.id))), SAY_MS);
    },
    onFatal: (reason) => {
      if ((reason === 'no-room' || reason === 'closed') && !byId) s.showHistory.value = true;
      s.fatal.value = {
        'no-room': '房间不存在或已解散',
        closed: '房间长时间没人操作，已经解散了',
        kicked: '你被房主请出了房间',
        replaced: '你在另一个页面打开了这个房间，这里已断开',
        version: '页面版本过旧，请刷新',
      }[reason];
    },
  });
  s.client = c;
  return () => c.stop();
}
