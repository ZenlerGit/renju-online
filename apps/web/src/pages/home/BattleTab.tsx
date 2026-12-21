import { useEffect, useState } from 'preact/hooks';
import { getRule, OPENINGS, type OpenRoomSummary, type SiteConfig } from '@renju/core';
import { getRecentRooms } from '../../identity.ts';
import { Logo } from '../../components/Logo.tsx';
import { HomeSettings } from '../../components/Settings.tsx';
import { setMode, useMode } from '../../mode.ts';

type Filter = 'all' | 'waiting' | 'playing';

function timeLabel(at: number): string {
  const d = new Date(at);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return `今天 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function BattleTab({
  site,
  creating,
  error,
  onOpenCreate,
  onJoinRoom,
}: {
  site: SiteConfig;
  creating: boolean;
  error: string;
  onOpenCreate: () => void;
  onJoinRoom: (roomId: string, byId?: boolean) => void;
}) {
  const [roomNo, setRoomNo] = useState('');
  const [rooms, setRooms] = useState<OpenRoomSummary[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const recent = getRecentRooms();

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/rooms/open')
        .then((r) => r.json())
        .then((d: { rooms: OpenRoomSummary[] }) => alive && setRooms(d.rooms))
        .catch(() => alive && setRooms([]));
    load();
    const t = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const mode = useMode(site);
  const canJoin = /^\d{6}$/.test(roomNo);
  const shown = (rooms ?? []).filter((r) => filter === 'all' || r.status === filter);

  return (
    <div class="tab-pane stack" style={{ gap: '12px' }}>
      <header class="row" style={{ gap: '12px', padding: '4px 0 2px' }}>
        <Logo />
        <div class="stack grow" style={{ gap: 0, minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: '21px', whiteSpace: 'nowrap' }}>五子棋多人混战</h1>
          <span class="small muted">{site.texts.slogan}</span>
        </div>
        <HomeSettings />
      </header>

      {mode === 'simple' ? (
        <div class="mode-bar simple">
          <span class="grow"><b>简易模式</b> · 选项少，上手快</span>
          <button type="button" class="btn btn-sm" onClick={() => setMode('full')}>切到完整模式 ›</button>
        </div>
      ) : (
        <div class="mode-bar">
          <span class="grow small muted">完整模式</span>
          <button type="button" class="btn btn-sm" onClick={() => setMode('simple')}>切回简易模式</button>
        </div>
      )}

      <button class="tile tile-hero tile-home-hero" onClick={onOpenCreate} disabled={creating} data-guide="create">
        <span class="tile-art tile-art-sm" aria-hidden="true"><i /><i /><i /><i /><i /></span>
        <span class="tile-text">
          <span class="tile-title sm">{creating ? '正在创建…' : '创建房间'}</span>
          <span class="tile-sub">选规则、计时和人数，可以加机器人</span>
        </span>
      </button>

      {error ? <div class="banner" style={{ margin: 0 }}>{error}</div> : null}

      <form
        class="stack glass-panel"
        data-guide="join"
        style={{ gap: '8px' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (canJoin) onJoinRoom(roomNo, true);
        }}
      >
        <label for="roomNo" class="bold" style={{ fontSize: '14px' }}>
          输入房间号加入
        </label>
        <span class="tiny muted" style={{ marginTop: '-4px' }}>
          有空位就直接入座；好友正在对局时，加入后可以观战
        </span>
        <div class="row">
          <input
            id="roomNo"
            class="input grow"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder="6 位数字"
            value={roomNo}
            onInput={(e) => setRoomNo((e.currentTarget as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))}
            style={{ fontSize: '18px', letterSpacing: '4px' }}
          />
          <button class="btn btn-blue" type="submit" disabled={!canJoin} style={{ height: '48px' }}>
            加入
          </button>
        </div>
        {recent.length > 0 ? (
          <div class="recent-rooms" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
            <span class="tiny muted">最近进过的房间</span>
            {recent.slice(0, 3).map((r) => (
              <a
                key={r.id}
                href={`/r/${r.id}`}
                class="btn btn-sm"
                style={{ textDecoration: 'none', minHeight: '30px', padding: '0 10px' }}
                title={`${timeLabel(r.at)}进过`}
              >
                {r.name || `房间 ${r.id}`}
              </a>
            ))}
          </div>
        ) : null}
      </form>

      <section class="stack" style={{ gap: '10px', marginTop: '4px' }}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '16px' }}>开放房间</h2>
          <div class="row" style={{ gap: '6px' }}>
            {(
              [
                ['all', '全部'],
                ['waiting', '等待中'],
                ['playing', '对局中'],
              ] as [Filter, string][]
            ).map(([id, label]) => (
              <button key={id} class={`chip btn-sm${filter === id ? ' on' : ''}`} style={{ minHeight: '32px' }} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {rooms === null ? <span class="small muted">加载中…</span> : null}
        {rooms !== null && shown.length === 0 ? (
          <div class="card row" style={{ padding: '14px 16px', justifyContent: 'space-between' }}>
            <span class="small muted">现在没有开放的房间</span>
            <button type="button" class="btn btn-sm" onClick={onOpenCreate} disabled={creating}>
              创建一个
            </button>
          </div>
        ) : null}
        {shown.map((r) => (
          <a key={r.id} href={`/r/${r.id}`} class="card row" style={{ padding: '12px 14px', gap: '12px' }}>
            <span class="stack grow" style={{ gap: '4px' }}>
              <span class="row">
                <span class="bold" style={{ fontSize: '16px' }}>{r.name || `房间 ${r.id}`}</span>
                <span
                  class="tiny"
                  style={{
                    padding: '1px 8px',
                    borderRadius: '999px',
                    background: r.status === 'playing' ? 'var(--warn-bg)' : 'var(--ok-bg)',
                    color: r.status === 'playing' ? 'var(--warn)' : 'var(--ok)',
                  }}
                >
                  {r.status === 'playing' ? '对局中' : '等待中'}
                </span>
              </span>
              <span class="small muted">
                {getRule(r.rule).name}
                {r.opening !== 'none' ? ` · ${OPENINGS.find((o) => o.id === r.opening)?.name}` : ''}
              </span>
            </span>
            <span class="stack" style={{ gap: '2px', alignItems: 'flex-end' }}>
              <span class="small">
                {r.teamSizes[0]}v{r.teamSizes[1]} · {r.status === 'playing' ? '对局中' : '等待中'} {r.seated[0] + r.seated[1]}/{r.teamSizes[0] + r.teamSizes[1]}
              </span>
              <span class="tiny muted">观战 {r.spectators}</span>
            </span>
          </a>
        ))}
      </section>

      <div class="watermark" style={{ padding: '8px 0 0' }}>{site.texts.watermark}</div>
    </div>
  );
}
