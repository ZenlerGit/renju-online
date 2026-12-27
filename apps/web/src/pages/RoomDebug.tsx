import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ROOM_SWITCHES, roomSwitch, setRoomSwitch, type RoomSwitch } from '../components/room/switches.ts';
import {
  matchOpeningLabel,
  type SiteConfig,
  type BarState,
  type SeatView,
  type TeamId,
} from '@renju/core';
import { Board, type BoardStone } from '../components/Board.tsx';
import { OpeningBadge } from '../components/OpeningBadge.tsx';
import { RuleHelpButton } from '../components/RuleHelp.tsx';
import { invalidateSite, loadSite, useSite } from '../site.ts';
import { DragHandle } from '../components/DragSort.tsx';
import { getTickSound, playCountdownTick, setTickSound, TICK_SOUND_OPTIONS, type TickSoundId } from '../sound.ts';
import {
  ALL_ACTION_IDS,
  ROOM_ACTIONS,
  ROOM_STATE_LABELS,
  ROOM_STATE_ORDER,
  SLOT_LABELS,
  SLOT_ORDER,
  TONE_LABELS,
  clearDebugRoomLayout,
  cloneLayout,
  createDefaultRoomLayout,
  createDefaultSimpleLayout,
  simpleRoomLayout,
  defaultOpeningLayout,
  isLocalDebugHost,
  publishedOpeningLayout,
  publishedRoomLayout,
  isApplyDebugLayoutEnabled,
  itemStyleOf,
  itemToneOf,
  loadDebugOpeningLayout,
  loadDebugRoomLayout,
  saveDebugOpeningLayout,
  saveDebugRoomLayout,
  setApplyDebugLayoutEnabled,
  summarizeLayoutDiff,
  type ActionStyle,
  type ActionTone,
  type OpeningLayoutConfig,
  type RoomActionId,
  type RoomLayoutConfig,
  type SlotName,
} from '../components/room/roomLayout.ts';
import {
  ROOM_ICONS,
  RoomActionButton,
  countdownStyle,
  RoomBottomBar,
  RoomSpecFloat,
  RoomSvgIcon,
  SeatAvatar,
  SwipeHint,
  type ActionRuntime,
} from '../components/room/RoomChrome.tsx';
import { SimpleSeatRow, type CornerSeat } from '../components/room/SimpleSeats.tsx';
import '../components/room/simple.css';
import { GearIcon } from '../components/Settings.tsx';

type TeamPreset = '1v1' | '2v2' | '4v2';
type SkinId = 'pine' | 'jade' | 'sunset' | 'midnight';

interface SimFlags {
  teamPreset: TeamPreset;
  myReady: boolean;
  countdown: boolean;
  myTurn: boolean;
  last10: boolean;
  openingPanel: boolean;
  openingSplashPreview: boolean;
  dragOpening: boolean;
  voteOverlay: boolean;
  reqOverlay: boolean;
  autoBar: boolean;
  specOpen: boolean;
  barPanel: 'none' | 'more';
  showAllActions: boolean;
  reviewMoveCount: number;
}

const SAMPLE_MOVES: BoardStone[] = [
  { x: 7, y: 7, stone: 'black' },
  { x: 8, y: 6, stone: 'white' },
  { x: 8, y: 8, stone: 'black' },
  { x: 6, y: 6, stone: 'white' },
  { x: 6, y: 8, stone: 'black' },
  { x: 7, y: 8, stone: 'white' },
  { x: 5, y: 7, stone: 'black' },
];

const VIEWPORTS = [
  { key: '360', label: '360×667 小屏', w: 360, h: 667 },
  { key: '390', label: '390×844 手机', w: 390, h: 844 },
  { key: '430', label: '430×932 大屏', w: 430, h: 932 },
  { key: '480', label: '480×800 宽窗', w: 480, h: 800 },
] as const;

/** 能摆按钮的区域。顶栏的分享和设置是固定的；简易模式的底栏也是固定的 */
const slotsOf = (simple: boolean): SlotName[] => SLOT_ORDER.filter((s) => s !== 'top' && !(simple && s === 'bar'));

const TONES: ActionTone[] = ['dark', 'light', 'go', 'cancel', 'warn'];

const MOCK_SPECTATORS = [
  { userId: 'sp1', nickname: '阿明', avatar: '🐱', online: true },
  { userId: 'sp2', nickname: '小红', avatar: '🦊', online: true },
  { userId: 'sp3', nickname: '路人甲', avatar: '', online: false },
];

function makeMockSeats(preset: TeamPreset, inSeat: boolean, myReady: boolean): [Array<SeatView | null>, Array<SeatView | null>] {
  const sizes: [number, number] = preset === '1v1' ? [1, 1] : preset === '2v2' ? [2, 2] : [4, 2];
  const mk = (t: TeamId, i: number): SeatView => {
    const isMe = inSeat && t === 0 && i === 0;
    const isBot = t === 1 && i === sizes[1] - 1;
    return {
      userId: isMe ? 'me' : isBot ? `bot:3:b${t}${i}` : `u-${t}-${i}`,
      nickname: isMe ? '林小满' : isBot ? '机器人·中等' : t === 0 ? ['张三', '李四', '王五', '赵六'][i]! : ['林七', '陈八', '周九', '吴十'][i]!,
      avatar: isMe ? '🐼' : isBot ? '' : ['🐶', '🐯', '🐸', '🐧'][i % 4]!,
      online: true,
      offlineSince: null,
      ready: isMe ? myReady : true,
      bot: isBot ? 3 : undefined,
      auto: undefined,
    };
  };
  return [
    Array.from({ length: sizes[0] }, (_, i) => mk(0, i)),
    Array.from({ length: sizes[1] }, (_, i) => mk(1, i)),
  ];
}

function RoomPreviewFrame({
  simple,
  state,
  setState,
  layout,
  openingLayout,
  onChangeOpening,
  sim,
  setSim,
  width,
  height,
  interactive,
  onToast,
  onDropItem,
}: {
  simple: boolean;
  state: BarState;
  setState: (s: BarState) => void;
  layout: RoomLayoutConfig;
  openingLayout: OpeningLayoutConfig;
  onChangeOpening: (next: OpeningLayoutConfig) => void;
  sim: SimFlags;
  setSim: (patch: Partial<SimFlags>) => void;
  width: number;
  height: number;
  interactive: boolean;
  onToast: (msg: string) => void;
  /** 在预览里把按钮拖到别的区域 / 别的位置（to.index 为 null 表示放到该区域最后） */
  onDropItem?: (from: { slot: SlotName; index: number }, to: { slot: SlotName; index: number | null }) => void;
}) {
  const site = useSite();
  const stageRef = useRef<HTMLDivElement>(null);
  const dragging = useRef<'splash' | 'badge' | null>(null);
  const dragFrom = useRef<{ slot: SlotName; index: number } | null>(null);
  const [dropOver, setDropOver] = useState<SlotName | null>(null);
  const canDnd = interactive && !!onDropItem;
  /** 预览里的按钮：带上它在布局列表里的位置，好拖 */
  const dndOf = (slot: SlotName, item: (typeof layout)[BarState][SlotName][number]) =>
    canDnd ? { slot, index: layout[state][slot].indexOf(item) } : undefined;
  const dropAttrs = (slot: SlotName) => (canDnd ? { 'data-dnd-drop': slot } : {});
  const dropCls = (slot: SlotName) => (canDnd ? ` dbg-drop${dropOver === slot ? ' over' : ''}` : '');
  const onDragStartAny = (e: DragEvent) => {
    const el = (e.target as HTMLElement).closest?.('[data-dnd-slot]') as HTMLElement | null;
    if (!el) return;
    dragFrom.current = { slot: el.dataset.dndSlot as SlotName, index: Number(el.dataset.dndIndex) };
    e.dataTransfer?.setData('text/plain', 'room-action');
  };
  const onDragOverAny = (e: DragEvent) => {
    if (!dragFrom.current) return;
    const zone = (e.target as HTMLElement).closest?.('[data-dnd-drop]') as HTMLElement | null;
    if (!zone) return;
    e.preventDefault();
    const slot = zone.dataset.dndDrop as SlotName;
    if (dropOver !== slot) setDropOver(slot);
  };
  const onDropAny = (e: DragEvent) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    setDropOver(null);
    const zone = (e.target as HTMLElement).closest?.('[data-dnd-drop]') as HTMLElement | null;
    if (!from || !zone || !onDropItem) return;
    e.preventDefault();
    const slot = zone.dataset.dndDrop as SlotName;
    const before = (e.target as HTMLElement).closest?.('[data-dnd-slot]') as HTMLElement | null;
    const index = before && before.dataset.dndSlot === slot ? Number(before.dataset.dndIndex) : null;
    onDropItem(from, { slot, index });
  };
  const cdDrag = useRef(false);
  const onCdDown = (e: PointerEvent) => {
    if (!interactive) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    cdDrag.current = true;
  };
  const onCdMove = (e: PointerEvent) => {
    if (!cdDrag.current) return;
    const box = (e.currentTarget as HTMLElement).parentElement;
    if (!box) return;
    const r = box.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / Math.max(1, r.width)) * 1000) / 10;
    const y = Math.round(((e.clientY - r.top) / Math.max(1, r.height)) * 1000) / 10;
    onChangeOpening({ ...openingLayout, countdown: { ...openingLayout.countdown, x: Math.min(120, Math.max(-20, x)), y: Math.min(160, Math.max(-60, y)) } });
  };
  const onCdUp = () => {
    cdDrag.current = false;
  };

  const playing = state === 'play' || state === 'watch';
  const review = state === 'seatReview' || state === 'watchReview';
  const inSeat = state === 'seat' || state === 'seatReview' || state === 'play';
  const seats = useMemo(() => makeMockSeats(sim.teamPreset, inSeat, sim.myReady), [sim.teamPreset, inSeat, sim.myReady]);
  const spectators = inSeat ? MOCK_SPECTATORS : [{ userId: 'me', nickname: '林小满', avatar: '🐼', online: true }, ...MOCK_SPECTATORS];
  const dense = seats[0].length >= 3 || seats[1].length >= 3;
  const slots = layout[state];
  const myTurn = state === 'play' && sim.myTurn;
  const turnTeam: TeamId = state === 'play' ? (sim.myTurn ? 0 : 1) : 0;

  const avail = (k: RoomActionId): boolean => {
    if (k === 'ready' || k === 'stand') return !playing && inSeat;
    if (k === 'join0' || k === 'join1' || k === 'join') return !playing && !inSeat;
    if (k === 'view') return !playing && !review;
    if (k === 'unreview') return !playing && review;
    if (k === 'bwd' || k === 'fwd' || k === 'reset') return !playing && review && inSeat;
    if (k === 'undo' || k === 'resign' || k === 'draw' || k === 'auto') return playing && inSeat;
    if (k === 'rules') return !playing && inSeat;
    if (k === 'guide') return !playing;
    return true;
  };

  const resolveRuntime = (k: RoomActionId): ActionRuntime => {
    const note = (msg: string) => () => interactive && onToast(msg);
    switch (k) {
      case 'ready':
        return {
          label: sim.myReady ? '取消准备' : undefined,
          tone: sim.myReady ? 'cancel' : 'go',
          onClick: () => interactive && setSim({ myReady: !sim.myReady }),
        };
      case 'stand':
        return { onClick: () => interactive && setState(review ? 'watchReview' : 'preWatch') };
      case 'join0':
        return { onClick: () => interactive && setState(review ? 'seatReview' : 'seat') };
      case 'join1':
      case 'join':
        return { onClick: () => interactive && setState(review ? 'seatReview' : 'seat') };
      case 'view':
        return { onClick: () => interactive && setState(inSeat ? 'seatReview' : 'watchReview') };
      case 'unreview':
        return { onClick: () => interactive && setState(inSeat ? 'seat' : 'preWatch') };
      case 'undo':
        return { onClick: note('点击：请求悔棋') };
      case 'chat':
        return { unread: 2, onClick: note('点击：打开聊天面板') };
      default:
        return { onClick: note(`点击：${ROOM_ACTIONS[k].name}`) };
    }
  };

  // 「查看棋盘」在规则卡左边时不显示：那里用右滑
  const ruleLeftActions = slots.ruleLeft.filter((x) => avail(x.id) && x.id !== 'view');
  const ruleRightActions = slots.ruleRight.filter((x) => avail(x.id));
  const cardActions = slots.card.filter((x) => avail(x.id));
  const underActions = slots.under.filter((x) => avail(x.id));

  const boardMoves = review ? SAMPLE_MOVES.slice(0, sim.reviewMoveCount) : SAMPLE_MOVES;
  const openingLabel = matchOpeningLabel(playing || review ? boardMoves : SAMPLE_MOVES.slice(0, 3), site.openingLabels);
  const showOpeningOnBoard = (playing || review || sim.openingSplashPreview) && !!openingLabel;

  const onDragStart = (which: 'splash' | 'badge') => (e: PointerEvent) => {
    if (!interactive || !sim.dragOpening) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging.current = which;
  };
  const onDragMove = (e: PointerEvent) => {
    const which = dragging.current;
    const stage = stageRef.current;
    if (!which || !stage) return;
    const rect = stage.getBoundingClientRect();
    const x = Math.round(Math.min(100, Math.max(0, ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100)) * 10) / 10;
    const y = Math.round(Math.min(112, Math.max(0, ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100)) * 10) / 10;
    onChangeOpening({
      ...openingLayout,
      [which]: { ...openingLayout[which], x, y },
    });
  };
  const onDragEnd = () => {
    dragging.current = null;
  };

  const simpleRow = (t: TeamId, bottom: boolean) => {
    const active = playing && turnTeam === t;
    return (
      <SimpleSeatRow
        team={t}
        stone={t === 0 ? 'black' : 'white'}
        side={t === 0 ? '黑方' : '白方'}
        clock={playing ? '08:26' : '10:00'}
        clockActive={active}
        clockLow={false}
        bottom={bottom}
        seats={seats[t].map((seat, i): CornerSeat => {
          const on = active && i === 0;
          return {
            seat,
            index: i,
            mine: seat?.userId === 'me',
            host: t === 0 && i === 0,
            chip: playing
              ? { text: `步时 ${on && sim.last10 ? '0:07' : on ? '0:42' : '1:00'}`, tone: on ? (sim.last10 ? 'last10' : 'on') : 'step' }
              : seat?.ready ? { text: '已准备', tone: 'ok' } : { text: '未准备', tone: 'wait' },
            active: on,
            canRemove: !playing && !!seat?.bot,
            canBot: false,
          };
        })}
        onTap={(i) => onToast(`点击：座位 ${i + 1}`)}
        onRemove={() => onToast('点击：移除机器人')}
        onBot={() => onToast('点击：加机器人')}
        onChoose={() => onToast('点击：加入座位或加机器人')}
      />
    );
  };
  const corner = (slot: 'ruleLeft' | 'ruleRight', list: typeof ruleLeftActions) =>
    list.length || canDnd ? (
      <div class={`rc-corner rc-corner-${slot === 'ruleLeft' ? 'l' : 'r'}${dropCls(slot)}`} {...dropAttrs(slot)}>
        {list.map((item, i) => (
          <RoomActionButton key={`${item.id}${i}`} item={item} slot={slot} rt={resolveRuntime(item.id)} dnd={dndOf(slot, item)} />
        ))}
        {!list.length ? <span class="dbg-slot-drop">{slot === 'ruleLeft' ? '左' : '右'}</span> : null}
      </div>
    ) : null;

  return (
    <div
      class={`dbg-phone${canDnd ? ' dbg-gap-show' : ''}`}
      style={{ width: `${width}px`, height: `${height}px` }}
      onDragStart={canDnd ? onDragStartAny : undefined}
      onDragOver={canDnd ? onDragOverAny : undefined}
      onDrop={canDnd ? onDropAny : undefined}
      onDragEnd={canDnd ? () => ((dragFrom.current = null), setDropOver(null)) : undefined}
    >
      <div class={`page room-page${simple ? ' simple-mode' : ''}`}>
        <header class="room-island glass">
          <a class="ri-icon plain" href="#back" onClick={(e) => e.preventDefault()} aria-label="返回房间列表">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </a>
          <span class="ri-title">
            <button type="button" class="ri-name" onClick={() => onToast('点击：改房间名')}>
              <b>测试房间</b>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
            </button>
            <span class="num">房间号 881234</span>
          </span>
          <span class="grow" />
          {playing ? (
            <button type="button" class="ri-chip q" onClick={() => onToast('点击：查看规则')}>
              <span class="ri-chip-t">{sim.teamPreset} · {simple ? '无禁手' : '索索夫-8'}</span>
              <i aria-hidden="true">?</i>
            </button>
          ) : null}
          {simple ? (
            <button type="button" class="s-invite" onClick={() => onToast('点击：邀请好友')}>邀请好友</button>
          ) : (
            <button type="button" class="ri-icon" aria-label="分享" onClick={() => onToast('点击：分享')}><RoomSvgIcon d={ROOM_ICONS.share} /></button>
          )}
          <button type="button" class="ri-icon" aria-label="设置" onClick={() => onToast('点击：设置')}><GearIcon /></button>
        </header>

        {simple ? simpleRow(1, false) : <div class={`seat-strip one${dense ? ' dense' : ''}`}>
          {([0, 1] as const).map((t) => {
            const active = playing && turnTeam === t;
            const dark = t === 0;
            const last10 = active && sim.last10;
            return (
              <div
                key={t}
                class={`tbox glass t${t} ${dark ? 'fr-dark' : 'fr-light'}${active ? ' active' : ''}${active && myTurn ? ' turn-pulse' : ''}`}
                style={{ ['--pulse' as string]: dark ? '#3a4049' : '#c9b58c', flex: `${Math.max(58, seats[t].length * 44 + 8)} 1 0` }}
              >
                <div class="tb-top">
                  <span class="tb-n">
                    <i class={`tb-dot ${dark ? 'bk' : 'wh'}`} aria-hidden="true" />
                    <b>{t === 0 ? '黑方(林小满队)' : '白方(林七队)'}</b>
                  </span>
                  {playing ? (
                    <span class="tb-clock num" style={last10 ? { color: '#e03131' } : undefined}>14:28</span>
                  ) : (
                    <span class="tb-sub">{t === 0 ? '先手' : '后手'}</span>
                  )}
                </div>
                <span class="tb-seats">
                  {seats[t].map((st, i) => {
                    const seatActive = active && i === 0;
                    return (
                      <SeatAvatar
                        key={i}
                        seat={st}
                        team={t}
                        index={i}
                        stone={dark ? 'black' : 'white'}
                        mine={!!st && st.userId === 'me'}
                        host={t === 0 && i === 0}
                        captain={i === 0 && !!st && !st.bot}
                        playing={playing}
                        active={seatActive}
                        stepText={seatActive ? (last10 ? '0:07' : '0:42') : undefined}
                        last10={seatActive && last10}
                        canRemove={!playing && !!st?.bot}
                        onRemove={() => onToast('点击：移除机器人')}
                        onTap={() => onToast(`点击：座位 ${i + 1}`)}
                      />
                    );
                  })}
                </span>
                {last10 ? (
                  <span
                    class={`tb-last10 num${interactive ? ' dbg-drag' : ''}`}
                    style={countdownStyle(openingLayout.countdown)}
                    title="拖动调整读秒位置"
                    onPointerDown={onCdDown}
                    onPointerMove={onCdMove}
                    onPointerUp={onCdUp}
                    onPointerCancel={onCdUp}
                  >
                    7
                  </span>
                ) : null}
                {!playing ? (
                  <button
                    type="button"
                    class="tb-ai"
                    style={openingLayout.aiBtn ? { top: `${openingLayout.aiBtn.y}%`, right: `${100 - openingLayout.aiBtn.x}%`, transform: `scale(${openingLayout.aiBtn.scale})` } : undefined}
                    onClick={() => onToast('点击：添加AI机器人')}>
                    <RoomSvgIcon d={ROOM_ICONS.bot} />添加AI机器人
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>}

        <div class="board-stage" ref={stageRef}>
          <div class={`board-wrap${review ? ' sandbox' : ''}`}>
            {playing ? (
              <span class="board-state live">
                <i />
                对局中 · 第 8 手 · {myTurn ? '轮到你' : '轮到 机器人·中等'}
              </span>
            ) : review ? (
              <span class="board-state sandbox">{inSeat ? `摆棋 · 第 ${sim.reviewMoveCount} 手` : `看棋盘 · 第 ${sim.reviewMoveCount} 手`}</span>
            ) : null}
            {showOpeningOnBoard ? (
              <OpeningBadge
                label={openingLabel}
                layout={openingLayout}
                debugMode={true}
                debugShowSplash={sim.openingSplashPreview && !review}
              />
            ) : null}
            <Board
              stones={playing || review ? boardMoves : []}
              showNumbers={true}
              showCoords={!simple}
            />
          </div>

          {interactive && sim.dragOpening && showOpeningOnBoard ? (
            <div class="dbg-drag-layer" onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}>
              <div
                class="dbg-drag-handle"
                style={{ left: `${openingLayout.badge.x}%`, top: `${openingLayout.badge.y}%` }}
                onPointerDown={onDragStart('badge')}
                title="拖动调整角标位置"
              >
                角标 {openingLayout.badge.x}%,{openingLayout.badge.y}%
              </div>
              {sim.openingSplashPreview && !review ? (
                <div
                  class="dbg-drag-handle splash"
                  style={{ left: `${openingLayout.splash.x}%`, top: `${openingLayout.splash.y}%` }}
                  onPointerDown={onDragStart('splash')}
                  title="拖动调整大图位置"
                >
                  开局名大图 {openingLayout.splash.x}%,{openingLayout.splash.y}%
                </div>
              ) : null}
            </div>
          ) : null}

          {!playing && (!review || sim.countdown) ? (
            <div class="b-mid">
              {sim.countdown ? (
                <div class="b-count" role="status">
                  <b class="num">3</b>
                  <span>秒后开局 · 取消准备可打断</span>
                </div>
              ) : null}
              {!review ? (
                <>
                  {simple ? null : <SwipeHint />}
                  <div class="rcard-wrap">
                    {simple ? (
                      <div class="rcard">
                        <p class="rc-nm">{sim.teamPreset} · 无禁手</p>
                        <p class="s-time">每方 10 分钟 · 每步 1分 · 每步加 5秒</p>
                        {inSeat ? <button type="button" class="s-change" onClick={() => onToast('点击：更换规则')}>更换规则</button> : null}
                      </div>
                    ) : (
                      <div class="rcard">
                        <p class="rc-lb">
                          本局规则
                          <RuleHelpButton rule="renju" opening="soosorv8" />
                        </p>
                        <p class="rc-nm">{sim.teamPreset} · 索索夫-8</p>
                        <div class="rk">
                          <span class="rk-i"><b class="num">15 分</b>局时</span>
                          <span class="rk-i"><b class="num">1分</b>步时</span>
                          <span class="rk-i"><b class="num">不加</b>加时</span>
                        </div>
                      </div>
                    )}
                    {corner('ruleLeft', ruleLeftActions)}
                    {corner('ruleRight', ruleRightActions)}
                  </div>
                  {cardActions.length || canDnd ? (
                    <div class={`rc-btns${dropCls('card')}`} {...dropAttrs('card')}>
                      {cardActions.map((item, i) => (
                        <RoomActionButton key={`${item.id}${i}`} item={item} slot="card" rt={resolveRuntime(item.id)} dnd={dndOf('card', item)} />
                      ))}
                      {!cardActions.length ? <span class="dbg-slot-drop dbg-drop-empty">规则下</span> : null}
                    </div>
                  ) : null}
                  {!sim.countdown ? (
                    <p class="rc-status-note">
                      {inSeat ? (sim.myReady ? '全员准备后三秒开局' : '还差 1 人准备，都准备好就自动开局') : '你在观战席，点「加入」或空位 + 入座'}
                    </p>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}

          {sim.voteOverlay ? (
            <div class="b-top">
              <div class="bo-box">
                <p class="rc-lb"><b>林七</b> 发起，想改为</p>
                <p class="rc-nm">{sim.teamPreset} · 山口</p>
                <div class="rc-btns">
                  <button type="button" class="rc-btn" onClick={() => setSim({ voteOverlay: false })}>拒绝</button>
                  <button type="button" class="rc-btn dark" onClick={() => setSim({ voteOverlay: false })}>同意 12</button>
                </div>
              </div>
            </div>
          ) : sim.reqOverlay && playing ? (
            <div class="b-top">
              <div class="bo-box num">
                <p class="rc-nm sm">林七 请求悔棋</p>
                <p class="rc-hint">同意后撤回双方各最近一手，由原来的人重新下。计时不暂停，14 秒内不回应视为拒绝。</p>
                <div class="rc-btns">
                  <button type="button" class="rc-btn" onClick={() => setSim({ reqOverlay: false })}>拒绝</button>
                  <button type="button" class="rc-btn dark" onClick={() => setSim({ reqOverlay: false })}>同意</button>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div class="board-mark">{site.texts.watermark}</div>

        <div class="under-board">
          {underActions.length || canDnd ? (
            <div class={`under-actions${dropCls('under')}`} {...dropAttrs('under')}>
              {underActions.map((item, i) => (
                <RoomActionButton key={`${item.id}${i}`} item={item} slot="under" rt={resolveRuntime(item.id)} dnd={dndOf('under', item)} />
              ))}
              {!underActions.length ? <span class="dbg-slot-drop dbg-drop-empty">棋盘下操作栏</span> : null}
            </div>
          ) : null}
          {playing && sim.openingPanel ? (
            <div class="opening-bar">
              <div class="opening-head">
                <b>黑方提出第 5 手打点（请在棋盘上点选 3 个点）</b>
              </div>
              <div class="opening-actions">
                <button type="button" class="btn btn-sm" onClick={() => setSim({ openingPanel: false })}>清空</button>
                <button type="button" class="btn btn-primary btn-sm" onClick={() => setSim({ openingPanel: false })}>确定</button>
              </div>
            </div>
          ) : null}
          {playing && sim.autoBar ? (
            <div class="card row auto-bar">
              <span class="grow"><b>托管中</b> · 机器人正在替你下棋</span>
              <button type="button" class="btn btn-primary btn-sm" style={{ minHeight: '40px' }} onClick={() => setSim({ autoBar: false })}>取消托管</button>
            </div>
          ) : null}
        </div>

        {simple ? simpleRow(0, true) : null}

        <div class="room-feed">
          <button type="button" class="feed-lines" onClick={() => onToast('点击：打开聊天')}>
            <span class="feed-line sys">第 1 局开始 · {simple ? '无禁手' : '索索夫-8'}</span>
            <span class="feed-line"><b style={{ color: 'var(--team-a)' }}>林小满（我）：</b>这手先摆花月试一下</span>
            <span class="feed-line"><b style={{ color: 'var(--team-b)' }}>林七：</b>好的，来！</span>
          </button>
        </div>

        <RoomSpecFloat
          specOpen={sim.specOpen}
          onToggle={(open) => interactive && setSim({ specOpen: open })}
          spectators={spectators}
          hostId="me"
          me="me"
          mutedIds={[]}
          isHost={true}
          onOpenMember={(s) => onToast(`点击观众：${s.nickname}`)}
        />

        <RoomBottomBar
          simple={simple}
          inGame={state === 'play'}
          items={slots.bar.filter((x) => x.id !== 'gap' && avail(x.id))}
          moreOpen={sim.barPanel === 'more'}
          onMore={(open) => interactive && setSim({ barPanel: open ? 'more' : 'none' })}
          specOpen={sim.specOpen}
          onSpec={() => interactive && setSim({ specOpen: !sim.specOpen })}
          specCount={spectators.length}
          resolveRuntime={resolveRuntime}
          dndIndexOf={canDnd && !simple ? (item) => slots.bar.indexOf(item) : undefined}
        />
      </div>
    </div>
  );
}

/**
 * 房间布局调试台。本地（localhost）直接用；线上要先登录 /manage 后台，没登录的玩家进不来。
 * 在这里改的只存在这台浏览器；点「发布」才存到服务器，所有玩家刷新后用新布局；「恢复默认」清掉已发布的布局。
 */
export function RoomDebugPage() {
  const [gate, setGate] = useState<{ site: SiteConfig; ok: boolean } | null>(null);
  useEffect(() => {
    const authed = isLocalDebugHost()
      ? Promise.resolve(true)
      : fetch('/api/manage/me').then((r) => r.json()).then((j: { authed?: boolean }) => !!j.authed).catch(() => false);
    void Promise.all([loadSite(), authed]).then(([site, ok]) => setGate({ site, ok }));
  }, []);
  if (!gate) return <div class="page" style={{ justifyContent: 'center', alignItems: 'center' }}><span class="muted">正在打开调试台…</span></div>;
  if (!gate.ok)
    return (
      <div class="page" style={{ justifyContent: 'center', alignItems: 'center', gap: '12px' }}>
        <span>房间布局调试台只给管理员用，请先登录后台。</span>
        <a class="btn btn-primary" href="/manage">去登录后台</a>
      </div>
    );
  return <RoomDebugEditor initialSite={gate.site} />;
}

function RoomDebugEditor({ initialSite }: { initialSite: SiteConfig }) {
  const site = useSite();
  /** ?mode=simple：编辑简易模式的房间布局（只改按钮，未发布的改动不存这台浏览器） */
  const [simple] = useState(() => new URLSearchParams(location.search).get('mode') === 'simple');
  /** 出厂布局：「查看/复制改动」按它对比 */
  const baseLayout = useMemo(() => (simple ? createDefaultSimpleLayout() : createDefaultRoomLayout(site.roomBar)), [site.roomBar, simple]);
  /** 线上已发布的布局（没发布过就是出厂布局） */
  const [published, setPublished] = useState(() => ({
    layout: simple ? simpleRoomLayout(initialSite.simple.roomLayout?.layout) : publishedRoomLayout(initialSite),
    opening: publishedOpeningLayout(initialSite),
    on: simple ? !!initialSite.simple.roomLayout : !!initialSite.roomLayout,
  }));
  const [busy, setBusy] = useState(false);
  const [layout, setLayout] = useState<RoomLayoutConfig>(() => cloneLayout(published.layout));
  const [openingLayout, setOpeningLayout] = useState<OpeningLayoutConfig>(() => JSON.parse(JSON.stringify(published.opening)) as OpeningLayoutConfig);
  const [undoStack, setUndoStack] = useState<RoomLayoutConfig[]>([]);
  const [curState, setCurState] = useState<BarState>('seat');
  const [mode, setMode] = useState<'single' | 'grid'>('single');
  const [vp, setVp] = useState<(typeof VIEWPORTS)[number]['key']>('390');
  const [skin, setSkin] = useState<SkinId>(() => (document.documentElement.dataset.skin as SkinId) || 'pine');
  const [applyToRoom, setApplyToRoom] = useState<boolean>(isApplyDebugLayoutEnabled);
  const [switches, setSwitches] = useState<Record<RoomSwitch, boolean>>(() => ({ resultByFinishedGame: roomSwitch('resultByFinishedGame'), teamColorMarks: roomSwitch('teamColorMarks'), chatOnlyWhenRoom: roomSwitch('chatOnlyWhenRoom'), nameBesideAvatar: roomSwitch('nameBesideAvatar') }));
  const [exportOpen, setExportOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [sim, setSimState] = useState<SimFlags>({
    teamPreset: '1v1',
    myReady: false,
    countdown: false,
    myTurn: true,
    last10: false,
    openingPanel: false,
    openingSplashPreview: false,
    dragOpening: true,
    voteOverlay: false,
    reqOverlay: false,
    autoBar: false,
    specOpen: false,
    barPanel: 'none',
    showAllActions: false,
    reviewMoveCount: 5,
  });

  const setSim = (patch: Partial<SimFlags>) => setSimState((old) => ({ ...old, ...patch }));

  useEffect(() => {
    document.title = '房间布局调试台 · 群弈五子棋';
  }, []);

  useEffect(() => {
    document.documentElement.dataset.skin = skin;
  }, [skin]);

  useEffect(() => {
    if (!simple) saveDebugRoomLayout(layout);
  }, [layout]);

  useEffect(() => {
    if (!simple) saveDebugOpeningLayout(openingLayout);
  }, [openingLayout]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 1800);
  };

  const commit = (next: RoomLayoutConfig) => {
    setUndoStack((old) => [cloneLayout(layout), ...old].slice(0, 25));
    setLayout(next);
  };

  /** 同一区域内拖动排序（DragSort 的 ≡ 把手） */
  const sortItem = (slot: SlotName, from: number, to: number) => {
    const next = cloneLayout(layout);
    const list = next[curState][slot];
    if (to < 0 || to >= list.length || from === to) return;
    const [x] = list.splice(from, 1);
    list.splice(to, 0, x!);
    commit(next);
  };

  /** 预览里拖放：放进某个区域（放在某个按钮上就插到它前面，否则放到最后） */
  const dropItem = (from: { slot: SlotName; index: number }, to: { slot: SlotName; index: number | null }) => {
    const next = cloneLayout(layout);
    const src = next[curState][from.slot];
    const [item] = src.splice(from.index, 1);
    if (!item) return;
    const dst = next[curState][to.slot];
    let at = to.index === null ? dst.length : to.index;
    if (from.slot === to.slot && to.index !== null && from.index < to.index) at -= 1;
    dst.splice(Math.max(0, Math.min(at, dst.length)), 0, item);
    commit(next);
  };

  const removeItem = (slot: SlotName, index: number) => {
    const next = cloneLayout(layout);
    next[curState][slot].splice(index, 1);
    commit(next);
  };

  const moveToSlot = (fromSlot: SlotName, index: number, toSlot: SlotName) => {
    if (fromSlot === toSlot) return;
    const next = cloneLayout(layout);
    const [item] = next[curState][fromSlot].splice(index, 1);
    if (!item) return;
    if (item.id !== 'gap') next[curState][toSlot] = next[curState][toSlot].filter((x) => x.id !== item.id);
    next[curState][toSlot].push(item);
    commit(next);
  };

  const toggleStyle = (slot: SlotName, index: number) => {
    const next = cloneLayout(layout);
    const item = next[curState][slot][index];
    if (!item) return;
    const nextStyle: ActionStyle = itemStyleOf(item) === 'big' ? 'icon' : 'big';
    item.style = nextStyle;
    commit(next);
  };

  const setTone = (slot: SlotName, index: number, tone: ActionTone) => {
    const next = cloneLayout(layout);
    const item = next[curState][slot][index];
    if (!item) return;
    item.tone = tone;
    commit(next);
  };

  const setLabel = (slot: SlotName, index: number, label: string) => {
    const next = cloneLayout(layout);
    const item = next[curState][slot][index];
    if (!item) return;
    item.label = label.trim() ? label : undefined;
    setLayout(next);
  };

  const addItem = (slot: SlotName, id: RoomActionId) => {
    const next = cloneLayout(layout);
    const curList = next[curState][slot];
    if (id !== 'gap' && curList.some((x) => x.id === id)) return;
    const meta = ROOM_ACTIONS[id];
    curList.push({ id, style: meta.defaultStyle, tone: meta.defaultTone });
    commit(next);
  };

  const resetCurrentState = () => {
    const next = cloneLayout(layout);
    next[curState] = cloneLayout(published.layout)[curState];
    commit(next);
    showToast(`「${ROOM_STATE_LABELS[curState]}」已回到线上版本`);
  };

  /** 放弃这台浏览器里没发布的改动，回到线上版本 */
  const resetAll = () => {
    if (!simple) clearDebugRoomLayout();
    commit(cloneLayout(published.layout));
    setOpeningLayout(JSON.parse(JSON.stringify(published.opening)) as OpeningLayoutConfig);
    showToast('已回到线上版本');
  };

  const postLayout = async (body: { layout: RoomLayoutConfig | null; opening?: OpeningLayoutConfig }): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await fetch('/api/manage/room-layout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(simple ? { ...body, simple: true } : body) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        showToast(r.status === 401 ? '请先登录后台（/manage）再发布' : j.error || `发布失败（${r.status}）`);
        return false;
      }
      invalidateSite();
      return true;
    } catch {
      showToast('连不上服务器，没发布');
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** 发布：存到服务器，所有玩家刷新后用这个布局 */
  const publish = async () => {
    if (!(await postLayout({ layout, opening: openingLayout }))) return;
    setPublished({ layout: cloneLayout(layout), opening: JSON.parse(JSON.stringify(openingLayout)) as OpeningLayoutConfig, on: true });
    showToast('已发布，玩家刷新后生效');
  };

  /** 恢复默认：清掉已发布的布局，线上和这里都回到出厂布局 */
  const restoreDefault = async () => {
    if (!window.confirm(`线上${simple ? '简易模式的' : ''}房间布局恢复成出厂默认？所有玩家刷新后生效。`)) return;
    if (!(await postLayout({ layout: null }))) return;
    if (!simple) clearDebugRoomLayout();
    setPublished({ layout: cloneLayout(baseLayout), opening: defaultOpeningLayout(), on: false });
    commit(cloneLayout(baseLayout));
    setOpeningLayout(defaultOpeningLayout());
    showToast('已恢复默认，玩家刷新后生效');
  };
  const dirty = JSON.stringify(layout) !== JSON.stringify(published.layout) || JSON.stringify(openingLayout) !== JSON.stringify(published.opening);

  const toggleApplyRoom = (on: boolean) => {
    setApplyToRoom(on);
    setApplyDebugLayoutEnabled(on);
    showToast(on ? '已开启：这台浏览器进真实房间会用这里还没发布的布局' : '已关闭：这台浏览器进房间用线上布局');
  };

  const curViewport = VIEWPORTS.find((v) => v.key === vp) ?? VIEWPORTS[1];
  const curSlots = layout[curState];
  const usedInState = new Set(SLOT_ORDER.flatMap((s) => curSlots[s].map((x) => x.id)));
  const addableIds = ALL_ACTION_IDS.filter(
    (id) => id !== 'share' && id !== 'settings' && (id === 'gap' || (!usedInState.has(id) && (sim.showAllActions || ROOM_ACTIONS[id].states.includes(curState)))),
  );
  const diffLines = useMemo(() => summarizeLayoutDiff(baseLayout, layout, openingLayout), [baseLayout, layout, openingLayout]);
  const exportText = useMemo(() => {
    const summary = diffLines.length ? diffLines.join('\n') : '（当前与默认布局完全一致，无修改）';
    return `${summary}\n\n--- JSON ---\n${JSON.stringify({ layout, opening: openingLayout }, null, 2)}`;
  }, [diffLines, layout, openingLayout]);

  return (
    <div class="dbg-wrap">
      <header class="dbg-head glass">
        <a class="btn btn-sm" href={`/manage?p=${simple ? 'simple' : 'full'}`}>‹ 回后台</a>
        <h1>房间布局调试台{simple ? ' · 简易模式' : ''}</h1>
        <a class="btn btn-sm" href={simple ? '/debug/room' : '/debug/room?mode=simple'}>{simple ? '改完整模式布局' : '改简易模式布局'}</a>
        <div class="dbg-chips">
          <button type="button" class={`dbg-chip${mode === 'single' ? ' on' : ''}`} onClick={() => setMode('single')}>单屏精调</button>
          <button type="button" class={`dbg-chip${mode === 'grid' ? ' on' : ''}`} onClick={() => setMode('grid')}>6 状态全览</button>
        </div>
        {mode === 'single' ? (
          <div class="dbg-chips">
            {VIEWPORTS.map((v) => (
              <button key={v.key} type="button" class={`dbg-chip${vp === v.key ? ' on' : ''}`} onClick={() => setVp(v.key)}>
                {v.label}
              </button>
            ))}
          </div>
        ) : null}
        <select class="dbg-sel" aria-label="棋盘主题" value={skin} onChange={(e) => setSkin((e.currentTarget as HTMLSelectElement).value as SkinId)}>
          <option value="pine">主题：松木</option>
          <option value="jade">主题：翡翠</option>
          <option value="sunset">主题：夕阳</option>
          <option value="midnight">主题：子夜</option>
        </select>
        {(Object.keys(ROOM_SWITCHES) as RoomSwitch[]).map((k) => (
          <label key={k} class="row small" style={{ gap: '4px', cursor: 'pointer' }}>
            <input type="checkbox" checked={switches[k]} onChange={(e) => {
              const on = (e.currentTarget as HTMLInputElement).checked;
              setRoomSwitch(k, on);
              setSwitches((old) => ({ ...old, [k]: on }));
            }} />
            <span>{ROOM_SWITCHES[k].label}</span>
          </label>
        ))}
        {simple ? (
          <span class="small muted" style={{ marginLeft: 'auto' }}>简易布局发布后才生效</span>
        ) : (
          <label class="row small" style={{ gap: '6px', marginLeft: 'auto', cursor: 'pointer' }}>
            <input type="checkbox" checked={applyToRoom} onChange={(e) => toggleApplyRoom((e.currentTarget as HTMLInputElement).checked)} />
            <span>在我这台浏览器的真实房间里先试用</span>
          </label>
        )}
        <button type="button" class="btn btn-sm" disabled={undoStack.length === 0} onClick={() => {
          const [prev, ...rest] = undoStack;
          if (prev) { setLayout(prev); setUndoStack(rest); }
        }}>
          撤销 ({undoStack.length})
        </button>
        <button type="button" class="btn btn-sm" onClick={resetCurrentState}>当前状态回到线上</button>
        <button type="button" class="btn btn-sm" disabled={!dirty} onClick={resetAll}>放弃未发布的改动</button>
        <span class="tiny muted">线上：{published.on ? '已发布的布局' : '出厂默认'}{dirty ? ' · 这里有未发布的改动' : ''}</span>
        <button type="button" class="btn btn-sm btn-primary" disabled={busy || !dirty} onClick={() => void publish()}>发布</button>
        <button type="button" class="btn btn-sm" disabled={busy || !published.on} onClick={() => void restoreDefault()}>恢复默认</button>
        <button type="button" class="btn btn-sm btn-primary" onClick={() => setExportOpen(true)}>
          查看/复制改动{diffLines.length ? ` (${diffLines.filter((l) => l.startsWith('【')).length})` : ''}
        </button>
      </header>

      {mode === 'grid' ? (
        <div class="dbg-grid">
          {ROOM_STATE_ORDER.map((st) => (
            <div key={st} class="dbg-grid-card">
              <div class="dbg-grid-head">
                <b>{ROOM_STATE_LABELS[st]}</b>
                <button type="button" class="btn btn-sm btn-primary" onClick={() => { setCurState(st); setMode('single'); }}>
                  编辑此状态
                </button>
              </div>
              <RoomPreviewFrame simple={simple}
                state={st}
                setState={setCurState}
                layout={layout}
                openingLayout={openingLayout}
                onChangeOpening={setOpeningLayout}
                sim={sim}
                setSim={setSim}
                width={375}
                height={700}
                interactive={false}
                onToast={showToast}
              />
            </div>
          ))}
        </div>
      ) : (
        <div class="dbg-body">
          <aside class="dbg-panel glass">
            <div class="dbg-sec">
              <div class="dbg-sec-title">1. 切换要调的状态</div>
              <div class="dbg-chips">
                {ROOM_STATE_ORDER.map((st) => (
                  <button key={st} type="button" class={`dbg-chip${curState === st ? ' on' : ''}`} onClick={() => setCurState(st)}>
                    {ROOM_STATE_LABELS[st]}
                  </button>
                ))}
              </div>
            </div>

            <div class="dbg-sec">
              <div class="dbg-sec-title">2. 模拟场景条件（只影响预览画面）</div>
              <div class="dbg-chips">
                {(['1v1', '2v2', '4v2'] as TeamPreset[]).map((p) => (
                  <button key={p} type="button" class={`dbg-chip${sim.teamPreset === p ? ' on' : ''}`} onClick={() => setSim({ teamPreset: p })}>{p}</button>
                ))}
                <button type="button" class={`dbg-chip${sim.specOpen ? ' on' : ''}`} onClick={() => setSim({ specOpen: !sim.specOpen })}>观战展开</button>
                <button type="button" class={`dbg-chip${sim.voteOverlay ? ' on' : ''}`} onClick={() => setSim({ voteOverlay: !sim.voteOverlay })}>改规则投票</button>
                {simple ? <button type="button" class={`dbg-chip${sim.barPanel === 'more' ? ' on' : ''}`} onClick={() => setSim({ barPanel: sim.barPanel === 'more' ? 'none' : 'more' })}>底栏「⋯」展开</button> : null}
                {curState === 'seat' || curState === 'seatReview' ? (
                  <>
                    <button type="button" class={`dbg-chip${sim.myReady ? ' on' : ''}`} onClick={() => setSim({ myReady: !sim.myReady })}>我已准备</button>
                    <button type="button" class={`dbg-chip${sim.countdown ? ' on' : ''}`} onClick={() => setSim({ countdown: !sim.countdown })}>3秒倒计时</button>
                  </>
                ) : null}
                {curState === 'seatReview' || curState === 'watchReview' ? (
                  <div class="dbg-range-row" style={{ width: '100%' }}>
                    <span>复盘手数</span>
                    <input type="range" min={0} max={SAMPLE_MOVES.length} step={1} value={sim.reviewMoveCount} onInput={(e) => setSim({ reviewMoveCount: Number((e.currentTarget as HTMLInputElement).value) })} />
                    <span class="num">{sim.reviewMoveCount} 手</span>
                  </div>
                ) : null}
                {curState === 'play' || curState === 'watch' ? (
                  <>
                    <button type="button" class={`dbg-chip${sim.myTurn ? ' on' : ''}`} onClick={() => setSim({ myTurn: !sim.myTurn })}>轮到我</button>
                    <button type="button" class={`dbg-chip${sim.last10 ? ' on' : ''}`} onClick={() => setSim({ last10: !sim.last10 })}>最后10秒</button>
                    <button type="button" class={`dbg-chip${sim.openingPanel ? ' on' : ''}`} onClick={() => setSim({ openingPanel: !sim.openingPanel })}>开局打点面板</button>
                    <button type="button" class={`dbg-chip${sim.reqOverlay ? ' on' : ''}`} onClick={() => setSim({ reqOverlay: !sim.reqOverlay })}>悔棋请求框</button>
                    <button type="button" class={`dbg-chip${sim.autoBar ? ' on' : ''}`} onClick={() => setSim({ autoBar: !sim.autoBar })}>托管条</button>
                  </>
                ) : null}
              </div>
            </div>

            {simple ? null : <>
            <div class="dbg-sec">
              <div class="dbg-sec-title">
                <span>3. 开局名称、大号读秒的位置/大小</span>
                <button type="button" class="dbg-mini" onClick={() => setOpeningLayout(defaultOpeningLayout())}>重置</button>
              </div>
              <div class="dbg-chips">
                <button type="button" class={`dbg-chip${sim.openingSplashPreview ? ' on' : ''}`} onClick={() => setSim({ openingSplashPreview: !sim.openingSplashPreview })}>显示开局名大图</button>
                <button type="button" class={`dbg-chip${sim.dragOpening ? ' on' : ''}`} onClick={() => setSim({ dragOpening: !sim.dragOpening })}>允许拖拽定位</button>
              </div>
              <div class="dbg-slot">
                <span class="tiny bold">开局名大图（正常对局第 3 手弹出；复盘只显示角标）</span>
                <div class="dbg-range-row"><span>X</span><input type="range" min={0} max={100} step={0.5} value={openingLayout.splash.x} onInput={(e) => setOpeningLayout({ ...openingLayout, splash: { ...openingLayout.splash, x: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.splash.x}%</span></div>
                <div class="dbg-range-row"><span>Y</span><input type="range" min={0} max={112} step={0.5} value={openingLayout.splash.y} onInput={(e) => setOpeningLayout({ ...openingLayout, splash: { ...openingLayout.splash, y: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.splash.y}%</span></div>
                <div class="dbg-range-row"><span>大小</span><input type="range" min={0.4} max={1.6} step={0.02} value={openingLayout.splash.scale} onInput={(e) => setOpeningLayout({ ...openingLayout, splash: { ...openingLayout.splash, scale: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.splash.scale}×</span></div>
              </div>
              <div class="dbg-slot">
                <span class="tiny bold">缩小角标（左边缘位置、模板与边框大小）</span>
                <div class="dbg-range-row"><span>X</span><input type="range" min={0} max={100} step={0.5} value={openingLayout.badge.x} onInput={(e) => setOpeningLayout({ ...openingLayout, badge: { ...openingLayout.badge, x: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.badge.x}%</span></div>
                <div class="dbg-range-row"><span>Y</span><input type="range" min={0} max={110} step={0.5} value={openingLayout.badge.y} onInput={(e) => setOpeningLayout({ ...openingLayout, badge: { ...openingLayout.badge, y: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.badge.y}%</span></div>
                <div class="dbg-range-row"><span>大小</span><input type="range" min={0.6} max={2} step={0.05} value={openingLayout.badge.scale} onInput={(e) => setOpeningLayout({ ...openingLayout, badge: { ...openingLayout.badge, scale: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.badge.scale}×</span></div>
                <div class="dbg-range-row">
                  <span>文案</span>
                  <input class="dbg-sel" style={{ flex: 1 }} type="text" value={openingLayout.badgeFormat ?? '{opening} · {variant} · {point}'} onInput={(e) => setOpeningLayout({ ...openingLayout, badgeFormat: (e.currentTarget as HTMLInputElement).value })} />
                </div>
                <div class="dbg-range-row"><span>字号</span><input type="range" min={9} max={15} step={0.5} value={openingLayout.badgeFont ?? 10.5} onInput={(e) => setOpeningLayout({ ...openingLayout, badgeFont: Number((e.currentTarget as HTMLInputElement).value) })} /><span class="num">{openingLayout.badgeFont ?? 10.5}px</span></div>
                <div class="dbg-range-row"><span>横边距</span><input type="range" min={2} max={16} step={1} value={openingLayout.badgePadX ?? 7} onInput={(e) => setOpeningLayout({ ...openingLayout, badgePadX: Number((e.currentTarget as HTMLInputElement).value) })} /><span class="num">{openingLayout.badgePadX ?? 7}px</span></div>
                <div class="dbg-range-row"><span>纵边距</span><input type="range" min={0} max={8} step={1} value={openingLayout.badgePadY ?? 2} onInput={(e) => setOpeningLayout({ ...openingLayout, badgePadY: Number((e.currentTarget as HTMLInputElement).value) })} /><span class="num">{openingLayout.badgePadY ?? 2}px</span></div>
              </div>
              <div class="dbg-slot">
                <span class="tiny bold">清空 / 确定悬浮按钮（相对棋盘）</span>
                <div class="dbg-range-row"><span>X</span><input type="range" min={15} max={85} step={1} value={openingLayout.openingBtns?.x ?? 50} onInput={(e) => setOpeningLayout({ ...openingLayout, openingBtns: { x: Number((e.currentTarget as HTMLInputElement).value), y: openingLayout.openingBtns?.y ?? 88, scale: openingLayout.openingBtns?.scale ?? 1 } })} /><span class="num">{openingLayout.openingBtns?.x ?? 50}%</span></div>
                <div class="dbg-range-row"><span>Y</span><input type="range" min={15} max={96} step={1} value={openingLayout.openingBtns?.y ?? 88} onInput={(e) => setOpeningLayout({ ...openingLayout, openingBtns: { x: openingLayout.openingBtns?.x ?? 50, y: Number((e.currentTarget as HTMLInputElement).value), scale: openingLayout.openingBtns?.scale ?? 1 } })} /><span class="num">{openingLayout.openingBtns?.y ?? 88}%</span></div>
                <div class="dbg-range-row"><span>大小</span><input type="range" min={0.7} max={1.5} step={0.04} value={openingLayout.openingBtns?.scale ?? 1} onInput={(e) => setOpeningLayout({ ...openingLayout, openingBtns: { x: openingLayout.openingBtns?.x ?? 50, y: openingLayout.openingBtns?.y ?? 88, scale: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.openingBtns?.scale ?? 1}×</span></div>
              </div>
              <div class="dbg-slot">
                <span class="tiny bold">交换 / 不交换悬浮按钮（相对棋盘）</span>
                <div class="dbg-range-row"><span>X</span><input type="range" min={15} max={85} step={1} value={openingLayout.swap?.x ?? 50} onInput={(e) => setOpeningLayout({ ...openingLayout, swap: { x: Number((e.currentTarget as HTMLInputElement).value), y: openingLayout.swap?.y ?? 84, scale: openingLayout.swap?.scale ?? 1.08 } })} /><span class="num">{openingLayout.swap?.x ?? 50}%</span></div>
                <div class="dbg-range-row"><span>Y</span><input type="range" min={15} max={96} step={1} value={openingLayout.swap?.y ?? 84} onInput={(e) => setOpeningLayout({ ...openingLayout, swap: { x: openingLayout.swap?.x ?? 50, y: Number((e.currentTarget as HTMLInputElement).value), scale: openingLayout.swap?.scale ?? 1.08 } })} /><span class="num">{openingLayout.swap?.y ?? 84}%</span></div>
                <div class="dbg-range-row"><span>大小</span><input type="range" min={0.7} max={1.5} step={0.04} value={openingLayout.swap?.scale ?? 1.08} onInput={(e) => setOpeningLayout({ ...openingLayout, swap: { x: openingLayout.swap?.x ?? 50, y: openingLayout.swap?.y ?? 84, scale: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.swap?.scale ?? 1.08}×</span></div>
              </div>
              <div class="dbg-slot">
                <span class="tiny bold">添加 AI 机器人按钮（相对队伍框）</span>
                <div class="dbg-range-row"><span>X</span><input type="range" min={50} max={100} step={1} value={openingLayout.aiBtn?.x ?? 96} onInput={(e) => setOpeningLayout({ ...openingLayout, aiBtn: { x: Number((e.currentTarget as HTMLInputElement).value), y: openingLayout.aiBtn?.y ?? 10, scale: openingLayout.aiBtn?.scale ?? 1 } })} /><span class="num">{openingLayout.aiBtn?.x ?? 96}%</span></div>
                <div class="dbg-range-row"><span>Y</span><input type="range" min={-20} max={40} step={1} value={openingLayout.aiBtn?.y ?? 10} onInput={(e) => setOpeningLayout({ ...openingLayout, aiBtn: { x: openingLayout.aiBtn?.x ?? 96, y: Number((e.currentTarget as HTMLInputElement).value), scale: openingLayout.aiBtn?.scale ?? 1 } })} /><span class="num">{openingLayout.aiBtn?.y ?? 10}%</span></div>
                <div class="dbg-range-row"><span>大小</span><input type="range" min={0.7} max={1.4} step={0.05} value={openingLayout.aiBtn?.scale ?? 1} onInput={(e) => setOpeningLayout({ ...openingLayout, aiBtn: { x: openingLayout.aiBtn?.x ?? 96, y: openingLayout.aiBtn?.y ?? 10, scale: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.aiBtn?.scale ?? 1}×</span></div>
              </div>
              <div class="dbg-slot">
                <span class="tiny bold">读秒倒计时音效（点选立即试听并保存到本机）</span>
                <div class="dbg-chips">
                  {TICK_SOUND_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      class={`dbg-chip${getTickSound() === opt.id ? ' on' : ''}`}
                      onClick={() => {
                        setTickSound(opt.id as TickSoundId);
                        playCountdownTick(false, opt.id);
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div class="dbg-slot">
                <span class="tiny bold">最后 10 秒大号读秒（相对行动方队伍框；到「对局中」打开「最后10秒」可直接拖）</span>
                <div class="dbg-range-row"><span>X</span><input type="range" min={-20} max={120} step={0.5} value={openingLayout.countdown.x} onInput={(e) => setOpeningLayout({ ...openingLayout, countdown: { ...openingLayout.countdown, x: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.countdown.x}%</span></div>
                <div class="dbg-range-row"><span>Y</span><input type="range" min={-60} max={160} step={0.5} value={openingLayout.countdown.y} onInput={(e) => setOpeningLayout({ ...openingLayout, countdown: { ...openingLayout.countdown, y: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.countdown.y}%</span></div>
                <div class="dbg-range-row"><span>大小</span><input type="range" min={0.3} max={2.5} step={0.05} value={openingLayout.countdown.scale} onInput={(e) => setOpeningLayout({ ...openingLayout, countdown: { ...openingLayout.countdown, scale: Number((e.currentTarget as HTMLInputElement).value) } })} /><span class="num">{openingLayout.countdown.scale}×</span></div>
              </div>
            </div>
            </>}

            <div class="dbg-sec">
              <span class="tiny muted">右边预览里的按钮可以直接拖到别的区域。「空位」用来占格子（棋盘下默认 4 格：左 1、左 2、右 1、右 2）。</span>
              <div class="dbg-sec-title">
                <span>{simple ? 3 : 4}. 编辑各区域按钮与文字（{ROOM_STATE_LABELS[curState]}）</span>
                <label class="row" style={{ gap: '4px', fontWeight: 400, cursor: 'pointer' }}>
                  <input type="checkbox" checked={sim.showAllActions} onChange={(e) => setSim({ showAllActions: (e.currentTarget as HTMLInputElement).checked })} />
                  <span>显示全部按钮</span>
                </label>
              </div>
              {slotsOf(simple).map((slot) => {
                const list = curSlots[slot];
                return (
                  <div key={slot} class="dbg-slot">
                    <div class="dbg-sec-title">
                      <span>{SLOT_LABELS[slot]}（{list.length}）</span>
                    </div>
                    <div class="dbg-items">
                      {list.length === 0 ? <span class="tiny muted">暂无按钮，可从下方添加或从别的区挪过来</span> : null}
                      {list.map((item, i) => (
                        <div key={`${item.id}${i}`} class="dbg-item" data-sort-row>
                          <DragHandle index={i} label={ROOM_ACTIONS[item.id].name} onMove={(from, to) => sortItem(slot, from, to)} />
                          <span class="dbg-item-name">{ROOM_ACTIONS[item.id].name}</span>
                          <input
                            class="dbg-label-input"
                            aria-label="自定义文字"
                            maxLength={12}
                            placeholder={ROOM_ACTIONS[item.id].name}
                            value={item.label ?? ''}
                            onInput={(e) => setLabel(slot, i, (e.currentTarget as HTMLInputElement).value)}
                          />
                          <button type="button" class="dbg-mini" title="切换大按钮/图标" onClick={() => toggleStyle(slot, i)}>
                            {itemStyleOf(item) === 'big' ? '大按钮' : '图标'}
                          </button>
                          <select
                            class="dbg-sel"
                            aria-label="色调"
                            value={itemToneOf(item)}
                            onChange={(e) => setTone(slot, i, (e.currentTarget as HTMLSelectElement).value as ActionTone)}
                          >
                            {TONES.map((t) => (
                              <option key={t} value={t}>{TONE_LABELS[t]}</option>
                            ))}
                          </select>
                          <select
                            class="dbg-sel"
                            aria-label="挪到区域"
                            value={slot}
                            onChange={(e) => moveToSlot(slot, i, (e.currentTarget as HTMLSelectElement).value as SlotName)}
                          >
                            {slotsOf(simple).map((s) => (
                              <option key={s} value={s}>{SLOT_LABELS[s]}</option>
                            ))}
                          </select>
                          <button type="button" class="dbg-mini del" title="移除" onClick={() => removeItem(slot, i)}>×</button>
                        </div>
                      ))}
                    </div>
                    {addableIds.length ? (
                      <div class="dbg-add-row">
                        <span class="tiny muted">＋添加到{SLOT_LABELS[slot]}：</span>
                        {addableIds.map((id) => (
                          <button key={id} type="button" class="dbg-add-btn" onClick={() => addItem(slot, id)}>
                            +{ROOM_ACTIONS[id].name}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </aside>

          <main class="dbg-stage">
            <RoomPreviewFrame simple={simple}
              state={curState}
              setState={setCurState}
              layout={layout}
              openingLayout={openingLayout}
              onChangeOpening={setOpeningLayout}
              sim={sim}
              setSim={setSim}
              width={curViewport.w}
              height={curViewport.h}
              interactive={true}
              onToast={showToast}
              onDropItem={dropItem}
            />
          </main>
        </div>
      )}

      {exportOpen ? (
        <div class="overlay" onClick={() => setExportOpen(false)}>
          <div class="dialog" style={{ width: 'min(640px, 95vw)', maxHeight: '90vh', overflowY: 'auto', textAlign: 'left', gap: '12px' }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="布局修改摘要与双向代码调节">
            <div class="row" style={{ justifyContent: 'space-between' }}>
              <b>布局修改摘要与双向代码调节</b>
              <button type="button" class="btn btn-sm" onClick={() => setExportOpen(false)}>关闭</button>
            </div>
            {simple ? null : <SwipeHintTwoWayEditor onToast={showToast} />}
            <span class="tiny muted">下面会自动列出和出厂默认不一样的地方；你满意后把这段发给我，我就直接落盘到正式代码。</span>
            <pre class="dbg-pre">{exportText}</pre>
            <div class="row" style={{ justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(exportText);
                  showToast('已复制到剪贴板');
                }}
              >
                复制摘要与 JSON
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? <div class="toast" role="status">{toast}</div> : null}
    </div>
  );
}

interface SwipeHintCfg {
  x: number;
  y: number;
  scale: number;
}

const DEFAULT_SWIPE_HINT: SwipeHintCfg = { x: 0, y: 0, scale: 1 };

function loadSwipeHintCfg(): SwipeHintCfg {
  try {
    const raw = JSON.parse(localStorage.getItem('renju_swipe_hint_style') ?? 'null') as Partial<SwipeHintCfg> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_SWIPE_HINT;
    return {
      x: Number.isFinite(raw.x) ? Math.max(-160, Math.min(160, Math.round(raw.x!))) : 0,
      y: Number.isFinite(raw.y) ? Math.max(-160, Math.min(160, Math.round(raw.y!))) : 0,
      scale: Number.isFinite(raw.scale) ? Math.max(0.4, Math.min(2.0, Math.round(raw.scale! * 100) / 100)) : 1,
    };
  } catch {
    return DEFAULT_SWIPE_HINT;
  }
}

function formatSwipeHintCss(c: SwipeHintCfg): string {
  return `.b-swipe-hint {\n  --swipe-hint-x: ${c.x}px;\n  --swipe-hint-y: ${c.y}px;\n  --swipe-hint-scale: ${c.scale};\n}`;
}

function parseSwipeHintCss(text: string, fallback: SwipeHintCfg): SwipeHintCfg {
  const mx = /--swipe-hint-x\s*:\s*(-?\d+(?:\.\d+)?)\s*px/i.exec(text);
  const my = /--swipe-hint-y\s*:\s*(-?\d+(?:\.\d+)?)\s*px/i.exec(text);
  const ms = /--swipe-hint-scale\s*:\s*(\d+(?:\.\d+)?)/i.exec(text);
  return {
    x: mx ? Math.max(-160, Math.min(160, Math.round(Number(mx[1])))) : fallback.x,
    y: my ? Math.max(-160, Math.min(160, Math.round(Number(my[1])))) : fallback.y,
    scale: ms ? Math.max(0.4, Math.min(2.0, Math.round(Number(ms[1]) * 100) / 100)) : fallback.scale,
  };
}

/** 双向绑定交互布局调节器：拖拽/滑块实时生成 CSS 代码，改代码反向同步画布并写入 localStorage */
function SwipeHintTwoWayEditor({ onToast }: { onToast: (msg: string) => void }) {
  const [cfg, setCfg] = useState<SwipeHintCfg>(loadSwipeHintCfg);
  const [code, setCode] = useState<string>(() => formatSwipeHintCss(loadSwipeHintCfg()));
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const applyCfg = (next: SwipeHintCfg, syncCode = true) => {
    setCfg(next);
    if (syncCode) setCode(formatSwipeHintCss(next));
    try {
      localStorage.setItem('renju_swipe_hint_style', JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: '10px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div class="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <b style={{ fontSize: '13px' }}>右滑提示 · 拖拽 &amp; 代码双向调节</b>
        <div class="row" style={{ gap: '6px' }}>
          <button
            type="button"
            class="btn btn-sm"
            onClick={() => {
              applyCfg(DEFAULT_SWIPE_HINT);
              onToast('已恢复默认位置与大小');
            }}
          >
            恢复默认
          </button>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            onClick={() => {
              void navigator.clipboard?.writeText(code);
              onToast('已复制 CSS 代码');
            }}
          >
            复制 CSS
          </button>
        </div>
      </div>

      {/* 可拖拽预览画布 */}
      <div
        style={{
          position: 'relative',
          height: '170px',
          borderRadius: '8px',
          background: 'repeating-linear-gradient(45deg, rgba(160,120,70,0.08) 0 10px, rgba(160,120,70,0.03) 10px 20px)',
          border: '1px dashed var(--line)',
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
          touchAction: 'none',
          cursor: 'grab',
        }}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          dragRef.current = { startX: e.clientX, startY: e.clientY, origX: cfg.x, origY: cfg.y };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d) return;
          applyCfg({
            ...cfg,
            x: Math.max(-160, Math.min(160, Math.round(d.origX + (e.clientX - d.startX)))),
            y: Math.max(-160, Math.min(160, Math.round(d.origY + (e.clientY - d.startY)))),
          });
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
      >
        <div
          class="b-swipe-hint"
          style={{
            ['--swipe-hint-x' as string]: `${cfg.x}px`,
            ['--swipe-hint-y' as string]: `${cfg.y}px`,
            ['--swipe-hint-scale' as string]: String(cfg.scale),
          }}
        >
          <svg class="swipe-hand-arrow" viewBox="0 0 88 24" fill="none">
            <path d="M8 17C26 9 50 7 71 9.5L65 3.5L83 11.5L64.5 19L69 13.2C50 11.8 29 13.5 8 17Z" fill="#ffd84d" stroke="#3b2614" stroke-width="2.1" stroke-linejoin="round" />
            <path d="M22 12.6C35 9.8 49 9.5 63 10.6" stroke="#fff7c2" stroke-width="1.6" stroke-linecap="round" />
            <path d="M77 3.5l3-2.2M82 6.5l3.5-.5" stroke="#fff" stroke-width="1.7" stroke-linecap="round" />
          </svg>
          <span class="swipe-txt">
            <span class="swipe-go">右滑</span>
            <span class="swipe-mid">查看棋盘/</span>
            <em class="swipe-em">摆棋</em>
          </span>
        </div>
        <span class="tiny muted" style={{ position: 'absolute', bottom: '4px', right: '8px', pointerEvents: 'none' }}>
          拖动调整位置 · 实时同步代码
        </span>
      </div>

      {/* 滑块控制 */}
      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 48px', gap: '6px 10px', alignItems: 'center', fontSize: '12px' }}>
        <span>X 偏移</span>
        <input type="range" min={-160} max={160} value={cfg.x} onInput={(e) => applyCfg({ ...cfg, x: Number((e.currentTarget as HTMLInputElement).value) })} />
        <span class="num">{cfg.x}px</span>
        <span>Y 偏移</span>
        <input type="range" min={-160} max={160} value={cfg.y} onInput={(e) => applyCfg({ ...cfg, y: Number((e.currentTarget as HTMLInputElement).value) })} />
        <span class="num">{cfg.y}px</span>
        <span>缩放</span>
        <input type="range" min={0.4} max={2.0} step={0.05} value={cfg.scale} onInput={(e) => applyCfg({ ...cfg, scale: Math.round(Number((e.currentTarget as HTMLInputElement).value) * 100) / 100 })} />
        <span class="num">{cfg.scale}×</span>
      </div>

      {/* 双向绑定 CSS 代码编辑框 */}
      <textarea
        class="dbg-pre"
        rows={5}
        style={{ width: '100%', boxSizing: 'border-box', fontFamily: 'monospace', fontSize: '12px', resize: 'vertical' }}
        value={code}
        onInput={(e) => {
          const nextText = (e.currentTarget as HTMLTextAreaElement).value;
          setCode(nextText);
          const parsed = parseSwipeHintCss(nextText, cfg);
          applyCfg(parsed, false);
        }}
      />
    </div>
  );
}
