import type { ComponentChildren } from 'preact';
import type { RefObject } from 'preact';
import { EMOTES, EMOTE_KINDS, avatarImage, type EmoteKind, type SeatView, type SiteConfig, type TeamId } from '@renju/core';
import { AvatarCircle } from '../Profile.tsx';
import { PhraseGroups } from '../Chat.tsx';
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
  emo: '<circle cx="12" cy="12" r="9"/><path d="M8 14c1.2 2 6.8 2 8 0M9 9.5v.5M15 9.5v.5"/>',
  voice: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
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
    emote: ROOM_ICONS.emo,
    voice: ROOM_ICONS.voice,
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
  slot: 'top' | 'ruleLeft' | 'ruleRight' | 'card' | 'under' | 'bar' | 'more';
  rt: ActionRuntime;
  /** 只在 /debug/room 里传：按钮可拖到别的区域（slot 是布局里的区域，index 是它在该区域列表里的位置） */
  dnd?: { slot: SlotName; index: number };
}) {
  const id = item.id;
  const dndAttrs = dnd ? { draggable: true, 'data-dnd-slot': dnd.slot, 'data-dnd-index': String(dnd.index) } : {};
  // 空位：只占一个格子，不显示
  if (id === 'gap') return slot === 'more' || slot === 'top' ? null : <span class="act-gap" aria-hidden="true" {...dndAttrs} />;
  const meta = ROOM_ACTIONS[id];
  const label = rt.label ?? itemLabelOf(item);
  const style = itemStyleOf(item);
  const tone = rt.tone ?? itemToneOf(item);
  const guide = meta.guide;
  const unread = id === 'chat' ? rt.unread ?? 0 : 0;

  if (slot === 'top') {
    if (style === 'big') {
      return (
        <button
          {...dndAttrs}
          type="button"
          class={`ri-chip-btn ${tone}${rt.active ? ' on' : ''}`}
          data-guide={guide}
          disabled={rt.disabled}
          aria-label={rt.ariaLabel ?? label}
          onClick={rt.onClick}
        >
          {label}
        </button>
      );
    }
    return (
      <button
          {...dndAttrs}
        type="button"
        class={`ri-icon${rt.active ? ' on' : ''}`}
        data-guide={guide}
        disabled={rt.disabled}
        aria-label={rt.ariaLabel ?? label}
        onClick={rt.onClick}
      >
        {actionIcon(id)}
        {unread ? <span class="unread num" aria-hidden="true">{unread > 99 ? '99+' : unread}</span> : null}
      </button>
    );
  }

  if (slot === 'more') {
    return (
      <button {...dndAttrs} type="button" class="bp-item" role="menuitem" data-guide={guide} disabled={rt.disabled} onClick={rt.onClick}>
        {actionIcon(id)}
        {label}
      </button>
    );
  }

  if (slot === 'card' || slot === 'under' || slot === 'ruleLeft' || slot === 'ruleRight') {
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
    const cls = tone === 'light' ? '' : ` ${tone}`;
    return (
      <button
          {...dndAttrs}
        type="button"
        class={`rc-btn${isRule ? ' rule-slot-btn' : ''}${cls}`}
        data-guide={id === 'ready' ? 'ready' : guide}
        disabled={rt.disabled}
        onClick={rt.onClick}
      >
        {label}
      </button>
    );
  }

  // slot === 'bar'
  if (style === 'big') {
    return (
      <button
          {...dndAttrs}
        type="button"
        data-k={id}
        class={`rb-big ${tone}`}
        data-guide={id === 'ready' ? 'ready' : guide}
        disabled={rt.disabled}
        onClick={rt.onClick}
      >
        {label}
      </button>
    );
  }
  return (
    <button
          {...dndAttrs}
      type="button"
      data-k={id}
      class={`rb-ic${rt.active ? ' on' : ''}`}
      data-guide={id === 'ready' ? 'ready' : guide}
      disabled={rt.disabled}
      onClick={rt.onClick}
      aria-label={rt.ariaLabel ?? (id === 'chat' && unread ? `聊天，${unread} 条新消息` : label)}
    >
      {actionIcon(id)}
      <span>{label}</span>
      {unread ? <span class="unread num" aria-hidden="true">{unread > 99 ? '99+' : unread}</span> : null}
    </button>
  );
}

export function RoomBottomBar({
  barRef,
  shown,
  hidden,
  barPanel,
  onToggleMore,
  onClosePanels,
  resolveRuntime,
  muted,
  chatSilenced,
  site,
  noVoice,
  onEmote,
  onQuickPhrase,
  dndIndexOf,
}: {
  barRef?: RefObject<HTMLDivElement>;
  shown: SlotItem[];
  hidden: SlotItem[];
  barPanel: 'none' | 'more' | 'emote' | 'voice';
  onToggleMore: () => void;
  onClosePanels: () => void;
  resolveRuntime: (id: RoomActionId) => ActionRuntime;
  muted: boolean;
  chatSilenced: boolean;
  site: SiteConfig;
  noVoice?: boolean;
  onEmote: (k: EmoteKind) => void;
  onQuickPhrase: (text: string) => void;
  /** 只在 /debug/room 里传：底栏按钮在布局列表里的位置，用来拖放 */
  dndIndexOf?: (item: SlotItem) => number;
}) {
  const dnd = (item: SlotItem) => (dndIndexOf ? { slot: 'bar' as const, index: dndIndexOf(item) } : undefined);
  return (
    <>
      {barPanel !== 'none' ? <div class="drawer-catch clear" onClick={onClosePanels} /> : null}
      {barPanel === 'more' ? (
        <div class="bar-panel more" role="menu" aria-label="更多">
          {hidden.map((item) => (
            <RoomActionButton key={item.id} item={item} slot="more" rt={resolveRuntime(item.id)} dnd={dnd(item)} />
          ))}
        </div>
      ) : barPanel === 'emote' ? (
        <div class="bar-panel" role="group" aria-label="发表情">
          <div class="emote-grid">
            {EMOTE_KINDS.map((k) => (
              <button key={k} type="button" class="emote-pick" disabled={muted} onClick={() => onEmote(k)}>
                <span class="emote-pick-icon">{EMOTES[k].icon}</span>
                {EMOTES[k].name}
              </button>
            ))}
          </div>
        </div>
      ) : barPanel === 'voice' ? (
        <div class="bar-panel" role="group" aria-label="语音包">
          <span class="tiny muted">点一句发到聊天{site.fx.voice && !noVoice ? '，带 🔊 的会放语音' : ''}</span>
          <PhraseGroups phrases={site.chat.phrases} disabled={muted || chatSilenced} voiceOn={site.fx.voice && !noVoice} onPick={onQuickPhrase} />
        </div>
      ) : null}
      <div class="room-bar glass" ref={barRef} data-dnd-drop={dndIndexOf ? 'bar' : undefined}>
        {shown.map((item) => (
          <RoomActionButton key={item.id} item={item} slot="bar" rt={resolveRuntime(item.id)} dnd={dnd(item)} />
        ))}
        {hidden.length ? (
          <button
            type="button"
            key="more"
            data-k="more"
            class={`rb-ic${barPanel === 'more' ? ' on' : ''}`}
            aria-expanded={barPanel === 'more'}
            data-guide="more"
            onClick={onToggleMore}
          >
            <RoomSvgIcon d={ROOM_ICONS.more} />
            <span>更多</span>
          </button>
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
      <div class={`spec-float glass${specOpen ? ' open' : ''}`} ref={specRef}>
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
}: {
  seat: SeatView | null;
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
