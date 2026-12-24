import { useEffect, useState } from 'preact/hooks';
import { movesFromString, type CustomPuzzle, type MyGame, type SiteConfig, type Stone } from '@renju/core';
import { Logo } from '../../components/Logo.tsx';
import { APP_VERSION } from '../../version.ts';
import { HomeSettings } from '../../components/Settings.tsx';
import { Board } from '../../components/Board.tsx';
import { myGames, puzzleProgress } from '../../store/index.ts';
import { beijingDay } from '@renju/core';
import { listPuzzles } from '../../custom/api.ts';
import { PlazaCard } from '../../custom/parts.tsx';
import { subPath } from './routes.ts';
import { Link } from 'wouter-preact';

function shortDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function PracticeTab({ site }: { site: SiteConfig }) {
  const [recentGames, setRecentGames] = useState<MyGame[]>([]);
  const [puzzleSub, setPuzzleSub] = useState('VCF 闯关、练习、好友 PK · 三手胜');

  /** 广场上最新的和点赞最多的各一道（是同一道就只剩一道） */
  const [plaza, setPlaza] = useState<CustomPuzzle[]>([]);

  useEffect(() => {
    void Promise.all([listPuzzles({ sort: 'new', limit: '2' }), listPuzzles({ sort: 'hot', limit: '1' })])
      .then(([a, b]) => setPlaza([a.puzzles[0], b.puzzles[0]?.id === a.puzzles[0]?.id ? a.puzzles[1] : b.puzzles[0]].filter((p): p is CustomPuzzle => !!p)))
      .catch(() => undefined);
    void myGames.list().then((list) => setRecentGames(list.slice(0, 3))).catch(() => undefined);
    void puzzleProgress
      .get('me')
      .then((p) => {
        if (!p) return;
        const today = beijingDay();
        const tried = p.day === today ? p.todayTried : 0;
        if (p.totalTried > 0 || p.level > 1 || tried > 0) {
          setPuzzleSub(`当前 第 ${p.level} 级 · 今天做了 ${tried} 题`);
        }
      })
      .catch(() => undefined);
  }, []);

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

      {site.web.features.study ? (
        <Link class="tile tile-hero tile-home-hero tile-practice-study" href="/study">
          <span class="tile-practice-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="44" height="44">
              <rect x="3" y="3" width="18" height="18" rx="2.5" />
              <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
            </svg>
          </span>
          <span class="tile-text">
            <span class="tile-title sm">复盘推演</span>
            <span class="tile-sub">摆棋、识谱，让 AI 分析整盘</span>
          </span>
        </Link>
      ) : null}

      <Link class="tile tile-hero tile-home-hero tile-practice-kifu" href="/kifu">
        <span class="tile-practice-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="44" height="44">
            <path d="M6 3h9l4 4v14H6z" />
            <path d="M15 3v4h4" />
            <circle cx="10.5" cy="12" r="1.6" />
            <circle cx="14" cy="15.5" r="1.6" />
          </svg>
        </span>
        <span class="tile-text">
          <span class="tile-title sm">打谱学习</span>
          <span class="tile-sub">导入棋谱，看变化、写备注，AI 陪你研究</span>
        </span>
      </Link>

      <Link class="tile tile-hero tile-home-hero tile-practice-endgame" href="/endgame">
        <span class="tile-practice-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="44" height="44">
            <path d="M4 4h7a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z" />
            <path d="M20 4h-5a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h5z" />
          </svg>
        </span>
        <span class="tile-text">
          <span class="tile-title sm">残局挑战</span>
          <span class="tile-sub">{puzzleSub}</span>
        </span>
      </Link>

      <section class="stack" style={{ gap: '8px', marginTop: '4px' }}>
        <div class="row" style={{ gap: '14px' }}>
          <h2 class="grow" style={{ margin: 0, fontSize: '15px' }}>题目广场</h2>
          <span class="small muted">可以自己出题哦 →</span>
          <Link href="/plaza" class="small muted" style={{ textDecoration: 'none' }}>全部 ›</Link>
        </div>
        {plaza.map((p) => <PlazaCard key={p.id} p={p} />)}
      </section>

      {recentGames.length > 0 ? (
        <section class="stack" style={{ gap: '8px', marginTop: '4px' }}>
          <div class="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0, fontSize: '15px' }}>最近存的棋谱</h2>
            <Link href={subPath('games')} class="small muted" style={{ textDecoration: 'none' }}>
              全部 ›
            </Link>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }}>
            {recentGames.map((g) => {
              const moves = (() => {
                try {
                  return movesFromString(g.moves);
                } catch {
                  return [];
                }
              })();
              const stones = moves.map((m, i) => ({ x: m.x, y: m.y, stone: (i % 2 === 0 ? 'black' : 'white') as Stone }));
              return (
                <Link
                  key={g.id}
                  href={`/study?my=${encodeURIComponent(g.id)}`}
                  class="card stack"
                  style={{ padding: '6px', gap: '4px', textDecoration: 'none', color: 'inherit' }}
                >
                  <div style={{ width: '100%', aspectRatio: '1', pointerEvents: 'none', borderRadius: '4px', overflow: 'hidden' }}>
                    <Board stones={stones} showNumbers={false} />
                  </div>
                  <span class="tiny bold" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {g.title}
                  </span>
                  <span class="tiny muted" style={{ fontSize: '10px' }}>{shortDate(g.savedAt)}</span>
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}

      <div class="watermark" style={{ padding: '8px 0 0' }}>{site.texts.watermark} · {APP_VERSION}</div>
    </div>
  );
}
