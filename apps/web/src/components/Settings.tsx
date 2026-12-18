import { useEffect, useState } from 'preact/hooks';
import { DEFAULT_VIEW_DEFAULTS, type FxSwitch, type GameConfig, type ViewDefaults } from '@renju/core';
import { Presence } from './Presence.tsx';
import { getBlocked, getForbiddenHints, getNickname, getUserId, getViewPref, hasForbiddenHintsPref, setBlocked, setForbiddenHints, setViewPref, type BlockedUser } from '../identity.ts';
import { applyDefaultSound, isMuted, setMuted, unlockAudio } from '../sound.ts';
import { useSite } from '../site.ts';

/**
 * 设置菜单（齿轮）：首页和房间共用。
 * 一级：“棋盘与界面 ›”“特效与聊天 ›”、声音、“屏蔽的人 ›”；
 * 二级：主题、棋子序号、坐标、禁手点、单机落子；自己的特效开关、房主的全房间开关（只在房间里、房主才有）；屏蔽的人。
 * 所有个人设置都记在本机，首页改了进房间就生效。
 */

const BOARD_SKINS = [
  { id: 'pine', name: '暖木' },
  { id: 'jade', name: '青瓷' },
  { id: 'sunset', name: '丹霞' },
  { id: 'midnight', name: '星夜' },
] as const;
type BoardSkin = (typeof BOARD_SKINS)[number]['id'];

export type FxPrefs = { fxMove: boolean; fxEmote: boolean; fxProp: boolean; voice: boolean; danmaku: boolean; result: boolean; bubble: boolean; hideSpecChat: boolean };

/** 本机的特效开关；自己没改过的按后台定的默认值（v = site.defaults.view） */
export function loadFxPrefs(v: ViewDefaults = DEFAULT_VIEW_DEFAULTS): FxPrefs {
  return {
    fxMove: getViewPref('fxMove') ?? v.fxMove,
    fxEmote: getViewPref('fxEmote') ?? v.fxEmote,
    fxProp: getViewPref('fxProp') ?? v.fxProp,
    voice: getViewPref('voice') ?? v.voice,
    danmaku: getViewPref('danmaku') ?? v.danmaku,
    result: getViewPref('result') ?? v.result,
    bubble: getViewPref('bubble') ?? v.bubble,
    hideSpecChat: getViewPref('hideSpecChat') ?? v.hideSpecChat,
  };
}

const CHECK = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
);

export function GearIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

function Check({ on, label, note, disabled, onClick }: { on: boolean; label: string; note?: string | null; disabled?: boolean; onClick: () => void }) {
  return (
    <button class="pop-item pref-item" role="menuitemcheckbox" aria-checked={on} disabled={disabled} onClick={onClick}>
      <span class={`pref-check${on ? ' on' : ''}`} aria-hidden="true">{CHECK}</span>
      <span class="grow">{label}</span>
      {note ? <span class="pref-note">{note}</span> : null}
    </button>
  );
}

export interface SettingsMenuProps {
  anchor: DOMRect | null;
  onClose: () => void;
  numbers: boolean;
  setNumbers: (on: boolean) => void;
  coords: boolean;
  setCoords: (on: boolean) => void;
  hints: boolean;
  setHints: (on: boolean) => void;
  /** 单机落子：点一下直接落子，不用再点一次确认 */
  oneTap: boolean;
  setOneTap: (on: boolean) => void;
  muted: boolean;
  setMutedState: (on: boolean) => void;
  fx: FxPrefs;
  setFx: (k: keyof FxPrefs, on: boolean) => void;
  blocked: BlockedUser[];
  onUnblock: (u: BlockedUser) => void;
  /** 在房间里才有：房主的全房间开关 */
  room?: { config: GameConfig; isHost: boolean; onRoomSwitch: (k: 'noProps' | 'noEmotes' | 'noVoice', on: boolean) => void };
}

export function SettingsMenu(p: SettingsMenuProps) {
  const [sub, setSub] = useState<'none' | 'board' | 'fx' | 'blocked'>('none');
  const siteAll = useSite();
  const [skinSaved, setSkin] = useState<BoardSkin | null>(() => {
    const saved = localStorage.getItem('renju.board-skin');
    return BOARD_SKINS.some((s) => s.id === saved) ? (saved as BoardSkin) : null;
  });
  // 自己没选过主题：显示后台定的默认主题
  const skin: BoardSkin = skinSaved ?? siteAll.defaults.view.skin;
  const site = siteAll.fx;
  const a = p.anchor;
  const back = (title: string) => (
    <button class="pop-item pref-item pref-back" onClick={() => setSub('none')}>
      <span aria-hidden="true">‹</span> {title}
    </button>
  );
  const more = (icon: string, label: string, to: 'board' | 'fx' | 'blocked', note?: string) => (
    <button class="pop-item pref-item pref-more" aria-haspopup="menu" onClick={() => setSub(to)}>
      <span class="pref-icon" aria-hidden="true">{icon}</span>
      <span class="grow">{label}</span>
      {note ? <span class="pref-note">{note}</span> : null}
      <span aria-hidden="true">›</span>
    </button>
  );
  return (
    <Presence show={!!a}>{() => (
      <div class="overlay pop-catch" onClick={() => (setSub('none'), p.onClose())}>
        <div class="pop pref-pop" style={a ? { right: `${Math.max(8, window.innerWidth - a.right - 4)}px`, top: `${a.bottom + 6}px` } : undefined} onClick={(e) => e.stopPropagation()} role="menu" aria-label="设置">
          {sub === 'fx' ? (
            <FxMenu {...p} site={site} onBack={() => setSub('none')} />
          ) : sub === 'board' ? (
            <>
              {back('棋盘与界面')}
              <span class="skin-caption">主题</span>
              <div class="skin-picker" role="radiogroup" aria-label="棋盘与界面主题">
                {BOARD_SKINS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    class={"skin-option" + (skin === option.id ? " on" : "")}
                    role="radio"
                    aria-checked={skin === option.id}
                    onClick={() => {
                      setSkin(option.id);
                      localStorage.setItem('renju.board-skin', option.id);
                      document.documentElement.dataset.skin = option.id;
                    }}
                  ><i class={"skin-chip " + option.id} aria-hidden="true" /><span>{option.name}</span>{skin === option.id ? <b aria-hidden="true">✓</b> : null}</button>
                ))}
              </div>
              <Check on={p.numbers} label="显示棋子序号" onClick={() => p.setNumbers(!p.numbers)} />
              <Check on={p.coords} label="显示棋盘坐标" onClick={() => p.setCoords(!p.coords)} />
              <Check on={p.hints} label="显示禁手点" onClick={() => p.setHints(!p.hints)} />
              <Check on={p.oneTap} label="单机落子" note="点一下直接落子" onClick={() => p.setOneTap(!p.oneTap)} />
            </>
          ) : sub === 'blocked' ? (
            <>
              {back('屏蔽的人')}
              <BlockedList blocked={p.blocked} onUnblock={p.onUnblock} />
            </>
          ) : (
            <>
              <span class="pop-title">设置</span>
              {more('🎨', '棋盘与界面', 'board')}
              {more('✨', '特效与聊天', 'fx')}
              <button
                class="pop-item pref-item"
                role="menuitemcheckbox"
                aria-checked={!p.muted}
                onClick={() => {
                  setMuted(!p.muted);
                  p.setMutedState(!p.muted);
                  if (p.muted) unlockAudio();
                }}
              >
                <span class="pref-icon" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M4 9v6h4l5 4V5L8 9H4z" />
                    {p.muted ? <path d="M3 3l18 18" /> : <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}
                  </svg>
                </span>
                <span class="grow">声音</span>
                <span class={`pref-check${!p.muted ? ' on' : ''}`} aria-hidden="true">{CHECK}</span>
              </button>
              {more('🚫', '屏蔽的人', 'blocked', p.blocked.length ? String(p.blocked.length) : undefined)}
            </>
          )}
        </div>
      </div>
    )}</Presence>
  );
}

function BlockedList({ blocked, onUnblock }: { blocked: BlockedUser[]; onUnblock: (u: BlockedUser) => void }) {
  return blocked.length ? (
    <>
      {blocked.map((b) => (
        <div key={b.userId} class="pref-blocked">
          <span class="grow">{b.nickname}</span>
          <button class="btn btn-sm" onClick={() => onUnblock(b)}>取消屏蔽</button>
        </div>
      ))}
    </>
  ) : (
    <span class="pref-empty">在房间里点别人的头像可以屏蔽 TA</span>
  );
}

/** 意见反馈：任何玩家都能提交，herz 在管理后台查看（入口在首页） */
export function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/rooms/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: getUserId(), nickname: getNickname(), text }) });
      if (res.ok) {
        setMsg('谢谢，已收到');
        setText('');
      } else setMsg(res.status === 429 ? '提交太频繁，过一会再来' : '没提交成功，请检查内容（1–500 字）');
    } catch {
      setMsg('网络不通，稍后再试');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()}>
        <span class="bold" style={{ fontSize: '17px' }}>意见反馈</span>
        <span class="small muted">有什么想说的，直接写。最多 500 字。</span>
        <textarea class="input" rows={6} maxLength={500} value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} aria-label="意见内容" />
        <span class="tiny muted">{Array.from(text).length}/500</span>
        {msg ? <span class="small">{msg}</span> : null}
        <div class="row" style={{ justifyContent: 'flex-end', gap: '8px' }}>
          <button class="btn btn-sm" onClick={onClose}>关闭</button>
          <button class="btn btn-accent" disabled={busy || !text.trim()} onClick={() => void submit()}>提交</button>
        </div>
      </div>
    </div>
  );
}

function FxMenu({ fx, setFx, site, room, onBack }: SettingsMenuProps & { site: Record<FxSwitch, boolean>; onBack: () => void }) {
  const cfg = room?.config;
  const mine: [keyof FxPrefs, string, FxSwitch | null, string | null][] = [
    ['fxMove', '落子特效', 'move', null],
    ['fxEmote', '表情特效', 'emote', cfg?.noEmotes ? '房主已关闭' : null],
    ['fxProp', '道具特效', 'prop', cfg?.noProps ? '房主已关闭' : null],
    ['voice', '快捷语语音', 'voice', cfg?.noVoice ? '房主已关闭' : null],
    ['danmaku', '观众弹幕', 'danmaku', null],
    ['result', '结算动画', 'result', null],
    ['bubble', '聊天气泡', 'bubble', null],
    ['hideSpecChat', '对局中屏蔽观众聊天', null, null],
  ];
  const hostItems: ['noProps' | 'noEmotes' | 'noVoice', string, FxSwitch][] = [
    ['noProps', '允许扔道具', 'prop'],
    ['noEmotes', '允许发表情', 'emote'],
    ['noVoice', '允许快捷语语音', 'voice'],
  ];
  return (
    <>
      <button class="pop-item pref-item pref-back" onClick={onBack}>
        <span aria-hidden="true">‹</span> 特效与聊天
      </button>
      <span class="pop-title pref-sub">我自己（只影响我看到的）</span>
      {mine.map(([k, name, sk, note]) => {
        const off = sk !== null && !site[sk];
        return <Check key={k} on={!off && fx[k]} label={name} disabled={off} note={off ? '已停用' : note} onClick={() => setFx(k, !fx[k])} />;
      })}
      {room?.isHost ? (
        <>
          <span class="pop-title pref-sub">房主：整个房间</span>
          {hostItems.map(([k, name, sk]) => {
            const off = !site[sk];
            return <Check key={k} on={!off && !room.config[k]} label={name} disabled={off} note={off ? '已停用' : null} onClick={() => room.onRoomSwitch(k, !room.config[k])} />;
          })}
        </>
      ) : null}
    </>
  );
}

/** 首页用的齿轮：设置只记在本机，进房间就生效 */
export function HomeSettings() {
  const d = useSite().defaults;
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [numbers, setNumbersS] = useState(() => getViewPref('numbers') ?? d.showNumbers);
  const [coords, setCoordsS] = useState(() => getViewPref('coords') ?? d.showCoords);
  const [hints, setHintsS] = useState(getForbiddenHints);
  const [oneTap, setOneTapS] = useState(() => getViewPref('oneTap') ?? d.view.oneTap);
  const [muted, setMutedState] = useState(() => (applyDefaultSound(d.sound), isMuted()));
  const [fx, setFxS] = useState(() => loadFxPrefs(d.view));
  // 站点配置取到后：自己没改过的跟着后台默认值
  useEffect(() => {
    if (getViewPref('numbers') === null) setNumbersS(d.showNumbers);
    if (getViewPref('coords') === null) setCoordsS(d.showCoords);
    if (!hasForbiddenHintsPref()) setHintsS(d.forbiddenHints);
    if (getViewPref('oneTap') === null) setOneTapS(d.view.oneTap);
    setFxS(loadFxPrefs(d.view));
  }, [d]);
  const [blocked, setBlockedS] = useState(getBlocked);
  return (
    <>
      <button
        class={`icon-btn gear-btn${anchor ? ' on' : ''}`}
        style={{ margin: 0, width: '36px', flex: 'none' }}
        aria-label="设置"
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        data-guide="settings"
        onClick={(e) => setAnchor(anchor ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())}
      >
        <GearIcon />
      </button>
      <SettingsMenu
        anchor={anchor}
        onClose={() => setAnchor(null)}
        numbers={numbers}
        setNumbers={(on) => (setNumbersS(on), setViewPref('numbers', on))}
        coords={coords}
        setCoords={(on) => (setCoordsS(on), setViewPref('coords', on))}
        hints={hints}
        setHints={(on) => (setHintsS(on), setForbiddenHints(on))}
        oneTap={oneTap}
        setOneTap={(on) => (setOneTapS(on), setViewPref('oneTap', on))}
        muted={muted}
        setMutedState={setMutedState}
        fx={fx}
        setFx={(k, on) => (setFxS((o) => ({ ...o, [k]: on })), setViewPref(k, on))}
        blocked={blocked}
        onUnblock={(u) => {
          const next = blocked.filter((b) => b.userId !== u.userId);
          setBlockedS(next);
          setBlocked(next);
        }}
      />
    </>
  );
}
