import { useEffect, useState } from 'preact/hooks';
import type { OnlinePlayer } from '@renju/core';
import { call } from './kit.tsx';
import { span, spotOf } from './onlineText.ts';

const EVERY_MS = 10_000;

/** 后台「在线玩家」：现在有多少人、各在哪、在干什么；开着就每 10 秒更新，点位置只看那里的人 */
export function OnlineList({ onOut }: { onOut: () => void }) {
  const [players, setPlayers] = useState<OnlinePlayer[] | null>(null);
  const [err, setErr] = useState('');
  const [only, setOnly] = useState('');
  useEffect(() => {
    let stopped = false;
    const load = async () => {
      if (document.visibilityState === 'hidden') return;
      const r = await call<{ players: OnlinePlayer[] }>('GET', '/api/manage/online');
      if (stopped) return;
      if (r.status === 401) return onOut();
      setErr(r.ok ? '' : (r.data.error ?? '读取失败'));
      if (r.ok) setPlayers(r.data.players);
    };
    void load();
    const t = setInterval(load, EVERY_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);

  if (!players) return <p class="adm-hint">{err || '正在读取…'}</p>;
  const rows = players.map((p) => ({ p, spot: spotOf(p) }));
  const count = new Map<string, number>();
  for (const { spot } of rows) count.set(spot.where, (count.get(spot.where) ?? 0) + 1);
  const groups = [...count].sort((a, b) => b[1] - a[1]);
  const picked = count.has(only) ? only : '';
  const shown = rows.filter((r) => !picked || r.spot.where === picked);
  return (
    <div class="adm-stack">
      <div class="adm-chips">
        <button type="button" class={`adm-chip${picked ? '' : ' on'}`} aria-pressed={!picked} onClick={() => setOnly('')}>在线 <b>{players.length}</b></button>
        {groups.map(([where, n]) => (
          <button key={where} type="button" class={`adm-chip${picked === where ? ' on' : ''}`} aria-pressed={picked === where} onClick={() => setOnly(picked === where ? '' : where)}>{where} <b>{n}</b></button>
        ))}
        {err ? <span class="adm-hint" role="alert">{err}</span> : null}
      </div>
      {shown.length ? (
        <section class="adm-card adm-table-wrap">
          <table class="adm-table adm-online">
            <thead>
              <tr><th>玩家</th><th>在哪</th><th>在干什么</th><th>停在这页</th><th>来了多久</th><th>地区和设备</th></tr>
            </thead>
            <tbody>
              {shown.map(({ p, spot }) => (
                <tr key={p.no}>
                  <td><b>{p.name || '没起名'}</b><span class="adm-hint">{p.no}</span></td>
                  <td><span class="adm-tag">{spot.where}</span></td>
                  <td>
                    {spot.what}
                    {p.room ? <>　<a href={`/r/${p.room.id}`} target="_blank" rel="noopener">房间 {p.room.id}</a></> : null}
                    {p.path === '' ? <span class="adm-hint">切出去了</span> : p.idleSec !== null && p.idleSec >= 120 ? <span class="adm-hint">{span(p.idleSec)}没动</span> : null}
                  </td>
                  <td>{p.hereSec === null ? '—' : span(p.hereSec)}</td>
                  <td>{p.cameSec === null ? '—' : span(p.cameSec)}</td>
                  <td>{p.region || '—'}<span class="adm-hint">{p.device}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : <p class="adm-hint">现在没有人在线。</p>}
    </div>
  );
}
