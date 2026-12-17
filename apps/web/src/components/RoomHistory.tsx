import { useEffect, useState } from 'preact/hooks';
import { teamLabel, type GameSummary } from '@renju/core';

/**
 * 房间已解散：点链接（或“最近进过的房间”）进来时，列出这个房间下过的对局，点开是只读回放页。
 * 房间本身不会重新开，也不出现在开放列表里。
 */
export function RoomHistory({ roomId }: { roomId: string }) {
  const [games, setGames] = useState<GameSummary[] | null>(null);
  useEffect(() => {
    fetch(`/api/rooms/${roomId}/games`)
      .then((r) => (r.ok ? r.json() : { games: [] }))
      .then((d: { games?: GameSummary[] }) => setGames((d.games ?? []).filter((g) => g.result)))
      .catch(() => setGames([]));
  }, [roomId]);
  if (games === null) return <span class="small muted">正在查这个房间下过的对局…</span>;
  if (!games.length) return <span class="small muted">这个房间没有下完的对局</span>;
  return (
    <section class="stack" style={{ width: '100%', maxWidth: '420px', textAlign: 'left' }}>
      <span class="bold">这里下过的对局</span>
      {games.map((g) => {
        const r = g.result!;
        const names = (t: 0 | 1) => g.roster[t].map((id) => g.nicknames[id] ?? '?').join('、');
        const res = r.kind === 'draw' ? '和棋' : `${teamLabel(g.roster[r.winner], (id) => g.nicknames[id] ?? '', '')}胜`;
        return (
          <a key={g.id} href={`/g/${g.id}?back=${roomId}`} class="card stack" style={{ gap: '4px', padding: '10px 14px' }}>
            <span class="bold">
              第 {g.number} 局 · {res} · {g.moves} 手
            </span>
            <span class="tiny muted">
              {names(0)} 对 {names(1)}
              {g.openingName ? ` · ${g.openingName}` : ''}
            </span>
          </a>
        );
      })}
    </section>
  );
}
