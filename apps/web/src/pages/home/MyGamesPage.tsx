import { useEffect, useState } from 'preact/hooks';
import {
  gradeGame,
  movesFromString,
  MY_GAME_TITLE_MAX,
  MY_GAMES_LIMIT,
  unpackAnalysis,
  type MyGame,
  type Stone,
} from '@renju/core';
import { myGames } from '../../store/index.ts';
import { Board } from '../../components/Board.tsx';
import { useSite } from '../../site.ts';
import { Presence } from '../../components/Presence.tsx';
import { Link } from 'wouter-preact';

function formatDate(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return `今天 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function analysisSummary(g: MyGame, cfg: Parameters<typeof gradeGame>[3]): string | null {
  if (!g.analysis) return null;
  const moves = movesFromString(g.moves, g.size);
  const unpacked = unpackAnalysis(g.rule, moves, g.analysis, g.size);
  if (!unpacked) return '已分析';
  const report = gradeGame(moves, unpacked.scan, Math.min(3, moves.length), cfg);
  let blackM = 0;
  let whiteM = 0;
  let good = 0;
  for (const k of report.keys) {
    if (k.kind === 'good') good++;
    else if (k.kind === 'mistake' || k.kind === 'blunder') {
      if (k.side === 0) blackM++;
      else whiteM++;
    }
  }
  return `已分析 · 黑失误 ${blackM} · 白失误 ${whiteM} · 好手 ${good}`;
}

export function MyGamesPage({ onBack }: { onBack: () => void }) {
  const site = useSite();
  const [items, setItems] = useState<MyGame[] | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<MyGame | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deleting, setDeleting] = useState<MyGame | null>(null);

  const load = () => {
    void myGames.list().then(setItems);
  };

  useEffect(() => {
    load();
  }, []);

  const confirmRename = async () => {
    if (!renaming) return;
    const title = renameText.trim().slice(0, MY_GAME_TITLE_MAX);
    if (!title) return;
    await myGames.put({ ...renaming, title, updatedAt: Date.now() });
    setRenaming(null);
    load();
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    await myGames.remove(deleting.id);
    setDeleting(null);
    load();
  };

  return (
    <div class="page" style={{ paddingBottom: 'calc(24px + env(safe-area-inset-bottom))' }}>
      <header class="topbar">
        <button type="button" class="btn btn-sm" style={{ border: 'none', background: 'transparent', padding: '0 8px 0 0' }} onClick={onBack}>
          ‹ 我的
        </button>
        <span class="bold grow" style={{ fontSize: '16px' }}>我的棋谱</span>
        {items !== null ? <span class="tiny muted num">{items.length} / {MY_GAMES_LIMIT}</span> : null}
      </header>

      <div class="stack" style={{ padding: '12px 16px', gap: '10px' }}>
        {items === null ? <span class="small muted">加载中…</span> : null}

        {items !== null && items.length === 0 ? (
          <div class="card stack" style={{ padding: '32px 20px', alignItems: 'center', gap: '12px', textAlign: 'center' }}>
            <span class="small muted" style={{ lineHeight: 1.6 }}>
              还没有存过棋谱。在复盘推演里摆好或识谱以后，点最下面的「存到我的棋谱」。
            </span>
            <Link href="/study" class="btn btn-primary btn-sm">去复盘推演</Link>
          </div>
        ) : null}

        {(items ?? []).map((g) => {
          const moves = (() => {
            try {
              return movesFromString(g.moves, g.size);
            } catch {
              return [];
            }
          })();
          const stones = moves.map((m, i) => ({ x: m.x, y: m.y, stone: (i % 2 === 0 ? 'black' : 'white') as Stone }));
          const summary = analysisSummary(g, site.bots.gameAnalysis);
          return (
            <div key={g.id} class="card row" style={{ padding: '10px 12px', gap: '12px', alignItems: 'center', position: 'relative' }}>
              <Link
                href={`/study?my=${encodeURIComponent(g.id)}`}
                class="row grow"
                style={{ gap: '12px', minWidth: 0, textDecoration: 'none', color: 'inherit' }}
              >
                <div style={{ width: '56px', height: '56px', flex: 'none', pointerEvents: 'none', borderRadius: '4px', overflow: 'hidden' }}>
                  <Board size={g.size ? { w: g.size, h: g.size } : undefined} stones={stones} bans={movesFromString(g.walls ?? '', g.size).map((w) => ({ ...w, stone: 'both' }))} showNumbers={false} />
                </div>
                <div class="stack grow" style={{ gap: '3px', minWidth: 0 }}>
                  <span class="bold" style={{ fontSize: '15px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {g.title}
                  </span>
                  <span class="tiny muted">{formatDate(g.savedAt)} · {moves.length} 手 · {g.rule === 'renju' ? '有禁手' : '无禁手'}{g.size ? ` · ${g.size} 路` : ''}{g.walls ? ' · 有禁点' : ''}</span>
                  {summary ? <span class="tiny" style={{ color: 'var(--ok)' }}>{summary}</span> : null}
                </div>
              </Link>
              <button
                type="button"
                class="icon-btn"
                aria-label="更多操作"
                style={{ margin: 0, width: '36px', height: '36px', flex: 'none', color: 'var(--muted)' }}
                onClick={() => setMenuId(menuId === g.id ? null : g.id)}
              >
                ⋯
              </button>
              {menuId === g.id ? (
                <div class="overlay" style={{ background: 'transparent' }} onClick={() => setMenuId(null)}>
                  <div
                    class="card stack"
                    style={{ position: 'fixed', right: '20px', top: '50%', transform: 'translateY(-50%)', minWidth: '140px', padding: '6px', gap: '2px', boxShadow: '0 10px 28px rgba(0,0,0,0.18)' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      class="btn btn-sm"
                      style={{ border: 'none', justifyContent: 'flex-start' }}
                      onClick={() => {
                        setMenuId(null);
                        setRenameText(g.title);
                        setRenaming(g);
                      }}
                    >
                      改名
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      style={{ border: 'none', justifyContent: 'flex-start', color: '#b42318' }}
                      onClick={() => {
                        setMenuId(null);
                        setDeleting(g);
                      }}
                    >
                      删除
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}

        <div class="tiny muted" style={{ textAlign: 'center', padding: '8px 0 0' }}>
          存在这台手机的浏览器里，清理浏览器数据会丢
        </div>
      </div>

      <Presence show={!!renaming}>
        {() =>
          renaming ? (
            <div class="overlay" onClick={() => setRenaming(null)}>
              <form
                class="dialog"
                role="dialog"
                aria-modal="true"
                aria-label="修改标题"
                onClick={(e) => e.stopPropagation()}
                onSubmit={(e) => {
                  e.preventDefault();
                  void confirmRename();
                }}
              >
                <span class="bold" style={{ fontSize: '16px' }}>修改标题</span>
                <input
                  class="input"
                  maxLength={MY_GAME_TITLE_MAX}
                  value={renameText}
                  autoFocus
                  onInput={(e) => setRenameText((e.currentTarget as HTMLInputElement).value)}
                />
                <div class="row" style={{ gap: '8px' }}>
                  <button type="button" class="btn grow" onClick={() => setRenaming(null)}>取消</button>
                  <button type="submit" class="btn btn-primary grow" disabled={!renameText.trim()}>保存</button>
                </div>
              </form>
            </div>
          ) : null
        }
      </Presence>

      <Presence show={!!deleting}>
        {() =>
          deleting ? (
            <div class="overlay" onClick={() => setDeleting(null)}>
              <div class="dialog" role="dialog" aria-modal="true" aria-label="删除棋谱" onClick={(e) => e.stopPropagation()}>
                <span class="bold" style={{ fontSize: '16px' }}>删掉这份棋谱？</span>
                <span class="small muted">分析结果也会一起删掉。</span>
                <div class="row" style={{ gap: '8px' }}>
                  <button type="button" class="btn grow" onClick={() => setDeleting(null)}>取消</button>
                  <button type="button" class="btn btn-primary grow" style={{ background: '#b42318', borderColor: '#b42318' }} onClick={() => void confirmDelete()}>
                    删除
                  </button>
                </div>
              </div>
            </div>
          ) : null
        }
      </Presence>
    </div>
  );
}
