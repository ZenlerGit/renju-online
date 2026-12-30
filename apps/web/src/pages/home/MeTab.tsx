import { useEffect, useState } from 'preact/hooks';
import { ModeSwitchDialog } from '../../components/ModeSwitch.tsx';
import type { SiteConfig } from '@renju/core';
import { loginOpen } from '../../account.ts';
import { authHeaders, ensureAccount, getLogin } from '../../identity.ts';
import { loadPuzzleProgress } from '../../endgame/progress.ts';
import { getStore } from '../../store/index.ts';
import { useBadges } from '../../custom/api.ts';
import { AvatarCircle, ProfileDialog, useProfile } from '../../components/Profile.tsx';
import { HomeSettings } from '../../components/Settings.tsx';
import { Presence } from '../../components/Presence.tsx';
import { inAndroidApp } from '../../components/Invite.tsx';
import { APP_VERSION } from '../../version.ts';
import { subPath, type MeSubPage } from './routes.ts';
import { SIMPLE_MODE_OPEN } from '../../mode.ts';
import { go } from '../../nav.ts';
import { useEconomy } from '../../economy/api.ts';

/** 段位显示组件（做匹配前固定显示未定级） */
export function RankBadge({ label = '未定级' }: { label?: string }) {
  return <span class="tiny muted">段位 {label}</span>;
}

export function MeTab({
  site,
  onOpenSub,
  onBind,
  onStartGuide,
  onOpenFeedback,
  onOpenDownload,
}: {
  site: SiteConfig;
  onOpenSub: (page: MeSubPage, query?: string) => void;
  /** 换设备登录：弹绑邮箱 */
  onBind: () => void;
  onStartGuide: () => void;
  onOpenFeedback: () => void;
  onOpenDownload: () => void;
}) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [modeAsk, setModeAsk] = useState(false);
  const { name, avatar } = useProfile();
  const [stats, setStats] = useState<{ total: number; wins: number; losses: number; draws: number } | null>(null);
  const [puzzleLevel, setPuzzleLevel] = useState<number | null>(null);
  const [myGamesCount, setMyGamesCount] = useState<number | null>(null);
  const [favCount, setFavCount] = useState<number | null>(null);

  const login = getLogin();
  const [mailOk, setMailOk] = useState(false);
  const canLogin = !!login || (site.web.features.login && mailOk);
  useEffect(() => void loginOpen().then(setMailOk), []);

  useEffect(() => {
    void loadPuzzleProgress().then((p) => setPuzzleLevel(p.bestLevel));
    void getStore().myGames.list().then((l) => setMyGamesCount(l.length));
    void getStore().favorites.list().then((l) => setFavCount(l.filter((x) => x.kind !== 'puzzle').length));
    void ensureAccount().then((key) => {
      if (!key) return;
      fetch('/api/me/stats', { headers: authHeaders() })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { total?: number; wins?: number; losses?: number; draws?: number } | null) => {
          if (d && typeof d.total === 'number') {
            setStats({ total: d.total, wins: d.wins ?? 0, losses: d.losses ?? 0, draws: d.draws ?? 0 });
          }
        })
        .catch(() => {});
    });
  }, []);

  const [econ] = useEconomy();
  const { toReview, newResults } = useBadges();
  const news = [toReview ? `${toReview} 份待批改` : '', newResults ? `${newResults} 份新批回` : ''].filter(Boolean).join(' · ');
  /** 有动静时直接打开对应的一栏 */
  const puzzleQuery = toReview ? '?tab=mine' : newResults ? '?tab=sent' : '';

  const winRate = stats && stats.total > 0 ? `${Math.round((stats.wins / stats.total) * 100)}%` : '—';

  const navSub = (e: Event, page: MeSubPage, query?: string) => {
    e.preventDefault();
    onOpenSub(page, query);
  };

  return (
    <div class="tab-pane stack" style={{ gap: '12px' }}>
      <header class="row" style={{ justifyContent: 'flex-end', minHeight: '44px' }}>
        <HomeSettings />
      </header>

      <div class="card me-profile-card">
        <button
          type="button"
          class="me-avatar-btn"
          aria-label="更换头像"
          onClick={() => setProfileOpen(true)}
        >
          <AvatarCircle avatar={avatar} name={name} size={64} />
        </button>
        <div class="stack grow" style={{ gap: '4px', minWidth: 0 }}>
          <button
            type="button"
            class="me-name-btn"
            aria-label={`昵称：${name}，点击修改`}
            onClick={() => setProfileOpen(true)}
          >
            <span class="me-name-text">{name}</span>
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
              <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
            </svg>
          </button>
          <RankBadge />
        </div>
      </div>

      {canLogin ? (
        <div class="card me-list">
          <a href={subPath('account')} class="me-list-row" onClick={(e) => (login ? navSub(e, 'account') : (e.preventDefault(), onBind()))}>
            <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
            <span class="grow">{login ? '账号' : '换设备登录'}</span>
            <span class="tiny muted acct-email">{login}</span>
            <span class="me-list-arrow" aria-hidden="true">›</span>
          </a>
        </div>
      ) : null}

      <div class="card me-stats-row">
        <a href={subPath('records')} class="me-stat-cell" onClick={(e) => navSub(e, 'records')}>
          <span class="me-stat-num num">{stats ? stats.total : '—'}</span>
          <span class="tiny muted">对局</span>
        </a>
        <a href={subPath('records')} class="me-stat-cell" onClick={(e) => navSub(e, 'records')}>
          <span class="me-stat-num num">{winRate}</span>
          <span class="tiny muted">胜率</span>
        </a>
        <a href={subPath('puzzles')} class="me-stat-cell" onClick={(e) => navSub(e, 'puzzles')}>
          <span class="me-stat-num num">{puzzleLevel ? `${puzzleLevel}级` : '—'}</span>
          <span class="tiny muted">残局</span>
        </a>
      </div>

      {econ?.on ? (
        <div class="card me-list">
          <a href="/shop" class="me-list-row" onClick={(e) => (e.preventDefault(), go('/shop'))}>
            <span class="me-list-icon" aria-hidden="true">🛍️</span>
            <span class="grow">商城</span>
            <span class="tiny bold num">💎 {econ.wallet.diamond}　⭐ {econ.wallet.points}</span>
            <span class="me-list-arrow" aria-hidden="true">›</span>
          </a>
          {econ.pass ? (
            <a href="/shop?t=pass" class="me-list-row" onClick={(e) => (e.preventDefault(), go('/shop?t=pass'))}>
              <span class="me-list-icon" aria-hidden="true">🎫</span>
              <span class="grow">{econ.pass.season.name}通行证</span>
              <span class="tiny muted num">{econ.pass.level} 级</span>
              {econ.pass.season.levels.some((lv, i) => econ.pass!.level > i && ((lv.free && !econ.pass!.claimed.includes(`f${i + 1}`)) || (econ.pass!.paid && lv.paid && !econ.pass!.claimed.includes(`p${i + 1}`)))) ? <i class="red-dot" aria-label="有奖励没领" /> : null}
              <span class="me-list-arrow" aria-hidden="true">›</span>
            </a>
          ) : null}
        </div>
      ) : null}

      <div class="card me-list">
        <a href={subPath('records')} class="me-list-row" onClick={(e) => navSub(e, 'records')}>
          <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M4 19h16M7 16V9M12 16V5M17 16v-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
          <span class="grow">战绩</span>
          <span class="me-list-arrow" aria-hidden="true">›</span>
        </a>
        <a href={subPath('games')} class="me-list-row" onClick={(e) => navSub(e, 'games')}>
          <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8" />
            <path d="M4 10h16M10 4v16" fill="none" stroke="currentColor" stroke-width="1.6" />
          </svg>
          <span class="grow">我的棋谱</span>
          {myGamesCount !== null && myGamesCount > 0 ? <span class="tiny muted num">{myGamesCount}</span> : null}
          <span class="me-list-arrow" aria-hidden="true">›</span>
        </a>
        <a href={subPath('favorites')} class="me-list-row" onClick={(e) => navSub(e, 'favorites')}>
          <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M12 3.8l2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.6-5 2.6.9-5.6-4-3.9 5.6-.8z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
          </svg>
          <span class="grow">收藏</span>
          {favCount !== null && favCount > 0 ? <span class="tiny muted num">{favCount}</span> : null}
          <span class="me-list-arrow" aria-hidden="true">›</span>
        </a>
        <a href={`${subPath('puzzles')}${puzzleQuery}`} class="me-list-row" onClick={(e) => navSub(e, 'puzzles', puzzleQuery)}>
          <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M4 4h7a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-5a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
          </svg>
          <span class="grow">残局 {news ? <i class="red-dot" aria-hidden="true" /> : null}</span>
          {news ? <span class="tiny bold" style={{ color: 'var(--warn)' }}>{news}</span> : null}
          <span class="me-list-arrow" aria-hidden="true">›</span>
        </a>
      </div>

      <div class="stack" style={{ gap: '6px' }}>
        <span class="tiny muted" style={{ paddingLeft: '6px' }}>设置</span>
        <div class="card me-list">
          {SIMPLE_MODE_OPEN ? <button type="button" class="me-list-row" onClick={() => setModeAsk(true)}>
            <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M7 7h11l-3-3M17 17H6l3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span class="grow" style={{ textAlign: 'left' }}>界面模式</span>
            <span class="tiny muted">完整</span>
            <span class="me-list-arrow" aria-hidden="true">›</span>
          </button> : null}
        </div>
      </div>
      {modeAsk ? <ModeSwitchDialog to="simple" onClose={() => setModeAsk(false)} /> : null}

      <div class="stack" style={{ gap: '6px' }}>
        <span class="tiny muted" style={{ paddingLeft: '6px' }}>帮助与反馈</span>
        <div class="card me-list">
          <button type="button" class="me-list-row" onClick={onStartGuide}>
            <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8" />
              <path d="M9.6 9.5a2.5 2.5 0 0 1 4.9.8c0 1.6-2.5 2.1-2.5 3.6M12 17h.01" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
            </svg>
            <span class="grow" style={{ textAlign: 'left' }}>新手指引</span>
            <span class="me-list-arrow" aria-hidden="true">›</span>
          </button>
          <button type="button" class="me-list-row" onClick={onOpenFeedback}>
            <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10a1.5 1.5 0 0 1-1.5 1.5H9l-5 3.5V5.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
            </svg>
            <span class="grow" style={{ textAlign: 'left' }}>意见反馈</span>
            <span class="me-list-arrow" aria-hidden="true">›</span>
          </button>
          {inAndroidApp() ? null : (
            <button type="button" class="me-list-row" onClick={onOpenDownload}>
              <svg class="me-list-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                <path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="grow" style={{ textAlign: 'left' }}>下载到本地</span>
              <span class="me-list-arrow" aria-hidden="true">›</span>
            </button>
          )}
        </div>
      </div>

      <div class="stack" style={{ gap: '2px', paddingTop: '8px', alignItems: 'center' }}>
        <div class="watermark" style={{ padding: 0 }}>{site.texts.watermark}</div>
        <div class="tiny muted" style={{ fontSize: '10px', opacity: 0.7 }}>{APP_VERSION}</div>
      </div>

      <Presence show={profileOpen}>
        {() => (
          <ProfileDialog onClose={() => setProfileOpen(false)} />
        )}
      </Presence>
    </div>
  );
}
