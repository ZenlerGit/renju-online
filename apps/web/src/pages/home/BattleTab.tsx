import { useEffect, useState } from 'preact/hooks';
import { decodeBoard, DUO_NAMES, getRule, type OpenRoomSummary, type SiteConfig } from '@renju/core';
import { getRecentRooms } from '../../identity.ts';
import { APP_VERSION } from '../../version.ts';
import { HomeSettings } from '../../components/Settings.tsx';
import { AvatarCircle, ProfileDialog, useProfile } from '../../components/Profile.tsx';
import { MiniBoard } from '../../components/MiniBoard.tsx';
import { ModePlate } from '../../components/ModePlate.tsx';
import { Presence } from '../../components/Presence.tsx';
import { useTip } from '../../custom/Tip.tsx';
import { useMode } from '../../mode.ts';
import { MatchCard } from '../../match/MatchCard.tsx';
import { QuickStart } from '../../match/QuickStart.tsx';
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

/** 输房间号加入：先问服务器房间还在不在，不在就在这里说，不跳走 */
function JoinDialog({ onClose, onJoin }: { onClose: () => void; onJoin: (id: string) => void }) {
  const [no, setNo] = useState('');
  const [busy, setBusy] = useState(false);
  const [tipView, setTip] = useTip();
  const ok = /^\d{6}$/.test(no);
  const join = async () => {
    setBusy(true);
    const alive = await fetch(`/api/rooms/${no}`)
      .then((r) => r.json() as Promise<{ alive: boolean }>)
      .then((d) => d.alive, () => true);
    setBusy(false);
    if (alive) onJoin(no);
    else setTip({ title: '房间不存在', text: `${no} 没有开着的房间，看看号码对不对` });
  };
  return (
    <div class="overlay" onClick={onClose}>
      {tipView ? <div onClick={(e) => e.stopPropagation()}>{tipView}</div> : null}
      <form
        class="dialog"
        role="dialog"
        aria-label="加入房间"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (ok && !busy) void join();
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
export function BattleTab({ site, creating, error, joinAsk, onOpenCreate, onOpenDuo, onJoinRoom }: { site: SiteConfig; creating: boolean; error: string; joinAsk: number; onOpenCreate: () => void; onOpenDuo: () => void; onJoinRoom: (roomId: string, byId?: boolean) => void }) {
  const mode = useMode(site);
  const simple = mode === 'simple';
  const rooms = useOpenRooms();
  const recent = getRecentRooms();
  const { name, avatar } = useProfile();
  const [profile, setProfile] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  useEffect(() => {
    if (joinAsk) setJoinOpen(true);
  }, [joinAsk]);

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
          <ModePlate mode="simple" />
          <span class="bt-gear"><HomeSettings /></span>
        </header>
      ) : (
        <header class="bt-head">
          <h1 class="bt-title">好友对战</h1>
          <span class="grow" />
          <span class="bt-gear"><HomeSettings /></span>
        </header>
      )}

      {simple ? (
        <div class="bt-hero">
          <h1>群弈五子棋</h1>
          <p>{site.texts.slogan}</p>
        </div>
      ) : null}

      <QuickStart site={site} />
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
      <MatchCard site={site} />
      {site.duo.modes.length ? (
        <button class="bt-duo" onClick={onOpenDuo} disabled={creating}>
          <span aria-hidden="true">👥</span>
          <b>趣味玩法</b>
          <small>搅局：两人合下一方，想到一块才能落子</small>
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
          <ProfileDialog onClose={() => setProfile(false)} />
        )}
      </Presence>
      {joinOpen ? <JoinDialog onClose={() => setJoinOpen(false)} onJoin={(id) => onJoinRoom(id, true)} /> : null}
    </div>
  );
}
