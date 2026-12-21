import { useEffect, useState } from 'preact/hooks';
import { FAVORITES_LIMIT, beijingDay, type Favorite } from '@renju/core';
import { getStore } from '../../store/index.ts';

type FavFilter = 'all' | 'game' | 'position' | 'puzzle';

const KIND_LABELS: Record<Favorite['kind'], string> = {
  game: '对局',
  position: '局面',
  puzzle: '残局',
};

function hrefOf(f: Favorite): string {
  if (f.kind === 'game') return `/r/${encodeURIComponent(f.roomId)}?g=${encodeURIComponent(f.gameId)}`;
  if (f.kind === 'position') return `/study?code=${encodeURIComponent(f.moves)}&rule=${encodeURIComponent(f.rule)}&at=${f.at}`;
  return `/endgame?puzzle=${encodeURIComponent(f.puzzleId)}`;
}

export function FavoritesPage({ onBack }: { onBack: () => void }) {
  const [items, setItems] = useState<Favorite[] | null>(null);
  const [filter, setFilter] = useState<FavFilter>('all');

  useEffect(() => {
    void getStore().favorites.list().then((list) => {
      setItems([...list].sort((a, b) => b.savedAt - a.savedAt));
    });
  }, []);

  const remove = async (id: string) => {
    await getStore().favorites.remove(id);
    setItems((prev) => (prev ? prev.filter((x) => x.id !== id) : prev));
  };

  const filtered = (items ?? []).filter((x) => filter === 'all' || x.kind === filter);

  return (
    <div class="page" style={{ paddingBottom: 'calc(28px + env(safe-area-inset-bottom))' }}>
      <header class="topbar">
        <button type="button" class="btn btn-sm" style={{ border: 'none', background: 'transparent', padding: '0 8px 0 0' }} onClick={onBack}>
          ‹ 我的
        </button>
        <span class="bold grow" style={{ fontSize: '16px' }}>收藏</span>
        <span class="tiny muted num">{items ? `${items.length}/${FAVORITES_LIMIT}` : ''}</span>
      </header>

      <div class="stack" style={{ padding: '12px 14px', gap: '12px' }}>
        <div class="row" style={{ gap: '6px' }}>
          {([
            ['all', '全部'],
            ['game', '对局'],
            ['position', '局面'],
            ['puzzle', '残局'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" class={`chip${filter === id ? ' on' : ''}`} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>

        {items === null ? (
          <div class="small muted" style={{ padding: '32px 0', textAlign: 'center' }}>加载中…</div>
        ) : filtered.length === 0 ? (
          <div class="card stack" style={{ padding: '28px 16px', alignItems: 'center', gap: '6px' }}>
            <span class="bold small">暂无收藏</span>
            <span class="tiny muted">在对局、关键手或残局题点「☆」就能收藏到这里</span>
          </div>
        ) : (
          <div class="card me-list">
            {filtered.map((f) => (
              <div key={f.id} class="row" style={{ padding: '10px 12px', gap: '10px', borderBottom: '1px solid var(--line)' }}>
                <span class="tiny muted" style={{ width: '32px', flexShrink: 0 }}>{KIND_LABELS[f.kind]}</span>
                <a href={hrefOf(f)} class="stack grow" style={{ gap: '2px', color: 'var(--ink)', textDecoration: 'none', minWidth: 0 }}>
                  <span class="small bold" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {f.title}
                  </span>
                  <span class="tiny muted">
                    {f.kind === 'position' ? `第 ${f.at} 手` : f.kind === 'puzzle' ? `等级 ${f.level}` : `房间 ${f.roomId}`}
                    {' · '}{beijingDay(f.savedAt)}
                  </span>
                </a>
                <button
                  type="button"
                  class="btn btn-sm"
                  style={{ border: 'none', background: 'transparent', color: 'var(--muted)' }}
                  onClick={() => void remove(f.id)}
                  aria-label="取消收藏"
                >
                  移除
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
