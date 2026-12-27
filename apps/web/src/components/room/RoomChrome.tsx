import type { ComponentChildren } from 'preact';
import type { RefObject } from 'preact';
import { avatarImage, type SeatView, type TeamId } from '@renju/core';
import { AvatarCircle } from '../Profile.tsx';
import { GearIcon } from '../Settings.tsx';
import {
  ROOM_ACTIONS,
  itemLabelOf,
  itemStyleOf,
  itemToneOf,
  type RoomActionId,
  type SlotItem,
  type SlotName,
} from './roomLayout.ts';

export const ROOM_ICONS = {
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.4A8 8 0 1 1 21 12z"/>',
  hist: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4M9 14v.2M15 14v.2"/>',
  ready: '<path d="M5 12l5 5 9-10"/>',
  stand: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
  sit: '<path d="M12 5v14M5 12h14"/>',
  view: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  unreview: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  bwd: '<path d="M15 6l-6 6 6 6"/>',
  fwd: '<path d="M9 6l6 6-6 6"/>',
  rules: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  resign: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  draw: '<path d="M8 12h8M4 9v6M20 9v6"/>',
} as const;

export function RoomSvgIcon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: d }} />;
}

export function actionIcon(id: RoomActionId): ComponentChildren {
  if (id === 'settings') return <GearIcon />;
  if (id === 'guide') return <span class="bp-q" aria-hidden="true">?</span>;
  const map: Partial<Record<RoomActionId, string>> = {
    chat: ROOM_ICONS.chat,
    hist: ROOM_ICONS.hist,
    auto: ROOM_ICONS.bot,
    reset: ROOM_ICONS.hist,
    share: ROOM_ICONS.share,
    ready: ROOM_ICONS.ready,
    stand: ROOM_ICONS.stand,
    join0: ROOM_ICONS.sit,
    join1: ROOM_ICONS.sit,
    join: ROOM_ICONS.sit,
    view: ROOM_ICONS.view,
    unreview: ROOM_ICONS.unreview,
    bwd: ROOM_ICONS.bwd,
    fwd: ROOM_ICONS.fwd,
    rules: ROOM_ICONS.rules,
    undo: ROOM_ICONS.undo,
    resign: ROOM_ICONS.resign,
    draw: ROOM_ICONS.draw,
  };
  const d = map[id];
  return d ? <RoomSvgIcon d={d} /> : <span class="bp-q" aria-hidden="true">{ROOM_ACTIONS[id].name.slice(0, 1)}</span>;
}

export interface ActionRuntime {
  label?: string;
  disabled?: boolean;
  active?: boolean;
  unread?: number;
  ariaLabel?: string;
  tone?: 'dark' | 'light' | 'go' | 'cancel' | 'warn';
  onClick: (e: MouseEvent) => void;
}

export function RoomActionButton({
  item,
  slot,
  rt,
  dnd,
}: {
  item: SlotItem;
  slot: 'ruleLeft' | 'ruleRight' | 'card' | 'under';
  rt: ActionRuntime;
  /** 只在 /debug/room 里传：按钮可拖到别的区域（slot 是布局里的区域，index 是它在该区域列表里的位置） */
  dnd?: { slot: SlotName; index: number };
}) {
  const id = item.id;
  const dndAttrs = dnd ? { draggable: true, 'data-dnd-slot': dnd.slot, 'data-dnd-index': String(dnd.index) } : {};
  // 空位：只占一个格子，不显示
  if (id === 'gap') return <span class="act-gap" aria-hidden="true" {...dndAttrs} />;
  const meta = ROOM_ACTIONS[id];
  const label = rt.label ?? itemLabelOf(item);
  const style = itemStyleOf(item);
  const tone = rt.tone ?? itemToneOf(item);
  const guide = meta.guide;
  const unread = id === 'chat' ? rt.unread ?? 0 : 0;

  const isRule = slot === 'ruleLeft' || slot === 'ruleRight';
  if (style === 'icon') {
    return (
      <button
        {...dndAttrs}
        type="button"
        class={`rc-btn rc-ic${isRule ? ' rule-slot-btn' : ''}${rt.active ? ' on' : ''}`}
        data-guide={id === 'ready' ? 'ready' : guide}
        disabled={rt.disabled}
        aria-label={rt.ariaLabel ?? label}
        onClick={rt.onClick}
      >
        {actionIcon(id)}
        <span>{label}</span>
        {unread ? <span class="unread num" aria-hidden="true">{unread > 99 ? '99+' : unread}</span> : null}
      </button>
    );
  }
  return (
    <button
      {...dndAttrs}
      type="button"
      class={`rc-btn${isRule ? ' rule-slot-btn' : ''}${tone === 'light' ? '' : ` ${tone}`}`}
      data-guide={id === 'ready' ? 'ready' : guide}
      disabled={rt.disabled}
      onClick={rt.onClick}
    >
      {label}
    </button>
  );
}

/**
 * 底栏：几个悬浮按钮，最后是观战 N。
 * 完整模式的按钮按后台布局；简易模式固定是聊天、观战 N 和「⋯」（悔棋、求和、认输、历史对局）
 */
export function RoomBottomBar({
  barRef,
  simple,
  inGame,
  items,
  moreOpen,
  onMore,
  specOpen,
  onSpec,
  specCount,
  resolveRuntime,
  noUndo,
  dndIndexOf,
}: {
  barRef?: RefObject<HTMLDivElement>;
  simple: boolean;
  /** 正在下棋的人：「⋯」里才有悔棋、求和、认输 */
  inGame: boolean;
  /** 完整模式现在能出现的按钮 */
  items: SlotItem[];
  moreOpen: boolean;
  onMore: (open: boolean) => void;
  specOpen: boolean;
  onSpec: () => void;
  specCount: number;
  resolveRuntime: (id: RoomActionId) => ActionRuntime;
  /** 「⋯」里不放悔棋（双人成棋不能悔棋） */
  noUndo?: boolean;
  /** 只在 /debug/room 里传：底栏按钮在布局列表里的位置，用来拖放 */
  dndIndexOf?: (item: SlotItem) => number;
}) {
  const pills: SlotItem[] = simple ? [{ id: 'chat' }] : items;
  return (
    <>
      {moreOpen ? <div class="drawer-catch clear" onClick={() => onMore(false)} /> : null}
      {moreOpen && simple ? (
        <div class="s-fan" role="menu" aria-label="棋局操作">
          {(['undo', 'resign', 'draw'] as const).filter((k) => k !== 'undo' || !noUndo).map((k) => {
            const rt = resolveRuntime(k);
            const left = k === 'undo' ? (rt.label ?? '').replace(/\D/g, '') : '';
            return (
              <button key={k} type="button" class={`s-fan-btn${k === 'resign' ? ' danger' : ''}`} role="menuitem" title={ROOM_ACTIONS[k].name} aria-label={k === 'undo' ? `悔棋，还剩 ${left} 次` : ROOM_ACTIONS[k].name} disabled={rt.disabled} onClick={rt.onClick}>
                {k === 'undo' ? <span class="s-fan-word">悔</span> : actionIcon(k)}
                {k === 'undo' && left ? <i class="s-fan-count num">{left}</i> : null}
              </button>
            );
          })}
        </div>
      ) : null}
      <div class="room-bar s-bar" ref={barRef} data-dnd-drop={dndIndexOf ? 'bar' : undefined}>
        {pills.map((item) => {
          const rt = resolveRuntime(item.id);
          return (
            <button
              {...(dndIndexOf ? { draggable: true, 'data-dnd-slot': 'bar', 'data-dnd-index': String(dndIndexOf(item)) } : {})}
              key={item.id}
              type="button"
              class={`s-pill s-ic${rt.active ? ' on' : ''}`}
              disabled={rt.disabled}
              aria-label={rt.label ?? itemLabelOf(item)}
              onClick={rt.onClick}
              data-guide={ROOM_ACTIONS[item.id].guide ?? item.id}
            >
              {actionIcon(item.id)}
              {rt.unread ? <i class="s-dot" aria-label={`${rt.unread} 条新消息`} /> : null}
            </button>
          );
        })}
        <button type="button" class={`s-pill s-ic${specOpen ? ' on' : ''}`} onClick={onSpec} aria-expanded={specOpen} aria-label={`观战 ${specCount} 人`}>
          <RoomSvgIcon d={ROOM_ICONS.eye} />
          <span class="s-count num">{specCount}</span>
        </button>
        {simple ? (
          <>
            <span class="grow" />
            <button type="button" class={`s-pill s-ic s-undo-circle${moreOpen ? ' on' : ''}`} aria-label="悔棋、认输、求和" aria-expanded={moreOpen} data-guide="more" disabled={!inGame} onClick={() => onMore(!moreOpen)}>
              <span class="s-fan-word">悔</span>
            </button>
          </>
        ) : null}
      </div>
    </>
  );
}

export function RoomSpecFloat({
  specRef,
  specOpen,
  onToggle,
  spectators,
  hostId,
  me,
  mutedIds,
  isHost,
  onOpenMember,
}: {
  specRef?: RefObject<HTMLDivElement>;
  specOpen: boolean;
  onToggle: (open: boolean) => void;
  spectators: readonly { userId: string; nickname: string; avatar: string; online: boolean }[];
  hostId: string;
  me: string;
  mutedIds: readonly string[];
  isHost: boolean;
  onOpenMember: (s: { userId: string; nickname: string }) => void;
}) {
  return (
    <>
      {specOpen ? <div class="drawer-catch clear" onClick={() => onToggle(false)} /> : null}
      <div class={`spec-float glass${specOpen ? ' open' : ' s-hide'}`} ref={specRef}>
        {specOpen ? (
          <div class="spec-float-body" role="region" aria-label="观战席">
            <div class="spec-grid">
              {spectators.length === 0 ? <span class="small muted">暂时没有观众</span> : null}
              {spectators.map((sp) => (
                <button
                  type="button"
                  key={sp.userId}
                  class={`spec-card${sp.online ? '' : ' offline'}`}
                  aria-label={`${sp.nickname}${sp.userId === hostId ? '，房主' : ''}${sp.online ? '' : '，离线'}`}
                  onClick={() => {
                    onToggle(false);
                    onOpenMember(sp);
                  }}
                >
                  <span class="spec-avatar">
                    <AvatarCircle avatar={sp.avatar} name={sp.nickname} size={36} color="#8a7f6c" />
                    {sp.userId === hostId ? <span class="spec-tag">主</span> : null}
                  </span>
                  <span class="spec-name">{sp.nickname}</span>
                  {mutedIds.includes(sp.userId) || !sp.online ? <span class="spec-state">{!sp.online ? '离线' : '禁言'}</span> : null}
                </button>
              ))}
            </div>
            <span class="tiny muted">点观众可以扔道具、屏蔽{isHost ? '、转让房主、禁言、请出房间' : ''}</span>
          </div>
        ) : null}
        <button type="button" data-spec-btn class="watch-pill" onClick={() => onToggle(!specOpen)} aria-expanded={specOpen} aria-label={`观战 ${spectators.length} 人，点开查看`}>
          <RoomSvgIcon d={ROOM_ICONS.eye} />
          观战 {spectators.length}
          {spectators.length ? (
            <span class="watch-avs" aria-hidden="true">
              {spectators.slice(0, 5).map((sp) => (
                <AvatarCircle key={sp.userId} avatar={sp.avatar} name={sp.nickname} size={18} color="#8a7f6c" />
              ))}
            </span>
          ) : null}
          {specOpen ? <span class="watch-x" aria-hidden="true">收起</span> : null}
        </button>
      </div>
    </>
  );
}

const TEAM_COLOR = ['var(--team-a)', 'var(--team-b)'] as const;

export function SeatAvatar({
  seat,
  team,
  index,
  mine,
  host,
  captain,
  playing,
  active,
  stepText,
  last10,
  say,
  away,
  canRemove,
  onRemove,
  onTap,
  stone,
  role,
}: {
  seat: SeatView | null;
  /** 搅局这一手的角色：选 选好点，扰 放干扰点，? 猜 */
  role?: '选' | '?' | '扰';
  team: TeamId;
  stone?: 'black' | 'white';
  index: number;
  mine: boolean;
  host: boolean;
  captain: boolean;
  playing: boolean;
  active: boolean;
  stepText?: string;
  last10?: boolean;
  say?: string;
  away?: { left: number; frac: number } | null;
  canRemove: boolean;
  onRemove: () => void;
  onTap: () => void;
}) {
  const color = stone ? (stone === 'black' ? '#16181c' : '#fbf8f1') : TEAM_COLOR[team];
  const offline = !!seat && !seat.bot && !seat.online;
  const ready = !playing && !!seat && (seat.ready || !!seat.bot);
  const name = !seat ? '空位' : seat.bot ? seat.nickname.replace(/^机器人[·・]?/, '') : seat.nickname;
  const status = !seat ? '空位' : `${seat.nickname}${captain ? '（队长）' : ''}${seat.bot ? '' : offline ? '，掉线' : playing ? '' : seat.ready ? '，已准备' : '，未准备'}`;
  return (
    <div class="sv">
      {say ? <span class="say" key={say}>{say}</span> : null}
      <button type="button" class="sv-btn" onClick={onTap} aria-label={`${index + 1} 号位：${status}`}>
        <span
          data-uid={seat?.userId}
          class={`sv-circle${!seat ? ' empty' : ''}${offline ? ' offline' : ''}${active ? ' active' : ''}${active && mine ? ' my-turn' : ''}`}
          style={seat ? { background: seat.bot ? '#4a453d' : seat.avatar ? '#fff7e6' : color, ['--team' as string]: color, boxShadow: mine ? `0 0 0 2px #fff, 0 0 0 3.5px #e0a100` : undefined } : undefined}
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
        <span class={`sv-step num${active && stepText ? ' on' : ''}${last10 ? ' last10' : ''}`} aria-hidden={!active || !stepText}>
          {active && stepText ? stepText : ''}
        </span>
      </button>
      {role ? <i class={`duo-role${role === '选' ? ' star' : role === '扰' ? ' fake' : ''}`}>{role}</i> : null}
      {canRemove ? (
        <button type="button" class="sv-remove" aria-label={`移除 ${index + 1} 号位的机器人`} onClick={onRemove}>
          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

/** 大号读秒的位置：x、y 是队伍框宽高的百分比（中心点），scale 交给 CSS 动画用 */
export function countdownStyle(pos: { x: number; y: number; scale: number }) {
  return { left: `${pos.x}%`, top: `${pos.y}%`, ['--s' as string]: String(pos.scale) };
}

/** 完整模式规则卡上面的「右滑查看棋盘 / 摆棋」提示 */
export function SwipeHint() {
  return (
    <div
      class="b-swipe-hint"
      aria-hidden="true"
      style={(() => {
        try {
          const raw = JSON.parse(localStorage.getItem('renju_swipe_hint_style') ?? 'null') as { x?: number; y?: number; scale?: number } | null;
          if (!raw) return undefined;
          return {
            ['--swipe-hint-x' as string]: `${Number.isFinite(raw.x) ? raw.x : 0}px`,
            ['--swipe-hint-y' as string]: `${Number.isFinite(raw.y) ? raw.y : 0}px`,
            ['--swipe-hint-scale' as string]: String(Number.isFinite(raw.scale) ? raw.scale : 1),
          };
        } catch {
          return undefined;
        }
      })()}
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
  );
}
