import { useEffect, useState } from 'preact/hooks';
import { getRule, OPENINGS, type OpenRoomSummary } from '@renju/core';
import { getRecentRooms, getUserId } from '../identity.ts';
import { Logo } from '../components/Logo.tsx';

type Filter = 'all' | 'waiting' | 'playing';

function goRoom(id: string) {
  location.href = `/r/${id}`; // 整页跳转，保证转发的是房间链接
}

function timeLabel(at: number): string {
  const d = new Date(at);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return `今天 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function Home() {
  const [roomNo, setRoomNo] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [rooms, setRooms] = useState<OpenRoomSummary[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const recent = getRecentRooms();

  useEffect(() => {
    document.title = '五子棋联机';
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

  const create = async () => {
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: getUserId() }) });
      const data = (await res.json()) as { roomId?: string; error?: string };
      if (!res.ok || !data.roomId) throw new Error(data.error === 'rate-limit' ? '创建太频繁，请稍后再试' : '创建失败，请重试');
      goRoom(data.roomId);
    } catch (e) {
      setError((e as Error).message);
      setCreating(false);
    }
  };

  const canJoin = /^\d{6}$/.test(roomNo);
  const shown = (rooms ?? []).filter((r) => filter === 'all' || r.status === filter);

  return (
    <div class="page" style={{ padding: '24px 20px 32px', gap: '22px' }}>
      <header class="row" style={{ gap: '12px' }}>
        <Logo />
        <div class="stack" style={{ gap: 0 }}>
          <h1 style={{ margin: 0, fontSize: '24px' }}>五子棋联机</h1>
          <span class="small muted">点开链接就能下，多人组队也行</span>
        </div>
      </header>

      <button class="btn btn-primary" style={{ minHeight: '84px', justifyContent: 'space-between', padding: '0 20px', borderRadius: '16px' }} onClick={create} disabled={creating}>
        <span class="stack" style={{ gap: '4px', alignItems: 'flex-start' }}>
          <span style={{ fontSize: '20px' }}>{creating ? '正在创建…' : '创建房间'}</span>
          <span class="small" style={{ fontWeight: 400, color: '#d8d3c8' }}>
            默认 1 对 1 · 无禁手 · 局时 10 分钟
          </span>
        </span>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      {error ? <div class="banner" style={{ margin: 0 }}>{error}</div> : null}

      <form
        class="stack"
        style={{ gap: '8px' }}
        onSubmit={(e) => {
          e.preventDefault();
          if (canJoin) goRoom(roomNo);
        }}
      >
        <label for="roomNo" class="bold" style={{ fontSize: '14px' }}>
          输入房间号加入
        </label>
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
      </form>

      {recent.length > 0 ? (
        <section class="stack">
          <div class="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0, fontSize: '16px' }}>最近进过的房间</h2>
            <span class="tiny muted">保存在本机</span>
          </div>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            {recent.map((r) => (
              <a key={r.id} href={`/r/${r.id}`} class="card stack" style={{ gap: '2px', padding: '10px 14px', minWidth: '100px' }}>
                <span class="bold" style={{ fontSize: '16px', letterSpacing: '1px' }}>{r.id}</span>
                <span class="tiny muted">{timeLabel(r.at)}</span>
              </a>
            ))}
          </div>
        </section>
      ) : null}

      <section class="stack">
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
        {rooms !== null && shown.length === 0 ? <span class="small muted">现在没有开放的房间，创建一个吧</span> : null}
        {shown.map((r) => (
          <a key={r.id} href={`/r/${r.id}`} class="card row" style={{ padding: '12px 14px', gap: '12px' }}>
            <span class="stack grow" style={{ gap: '4px' }}>
              <span class="row">
                <span class="bold" style={{ fontSize: '16px', letterSpacing: '1px' }}>{r.id}</span>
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
                甲 {r.seated[0]}/{r.teamSizes[0]} · 乙 {r.seated[1]}/{r.teamSizes[1]}
              </span>
              <span class="tiny muted">观战 {r.spectators}</span>
            </span>
          </a>
        ))}
      </section>
    </div>
  );
}
