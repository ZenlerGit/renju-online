import { useEffect, useState } from 'preact/hooks';
import {
  beijingDay,
  favoriteGameId,
  type RuleId,
} from '@renju/core';
import { useBind } from '../../components/BindEmail.tsx';
import { authHeaders, ensureAccount } from '../../identity.ts';
import { getStore, StoreFullError } from '../../store/index.ts';

interface PlayerGameRow {
  id: string;
  roomId: string;
  number: number;
  rule: RuleId;
  teamSizes: [number, number];
  myTeam: 0 | 1;
  moves: number;
  result: { kind: 'win'; winner: 0 | 1; reason?: string } | { kind: 'draw'; reason?: string } | null;
  startedAt: number;
  endedAt: number | null;
  teammates: string[];
  opponents: string[];
  analyzed: boolean;
}

const PAGE_SIZE = 20;

const pad = (n: number) => String(n).padStart(2, '0');
function timeLabel(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function dayHeading(day: string): string {
  const today = beijingDay();
  if (day === today) return '今天';
  const yesterday = beijingDay(Date.now() - 86_400_000);
  if (day === yesterday) return '昨天';
  return day;
}

function resultBadge(g: PlayerGameRow): { text: string; color: string } {
  if (!g.result) return { text: '未完', color: 'var(--muted)' };
  if (g.result.kind === 'draw') return { text: '和', color: 'var(--muted)' };
  return g.result.winner === g.myTeam
    ? { text: '胜', color: 'var(--ok)' }
    : { text: '负', color: '#b42318' };
}

function ruleShort(rule: RuleId): string {
  if (rule === 'freestyle') return '无禁手';
  if (rule === 'renju') return '有禁手';
  if (rule === 'reverse') return '反向';
  if (rule === 'six') return '六子棋';
  return rule;
}

export function RecordsPage({ onBack }: { onBack: () => void }) {
  const [games, setGames] = useState<PlayerGameRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [favGames, setFavGames] = useState<Set<string>>(new Set());

  const flash = (msg: string) => {
    setToast(msg);
    if (msg) window.setTimeout(() => setToast(''), 2400);
  };

  useEffect(() => {
    void getStore().favorites.list().then((list) => {
      setFavGames(new Set(list.filter((x) => x.kind === 'game').map((x) => x.gameId)));
    });
  }, []);

  const fetchGames = async (before?: number) => {
    try {
      await ensureAccount();
      const headers = authHeaders();
      if (!headers['x-device-key']) {
        setError('当前无法连接服务器');
        setLoading(false);
        return;
      }
      const qs = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (before != null) qs.set('before', String(before));
      const r = await fetch(`/api/me/games?${qs.toString()}`, { headers });
      if (!r.ok) {
        setError('加载战绩失败');
        setLoading(false);
        setLoadingMore(false);
        return;
      }
      const data = (await r.json()) as { games?: PlayerGameRow[] };
      const list = data.games ?? [];
      setGames((prev) => (before != null ? [...prev, ...list] : list));
      setHasMore(list.length >= PAGE_SIZE);
      setError('');
      if (list.length) void askBind('records');
    } catch {
      setError('网络不太好，稍后再试');
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  };

  const [bindTip, askBind] = useBind(() => void fetchGames());
  useEffect(() => {
    void fetchGames();
  }, []);

  const toggleFavGame = async (g: PlayerGameRow) => {
    const fid = favoriteGameId(g.id);
    const store = getStore().favorites;
    if (favGames.has(g.id)) {
      await store.remove(fid);
      setFavGames((prev) => {
        const next = new Set(prev);
        next.delete(g.id);
        return next;
      });
      flash('已取消收藏');
      return;
    }
    try {
      const now = Date.now();
      const oppText = g.opponents.length ? g.opponents.join('、') : '对手';
      await store.put({
        id: fid,
        kind: 'game',
        gameId: g.id,
        roomId: g.roomId,
        number: g.number,
        title: `对 ${oppText} · 第 ${g.number} 局`,
        savedAt: now,
        updatedAt: now,
      });
      setFavGames((prev) => new Set(prev).add(g.id));
      flash('已收藏对局');
    } catch (e) {
      if (e instanceof StoreFullError) flash(e.message);
    }
  };

  // 按北京日期分组
  const groupedGames: { day: string; items: PlayerGameRow[] }[] = [];
  for (const g of games) {
    const day = beijingDay(g.startedAt);
    const last = groupedGames[groupedGames.length - 1];
    if (last && last.day === day) last.items.push(g);
    else groupedGames.push({ day, items: [g] });
  }

  return (
    <div class="page" style={{ paddingBottom: 'calc(28px + env(safe-area-inset-bottom))' }}>
      <header class="topbar">
        <button type="button" class="btn btn-sm" style={{ border: 'none', background: 'transparent', padding: '0 8px 0 0' }} onClick={onBack}>
          ‹ 我的
        </button>
        <span class="bold grow" style={{ fontSize: '16px' }}>战绩</span>
      </header>
      {bindTip}

      <div class="stack" style={{ padding: '12px 14px', gap: '12px' }}>
        {loading ? (
          <div class="small muted" style={{ padding: '32px 0', textAlign: 'center' }}>加载中…</div>
        ) : error ? (
          <div class="small muted" style={{ padding: '32px 0', textAlign: 'center' }}>{error}</div>
        ) : games.length === 0 ? (
          <div class="card stack" style={{ padding: '28px 16px', alignItems: 'center', gap: '6px' }}>
            <span class="bold small">还没有对局记录</span>
            <span class="tiny muted">和朋友下完一局就会记在这里</span>
          </div>
        ) : (
          <>
            {groupedGames.map((grp) => (
              <div key={grp.day} class="stack" style={{ gap: '6px' }}>
                <span class="tiny muted" style={{ paddingLeft: '4px' }}>{dayHeading(grp.day)}</span>
                <div class="card me-list">
                  {grp.items.map((g) => {
                    const badge = resultBadge(g);
                    const oppText = g.opponents.length ? g.opponents.join('、') : '对手';
                    const mateText = g.teammates.length ? `（与 ${g.teammates.join('、')}）` : '';
                    const starred = favGames.has(g.id);
                    return (
                      <div key={g.id} class="row" style={{ padding: '10px 12px', gap: '10px', borderBottom: '1px solid var(--line)' }}>
                        <span class="bold" style={{ color: badge.color, width: '24px', textAlign: 'center', flexShrink: 0 }}>
                          {badge.text}
                        </span>
                        <a
                          href={`/r/${encodeURIComponent(g.roomId)}?g=${encodeURIComponent(g.id)}`}
                          class="stack grow"
                          style={{ gap: '2px', color: 'var(--ink)', textDecoration: 'none', minWidth: 0 }}
                        >
                          <span class="small bold" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            对 {oppText}{mateText}
                          </span>
                          <span class="tiny muted">
                            {ruleShort(g.rule)} · {g.moves} 手 · {timeLabel(g.startedAt)}
                            {g.analyzed ? ' · 已分析' : ''}
                          </span>
                        </a>
                        <button
                          type="button"
                          class="btn btn-sm"
                          style={{ minWidth: '34px', padding: '0 8px', background: 'transparent', border: 'none', fontSize: '18px', color: starred ? '#eab308' : 'var(--muted)' }}
                          aria-label={starred ? '取消收藏' : '收藏这局'}
                          onClick={() => void toggleFavGame(g)}
                        >
                          {starred ? '★' : '☆'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {hasMore ? (
              <button
                type="button"
                class="btn"
                disabled={loadingMore}
                onClick={() => {
                  const last = games[games.length - 1];
                  if (!last) return;
                  setLoadingMore(true);
                  void fetchGames(last.startedAt);
                }}
              >
                {loadingMore ? '加载中…' : '加载更多'}
              </button>
            ) : null}
          </>
        )}

        {toast ? (
          <div class="tiny" style={{ color: 'var(--ok)', textAlign: 'center' }} aria-live="polite">
            {toast}
          </div>
        ) : null}
      </div>
    </div>
  );
}
