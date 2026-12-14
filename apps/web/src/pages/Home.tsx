import { useEffect, useState } from 'preact/hooks';
import { getRule, listRules, OPENINGS, type ConfigPatch, type OpeningId, type OpenRoomSummary, type RuleId } from '@renju/core';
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

  const [showCreate, setShowCreate] = useState(false);

  const create = async (config: ConfigPatch) => {
    setCreating(true);
    setError('');
    try {
      const res = await fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: getUserId(), config }) });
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

      <button class="btn btn-primary" style={{ minHeight: '84px', justifyContent: 'space-between', padding: '0 20px', borderRadius: '16px' }} onClick={() => setShowCreate(true)} disabled={creating}>
        <span class="stack" style={{ gap: '4px', alignItems: 'flex-start' }}>
          <span style={{ fontSize: '20px' }}>{creating ? '正在创建…' : '创建房间'}</span>
          <span class="small" style={{ fontWeight: 400, color: '#d8d3c8' }}>
            选规则、计时和执色，再邀请朋友
          </span>
        </span>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      {error ? <div class="banner" style={{ margin: 0 }}>{error}</div> : null}
      {showCreate ? <CreateSheet creating={creating} onClose={() => setShowCreate(false)} onCreate={create} /> : null}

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

type HostColor = 'random' | 'black' | 'white';
const MINUTES = [3, 5, 10, 15, 20, 30];

/** 建房面板：选规则、开局、房主执色、每方局时；约战房坐满自动开局 */
function CreateSheet({ creating, onClose, onCreate }: { creating: boolean; onClose: () => void; onCreate: (c: ConfigPatch) => void }) {
  const [rule, setRule] = useState<RuleId>('freestyle');
  const [opening, setOpening] = useState<OpeningId>('none');
  const [color, setColor] = useState<HostColor>('random');
  const [minutes, setMinutes] = useState(10);
  // 有开局规则时，颜色由开局过程决定，这里只选先后手
  const colorName = opening === 'none' ? { random: '随机执色', black: '房主执黑', white: '房主执白' } : { random: '随机先手', black: '房主先手', white: '房主后手' };
  const submit = () => {
    // 房主进房后坐甲队；甲队是否先手由执色决定
    const firstTeam = color === 'black' ? 0 : color === 'white' ? 1 : Math.random() < 0.5 ? 0 : 1;
    onCreate({ teamSizes: [1, 1], rule, opening, firstTeam, clock: { gameSeconds: minutes * 60 }, autoStart: true });
  };
  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet" onClick={(e) => e.stopPropagation()}>
        <div class="row" style={{ justifyContent: 'space-between' }}>
          <span class="bold" style={{ fontSize: '17px' }}>
            创建房间
          </span>
          <button class="btn btn-sm" style={{ background: 'var(--chip)', border: 'none' }} onClick={onClose}>
            取消
          </button>
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">规则</span>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            {listRules()
              .filter((r) => r.available)
              .map((r) => (
                <button key={r.id} class={`chip${rule === r.id ? ' on' : ''}`} onClick={() => setRule(r.id)}>
                  {r.name}
                </button>
              ))}
          </div>
          <select class="input" value={opening} onChange={(e) => setOpening((e.currentTarget as HTMLSelectElement).value as OpeningId)} aria-label="开局规则">
            {OPENINGS.filter((o) => o.available).map((o) => (
              <option key={o.id} value={o.id}>
                开局规则：{o.name}
              </option>
            ))}
          </select>
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">{opening === 'none' ? '房主执色' : '房主先后手'}</span>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            {(['random', 'black', 'white'] as HostColor[]).map((c) => (
              <button key={c} class={`chip${color === c ? ' on' : ''}`} onClick={() => setColor(c)}>
                {colorName[c]}
              </button>
            ))}
          </div>
        </div>
        <div class="stack" style={{ gap: '8px' }}>
          <span class="small muted">每方局时</span>
          <div class="row" style={{ flexWrap: 'wrap' }}>
            {MINUTES.map((m) => (
              <button key={m} class={`chip${minutes === m ? ' on' : ''}`} onClick={() => setMinutes(m)}>
                {m} 分钟
              </button>
            ))}
          </div>
        </div>
        <span class="small muted">
          1 对 1 · {getRule(rule).name}
          {opening !== 'none' ? ` · ${OPENINGS.find((o) => o.id === opening)?.name}` : ''} · 每方 {minutes} 分钟 · {colorName[color]}
        </span>
        <button class="btn btn-primary" style={{ minHeight: '52px' }} disabled={creating} onClick={submit}>
          {creating ? '正在创建…' : '创建房间'}
        </button>
        <span class="tiny muted" style={{ textAlign: 'center' }}>
          好友点开链接就入座，坐满自动开局 · 多人组队可在房间里改
        </span>
      </div>
    </div>
  );
}
