import { useEffect, useState } from 'preact/hooks';
import { BOARD_SKINS, PREF_ITEMS, type BoardSkinId, type FxSwitch, type GameConfig, type PrefKey, type PrefSwitch } from '@renju/core';
import { Presence } from './Presence.tsx';
import { AvatarCircle, ProfileDialog, useProfile } from './Profile.tsx';
import { takeOffBoard } from '../economy/api.ts';
import { authHeaders, ensureAccount, getBlocked, getNickname, getUserId, setBlocked, type BlockedUser } from '../identity.ts';
import { unlockAudio } from '../sound.ts';
import { useSite } from '../site.ts';
import { usePrefs } from '../prefs.ts';
import { SIMPLE_MODE_OPEN, type Mode } from '../mode.ts';
import { ModeSwitchDialog } from './ModeSwitch.tsx';
import { DEBUG_CODE, toggleDeviceDebug } from '../engine/debug.ts';
import { syncEngineDebugPanel } from './EngineDebug.tsx';
import { BANS_CODE, toggleDeviceBans } from '../studyBans.ts';

/**
 * 设置菜单（齿轮）：首页和房间共用，项和顺序见 core 的 PREF_ITEMS。
 * 一级：我的名字和头像、切换模式 ›、棋盘与界面 ›、特效与聊天 ›、声音、屏蔽的人 ›；简易模式只出后台勾了的项（prefs.ts）。
 * 所有个人设置都记在本机，首页改了进房间就生效。
 */

/** 特效开关和它对应的全站总开关（site.fx） */
const FX_SITE: Partial<Record<PrefSwitch, FxSwitch>> = { fxMove: 'move', fxEmote: 'emote', fxProp: 'prop', voice: 'voice', danmaku: 'danmaku', result: 'result', bubble: 'bubble' };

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
  blocked: BlockedUser[];
  onUnblock: (u: BlockedUser) => void;
  /** 在房间里才有：房主改房间名、全房间开关 */
  room?: { config: GameConfig; isHost: boolean; onRoomSwitch: (k: 'noProps' | 'noEmotes' | 'noVoice', on: boolean) => void; onRename: () => void };
}

const NAMES: Record<PrefKey, string> = Object.fromEntries(PREF_ITEMS.map((x) => [x.key, x.name])) as Record<PrefKey, string>;
const NOTES: Partial<Record<PrefKey, string>> = { oneTap: '点一下直接落子' };
const MODE_TEXT: Record<Mode, [string, string]> = { simple: ['简易模式', '按钮少，只下无禁手'], full: ['完整模式', '更多规则、复盘、残局、战绩'] };

export function SettingsMenu(p: SettingsMenuProps) {
  const [sub, setSub] = useState<'none' | 'mode' | 'board' | 'fx' | 'blocked'>('none');
  const [switchTo, setSwitchTo] = useState<Mode | null>(null);
  const [profile, setProfile] = useState(false);
  const me = useProfile();
  const site = useSite();
  const prefs = usePrefs(site);
  const items = (group: string) => PREF_ITEMS.filter((x) => x.group === group && prefs.shown(x.key)).map((x) => x.key);
  const board = items('board');
  const fx = items('fx');
  const hostFx = !!p.room?.isHost && (prefs.mode === 'full' || fx.length > 0);
  const a = p.anchor;
  const close = () => (setSub('none'), p.onClose());
  const back = (title: string) => (
    <button class="pop-item pref-item pref-back" onClick={() => setSub('none')}>
      <span aria-hidden="true">‹</span> {title}
    </button>
  );
  const more = (icon: string, label: string, to: 'mode' | 'board' | 'fx' | 'blocked', note?: string) => (
    <button class="pop-item pref-item pref-more" aria-haspopup="menu" onClick={() => setSub(to)}>
      <span class="pref-icon" aria-hidden="true">{icon}</span>
      <span class="grow">{label}</span>
      {note ? <span class="pref-note">{note}</span> : null}
      <span aria-hidden="true">›</span>
    </button>
  );
  const sw = (k: PrefSwitch) => {
    const fk = FX_SITE[k];
    const off = !!fk && !site.fx[fk];
    const cfg = p.room?.config;
    const roomOff = (k === 'fxEmote' && cfg?.noEmotes) || (k === 'fxProp' && cfg?.noProps) || (k === 'voice' && cfg?.noVoice);
    const on = prefs.get(k);
    return <Check key={k} on={!off && on} label={NAMES[k].replace(/（.*）$/, '')} disabled={off} note={off ? '已停用' : roomOff ? '房主已关闭' : NOTES[k]} onClick={() => prefs.set(k, !on)} />;
  };
  return (
    <>
      <Presence show={!!a}>{() => (
        <div class="overlay pop-catch" onClick={close}>
          <div class="pop pref-pop" style={a ? { right: `${Math.max(8, window.innerWidth - a.right - 4)}px`, top: `${a.bottom + 6}px` } : undefined} onClick={(e) => e.stopPropagation()} role="menu" aria-label="设置">
            {sub === 'mode' ? (
              <>
                {back('切换模式')}
                {((SIMPLE_MODE_OPEN ? ['simple', 'full'] : ['full']) as Mode[]).map((m) => (
                  <button key={m} class={`pop-item pref-item pref-mode${prefs.mode === m ? ' on' : ''}`} role="menuitemradio" aria-checked={prefs.mode === m} onClick={() => prefs.mode !== m && (close(), setSwitchTo(m))}>
                    <span class="grow">
                      <b>{MODE_TEXT[m][0]}</b>
                      <small>{MODE_TEXT[m][1]}</small>
                    </span>
                    {prefs.mode === m ? <span class="pref-check on" aria-hidden="true">{CHECK}</span> : null}
                  </button>
                ))}
              </>
            ) : sub === 'fx' ? (
              <>
                {back('特效与聊天')}
                {fx.length ? <span class="pop-title pref-sub">我自己（只影响我看到的）</span> : null}
                {fx.map((k) => sw(k as PrefSwitch))}
                {hostFx && p.room ? <HostSwitches room={p.room} site={site.fx} /> : null}
              </>
            ) : sub === 'board' ? (
              <>
                {back('棋盘与界面')}
                {board.includes('skin') ? <SkinPicker value={prefs.get('skin')} onPick={(v) => { prefs.set('skin', v); takeOffBoard(); }} /> : null}
                {board.filter((k) => k !== 'skin').map((k) => sw(k as PrefSwitch))}
              </>
            ) : sub === 'blocked' ? (
              <>
                {back('屏蔽的人')}
                <BlockedList blocked={p.blocked} onUnblock={p.onUnblock} />
              </>
            ) : (
              <>
                <span class="pop-title">设置</span>
                <button class="pop-item pref-item" role="menuitem" onClick={() => (close(), setProfile(true))}>
                  <AvatarCircle avatar={me.avatar} name={me.name} size={26} />
                  <span class="grow">{me.name}</span>
                  <span class="pref-note">改名</span>
                </button>
                {p.room?.isHost ? (
                  <button class="pop-item pref-item" role="menuitem" onClick={() => (close(), p.room!.onRename())}>
                    <span class="pref-icon" aria-hidden="true">✎</span>
                    <span class="grow">改房间名</span>
                  </button>
                ) : null}
                {prefs.shown('mode') ? more('⇄', '切换模式', 'mode', MODE_TEXT[prefs.mode][0]) : null}
                {board.length ? more('🎨', '棋盘与界面', 'board') : null}
                {fx.length || hostFx ? more('✨', '特效与聊天', 'fx') : null}
                {prefs.shown('sound') ? (
                  <button
                    class="pop-item pref-item"
                    role="menuitemcheckbox"
                    aria-checked={prefs.get('sound')}
                    onClick={() => {
                      const on = !prefs.get('sound');
                      prefs.set('sound', on);
                      if (on) unlockAudio();
                    }}
                  >
                    <span class="pref-icon" aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M4 9v6h4l5 4V5L8 9H4z" />
                        {prefs.get('sound') ? <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" /> : <path d="M3 3l18 18" />}
                      </svg>
                    </span>
                    <span class="grow">声音</span>
                    <span class={`pref-check${prefs.get('sound') ? ' on' : ''}`} aria-hidden="true">{CHECK}</span>
                  </button>
                ) : null}
                {prefs.shown('blocked') ? more('🚫', '屏蔽的人', 'blocked', p.blocked.length ? String(p.blocked.length) : undefined) : null}
              </>
            )}
          </div>
        </div>
      )}</Presence>
      <Presence show={profile}>{() => <ProfileDialog onClose={() => setProfile(false)} />}</Presence>
      {switchTo ? <ModeSwitchDialog to={switchTo} onClose={() => setSwitchTo(null)} /> : null}
    </>
  );
}

function SkinPicker({ value, onPick }: { value: BoardSkinId; onPick: (v: BoardSkinId) => void }) {
  return (
    <>
      <span class="skin-caption">主题</span>
      <div class="skin-picker" role="radiogroup" aria-label="棋盘与界面主题">
        {(Object.keys(BOARD_SKINS) as BoardSkinId[]).map((id) => (
          <button key={id} type="button" class={'skin-option' + (value === id ? ' on' : '')} role="radio" aria-checked={value === id} onClick={() => onPick(id)}>
            <i class={'skin-chip ' + id} aria-hidden="true" />
            <span>{BOARD_SKINS[id]}</span>
            {value === id ? <b aria-hidden="true">✓</b> : null}
          </button>
        ))}
      </div>
    </>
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

interface FeedbackRow {
  id: number;
  at: number;
  nickname: string;
  text: string;
  /** 自己写的、被采纳了 */
  adopted?: true;
}

/** 意见反馈：任何玩家都能提交和看到大家的反馈，后台可以隐藏单条（入口在首页） */
/** unlock：为了解锁学习里的哪一把锁提的（键和名字） */
export function FeedbackDialog({ onClose, unlock }: { onClose: () => void; unlock?: { key: string; label: string } }) {
  const site = useSite();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [rows, setRows] = useState<FeedbackRow[] | null>(null);
  const loadList = () =>
    fetch('/api/rooms/feedback', { headers: authHeaders() })
      .then((r) => (r.ok ? (r.json() as Promise<{ feedback: FeedbackRow[] }>) : null))
      .then((d) => setRows(d?.feedback ?? []))
      .catch(() => setRows([]));
  useEffect(() => {
    void loadList();
  }, []);
  const submit = async () => {
    if (text.trim() === DEBUG_CODE) {
      setText('');
      if (!site.bots.debugMode) return setMsg('后台没有打开调试模式');
      const on = toggleDeviceDebug();
      syncEngineDebugPanel();
      return setMsg(on ? '这台设备已打开调试，再输一次关掉' : '这台设备已关掉调试');
    }
    if (text.trim() === BANS_CODE) {
      setText('');
      if (!site.web.features.studyBans) return setMsg('后台没有打开禁点模式');
      return setMsg(toggleDeviceBans() ? '这台设备的复盘推演已有禁点，再输一次关掉' : '这台设备已关掉禁点');
    }
    setBusy(true);
    setMsg(null);
    try {
      await ensureAccount();
      const post = () => fetch('/api/rooms/feedback', { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders() }, body: JSON.stringify({ userId: getUserId(), nickname: getNickname(), text, ...(unlock ? { unlock: unlock.key } : {}) }) });
      let res = await post();
      // 服务器不认识本机的账号：换一个新的再交，不然采纳了也对不上人
      if (res.status === 401 && (await ensureAccount(true))) res = await post();
      if (res.ok) {
        setMsg(unlock ? '谢谢，已收到，审核后自动解锁' : '谢谢，已收到');
        setText('');
        void loadList();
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
        <span class="small muted">{unlock ? `申请解锁「${unlock.label}」。` : ''}有什么想说的，直接写。最多 500 字。</span>
        <textarea class="input" rows={6} maxLength={500} value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} aria-label="意见内容" />
        <span class="tiny muted">{Array.from(text).length}/500 · 提交后所有人都能看到，别写手机号、微信号、住址等个人信息</span>
        {msg ? <span class="small">{msg}</span> : null}
        <div class="row" style={{ justifyContent: 'flex-end', gap: '8px' }}>
          <button class="btn btn-sm" onClick={onClose}>关闭</button>
          <button class="btn btn-accent" disabled={busy || !text.trim()} onClick={() => void submit()}>提交</button>
        </div>
        <span class="bold small">大家的反馈</span>
        <div class="stack" style={{ gap: '8px', maxHeight: '40vh', overflowY: 'auto' }}>
          {rows === null ? <span class="tiny muted">正在读取…</span> : null}
          {rows && rows.length === 0 ? <span class="tiny muted">还没有反馈</span> : null}
          {rows?.map((r) => (
            <div key={r.id} class="small" style={{ wordBreak: 'break-word' }}>
              <span class="tiny muted">{new Date(r.at).toLocaleDateString('zh-CN')} </span>
              <b>{r.nickname}</b>：<span style={{ whiteSpace: 'pre-wrap' }}>{r.text}</span>
              {r.adopted ? <b style={{ color: 'var(--accent)' }}> ✓ 已采纳</b> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 房主：整个房间的道具 / 表情 / 快捷语语音开关 */
function HostSwitches({ room, site }: { room: NonNullable<SettingsMenuProps['room']>; site: Record<FxSwitch, boolean> }) {
  const items: ['noProps' | 'noEmotes' | 'noVoice', string, FxSwitch][] = [
    ['noProps', '允许扔道具', 'prop'],
    ['noEmotes', '允许发表情', 'emote'],
    ['noVoice', '允许快捷语语音', 'voice'],
  ];
  return (
    <>
      <span class="pop-title pref-sub">房主：整个房间</span>
      {items.map(([k, name, sk]) => {
        const off = !site[sk];
        return <Check key={k} on={!off && !room.config[k]} label={name} disabled={off} note={off ? '已停用' : null} onClick={() => room.onRoomSwitch(k, !room.config[k])} />;
      })}
    </>
  );
}

/** 首页用的齿轮：设置只记在本机，进房间就生效 */
export function HomeSettings() {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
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
