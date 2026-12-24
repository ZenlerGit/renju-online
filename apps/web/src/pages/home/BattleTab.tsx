import { useEffect, useState } from 'preact/hooks';
import { decodeBoard, DUO_NAMES, getRule, type OpenRoomSummary, type SiteConfig } from '@renju/core';
import { getAvatar, getNickname, getRecentRooms } from '../../identity.ts';
import { APP_VERSION } from '../../version.ts';
import { HomeSettings } from '../../components/Settings.tsx';
import { AvatarCircle, ProfileDialog, saveProfile } from '../../components/Profile.tsx';
import { MiniBoard } from '../../components/MiniBoard.tsx';
import { ModeSwitchDialog } from '../../components/ModeSwitch.tsx';
import { Presence } from '../../components/Presence.tsx';
import { useMode } from '../../mode.ts';
import { NAMED_EVENT } from '../../components/NicknameGate.tsx';
import './battle.css';

function greeting(h = new Date().getHours()): string {
  return h >= 5 && h < 11 ? '早上好' : h >= 11 && h < 13 ? '中午好' : h >= 13 && h < 18 ? '下午好' : '晚上好';
}

/** 正在开的房间：每 10 秒取一次；页面切到后台不取，回来马上取一次 */
function useOpenRooms(): OpenRoomSummary[] | null {
  const [rooms, setRooms] = useState<OpenRoomSummary[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      fetch('/api/rooms/open')
        .then((r) => r.json())
        .then((d: { rooms: OpenRoomSummary[] }) => alive && setRooms(d.rooms))
        .catch(() => alive && setRooms((old) => old ?? []));
    };
    load();
    const t = setInterval(load, 10_000);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);
  return rooms;
}

function RoomCard({ r }: { r: OpenRoomSummary }) {
  const total = r.teamSizes[0] + r.teamSizes[1];
  const playing = r.status === 'playing';
  const rule = r.duo ? DUO_NAMES[r.duo] : `${r.teamSizes[0]}v${r.teamSizes[1]} · ${getRule(r.rule).name}`;
  return (
    <a href={`/r/${r.id}`} class="bt-room">
      <span class="bt-room-board">
        <MiniBoard stones={r.board ? decodeBoard(r.board) : []} />
      </span>
      <span class="bt-room-mid">
        <b>{r.name || (r.hostName ? `${r.hostName}的房间` : `房间 ${r.id}`)}</b>
        <span class="bt-room-rule">{rule}</span>
        <span class={`bt-room-st${playing ? ' on' : ''}`}>
          <i aria-hidden="true" />
          {playing ? `对局中 · 第 ${r.moveCount} 手` : `等待中 · ${r.seated[0] + r.seated[1]}/${total} 人`}
        </span>
      </span>
      <span class="bt-room-avs" aria-label={r.players.map((p) => p.nickname).join('、')}>
        {r.players.slice(0, 4).map((p, i) => (
          <AvatarCircle key={i} avatar={p.avatar} name={p.nickname} size={30} color="#5d7a6c" />
        ))}
      </span>
    </a>
  );
}

/** 输房间号加入 */
function JoinDialog({ onClose, onJoin }: { onClose: () => void; onJoin: (id: string) => void }) {
  const [no, setNo] = useState('');
  const ok = /^\d{6}$/.test(no);
  return (
    <div class="overlay" onClick={onClose}>
      <form
        class="dialog"
        role="dialog"
        aria-label="加入房间"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) onJoin(no);
        }}
      >
        <span class="bold" style={{ fontSize: '18px' }}>加入房间</span>
        <span class="small muted">输入朋友发来的 6 位房间号；有空位直接坐下，在下棋就观战</span>
        <input class="input" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="6 位数字" autoFocus value={no} onInput={(e) => setNo((e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))} style={{ fontSize: '20px', letterSpacing: '6px', textAlign: 'center' }} />
        <div class="row">
          <button type="button" class="btn grow" onClick={onClose}>取消</button>
          <button type="submit" class="btn btn-primary grow" disabled={!ok}>加入</button>
        </div>
      </form>
    </div>
  );
}

/** 首页对战页：简易模式和完整模式同一套样子，顶栏和切换按钮不同（见 docs/规划-简易与完整模式界面.md 第二节） */
export function BattleTab({ site, creating, error, onOpenCreate, onOpenDuo, onJoinRoom }: { site: SiteConfig; creating: boolean; error: string; onOpenCreate: () => void; onOpenDuo: () => void; onJoinRoom: (roomId: string, byId?: boolean) => void }) {
  const mode = useMode(site);
  const simple = mode === 'simple';
  const rooms = useOpenRooms();
  const recent = getRecentRooms();
  const [name, setName] = useState(getNickname);
  const [avatar, setAvatarS] = useState(getAvatar);
  const [profile, setProfile] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [switchTo, setSwitchTo] = useState<'simple' | 'full' | null>(null);
  useEffect(() => {
    const on = () => setName(getNickname());
    addEventListener(NAMED_EVENT, on);
    return () => removeEventListener(NAMED_EVENT, on);
  }, []);

  return (
    <div class="tab-pane bt">
      {simple ? (
        <header class="bt-head">
          <button class="bt-me" aria-label="改名和换头像" onClick={() => setProfile(true)}>
            <AvatarCircle avatar={avatar} name={name} size={44} color="#c58b3a" />
            <span>
              <small>{name}，{greeting()}</small>
              <b>来一局？</b>
            </span>
          </button>
          <span class="grow" />
          <span class="bt-plate light">简易模式</span>
          <span class="bt-gear"><HomeSettings /></span>
        </header>
      ) : (
        <header class="bt-head">
          <span class="bt-logo">五子棋多人混战</span>
          <span class="grow" />
          <span class="bt-plate dark">完整模式</span>
          <span class="bt-gear"><HomeSettings /></span>
        </header>
      )}

      {simple ? (
        <>
          <button class="bt-unlock" onClick={() => setSwitchTo('full')}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#f2b84b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3" /></svg>
            <span class="grow">
              <b>切到完整模式</b>
              <small>解锁战绩、复盘分析、残局和更多规则</small>
            </span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f6d48a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
          </button>
          <div class="bt-hero">
            <h1>五子棋 多人混战</h1>
            <p>{site.texts.slogan}</p>
          </div>
        </>
      ) : (
        <div class="bt-slogan">
          <span class="grow">{site.texts.slogan}</span>
          <button class="bt-to-simple" onClick={() => setSwitchTo('simple')}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3" /></svg>
            切到简易模式
          </button>
        </div>
      )}

      <div class="bt-actions">
        <button class="bt-create" onClick={onOpenCreate} disabled={creating} data-guide="create">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          <span>
            <b>{creating ? '正在创建…' : '创建房间'}</b>
            <small>可以加机器人</small>
          </span>
        </button>
        <button class="bt-join" onClick={() => setJoinOpen(true)} data-guide="join">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v16h-6" /><path d="M4 12h11M11 8l4 4-4 4" /></svg>
          <span>
            <b>加入房间</b>
            <small>输房间号</small>
          </span>
        </button>
      </div>
      {site.duo.modes.length ? (
        <button class="bt-duo" onClick={onOpenDuo} disabled={creating}>
          <span aria-hidden="true">👥</span>
          <b>趣味玩法</b>
          <small>搅局：两人合下一方，真假点猜着下</small>
        </button>
      ) : null}
      {error ? <div class="banner" style={{ margin: 0 }}>{error}</div> : null}

      {recent.length ? (
        <div class="bt-recent">
          <span>最近进过</span>
          {recent.slice(0, 3).map((r) => (
            <a key={r.id} href={`/r/${r.id}`}>{r.name || r.id}</a>
          ))}
        </div>
      ) : null}

      <div class="bt-sec">
        <b>正在开的房间</b>
        <small>棋盘每 10 秒更新</small>
      </div>
      <div class="bt-rooms">
        {rooms === null ? <span class="bt-empty">加载中…</span> : null}
        {rooms !== null && rooms.length === 0 ? (
          <button class="bt-empty-card" onClick={onOpenCreate} disabled={creating}>现在没有开着的房间，点这里开一个</button>
        ) : null}
        {(rooms ?? []).map((r) => (
          <RoomCard key={r.id} r={r} />
        ))}
      </div>

      <div class="bt-mark">{site.texts.watermark} · {APP_VERSION}</div>

      <Presence show={profile}>
        {() => (
          <ProfileDialog
            name={name}
            avatar={avatar}
            onClose={() => setProfile(false)}
            onSave={(n, a) => {
              const saved = saveProfile(n, a);
              if (saved.name) setName(saved.name);
              setAvatarS(saved.avatar);
              setProfile(false);
            }}
          />
        )}
      </Presence>
      {joinOpen ? <JoinDialog onClose={() => setJoinOpen(false)} onJoin={(id) => onJoinRoom(id, true)} /> : null}
      {switchTo ? <ModeSwitchDialog to={switchTo} onClose={() => setSwitchTo(null)} /> : null}
    </div>
  );
}
