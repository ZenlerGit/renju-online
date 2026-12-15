import { useEffect, useMemo, useState } from 'preact/hooks';
import { sharedResultReason, sharedResultShort, sharedRuleName, sharedTitle, type SharedGame, type SharedTeam } from '@renju/core';
import { Board } from '../components/Board.tsx';
import { OpeningBadge } from '../components/OpeningBadge.tsx';
import { matchOpeningLabel } from '@renju/core';
import { WeChatMenuArt } from '../components/Guide.tsx';
import { inWeChat } from '../components/Invite.tsx';
import { useSite } from '../site.ts';
import { StudyBoard } from '../components/Study.tsx';
import { createReview, reviewBack } from '@renju/core';
import { markShareGuideShown, sharedFrom, shareGame, shareToast } from '../shareGame.ts';
import '../gamepage.css';

/**
 * 分享出去的一盘棋：/g/<对局id>（?m=37 停在第 37 手）。
 * 只读，不连房间、不需要昵称；谁打开都是游客。
 */
type Load = { kind: 'loading' } | { kind: 'missing' } | { kind: 'error' } | { kind: 'ok'; game: SharedGame };

const pad = (n: number) => String(n).padStart(2, '0');
function dateText(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function GamePage({ gameId }: { gameId: string }) {
  const site = useSite();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [numbers, setNumbers] = useState(false);
  const [toast, setToast] = useState('');
  const from = useMemo(() => sharedFrom(gameId), [gameId]);
  const [guide, setGuide] = useState(() => !!from?.guide && inWeChat());

  useEffect(() => {
    let alive = true;
    fetch(`/api/games/${encodeURIComponent(gameId)}`)
      .then(async (r) => {
        if (!alive) return;
        if (r.status === 404) return setLoad({ kind: 'missing' });
        if (!r.ok) return setLoad({ kind: 'error' });
        const { game } = (await r.json()) as { game: SharedGame };
        const raw = new URLSearchParams(location.search).get('m');
        const m = raw === null || raw === '' ? NaN : Number(raw);
        setStep(Number.isInteger(m) && m >= 0 && m <= game.moves.length ? m : game.moves.length);
        setLoad({ kind: 'ok', game });
      })
      .catch(() => alive && setLoad({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [gameId]);

  const game = load.kind === 'ok' ? load.game : null;
  const total = game?.moves.length ?? 0;

  // 微信 ··· 分享卡片的标题取网页标题
  useEffect(() => {
    if (game) document.title = sharedTitle(game);
  }, [game]);

  // 自动播放：每 0.8 秒一手，到头停
  useEffect(() => {
    if (!playing) return;
    if (step >= total) return setPlaying(false);
    const t = window.setTimeout(() => setStep((s) => Math.min(total, s + 1)), 800);
    return () => window.clearTimeout(t);
  }, [playing, step, total]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(''), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  const closeGuide = () => {
    markShareGuideShown(gameId);
    setGuide(false);
  };

  const share = async () => {
    if (!game) return;
    if (inWeChat()) return setGuide(true);
    const out = await shareGame(game.id, null, sharedTitle(game).replace(' | 五子棋多人混战', ''));
    if (shareToast[out]) setToast(shareToast[out]);
  };

  const backToRoom = from && game?.roomOpen ? from.roomId : null;
  // 从关闭房间的历史对局点进来（?back=房间号）：左上角回到那个房间的对局列表
  const backList = useMemo(() => /^\d{6}$/.exec(new URLSearchParams(location.search).get('back') ?? '')?.[0] ?? null, []);
  // 棋谱页的复盘：停在链接指定的那一手；点棋盘和实战不同就自动进推演
  const studyTree = useMemo(() => (game ? reviewBack(createReview(game.id, game.moves), game.moves.length - step) : null), [game]);
  const studyOn = site.web.features.sharedStudy;
  const go = (n: number) => {
    setPlaying(false);
    setStep(Math.max(0, Math.min(total, n)));
  };

  return (
    <div class="page gp-page">
      <div class="topbar gp-topbar">
        {backToRoom ? (
          <a class="btn btn-sm gp-back" href={`/r/${backToRoom}`}>
            ‹ 返回房间
          </a>
        ) : backList ? (
          <a class="btn btn-sm gp-back" href={`/r/${backList}`}>
            ‹ 返回
          </a>
        ) : (
          <a class="btn btn-sm gp-back" href="/">
            ‹ 首页
          </a>
        )}
        <span class="grow bold gp-topbar-title">棋谱</span>
        {game ? (
          <button class="btn btn-sm" onClick={share}>
            分享
          </button>
        ) : null}
      </div>

      {load.kind === 'loading' ? <div class="gp-empty muted">正在加载棋谱…</div> : null}
      {load.kind === 'missing' ? (
        <div class="gp-empty stack">
          <span class="bold">找不到这盘棋</span>
          <span class="small muted">链接可能不完整，请让对方重新分享一次。</span>
          <a class="btn btn-primary" href="/">
            去首页下一盘
          </a>
        </div>
      ) : null}
      {load.kind === 'error' ? (
        <div class="gp-empty stack">
          <span class="bold">加载失败</span>
          <span class="small muted">网络不太好，稍后再试。</span>
          <button class="btn" onClick={() => location.reload()}>
            重新加载
          </button>
        </div>
      ) : null}

      {game ? (
        <>
          <div class="card gp-head">
            <div class="gp-versus">
              <TeamLine team={blackFirst(game)[0]} win={winnerStone(game) === 'black'} />
              <span class="gp-vs muted">vs</span>
              <TeamLine team={blackFirst(game)[1]} win={winnerStone(game) === 'white'} />
            </div>
            <div class="gp-result">
              <span class="bold">{sharedResultShort(game)}</span>
              <span class="muted"> · {sharedResultReason(game)} · 共 {total} 手</span>
            </div>
            <div class="tiny muted">
              {sharedRuleName(game)}{game.openingName ? ` · ${game.openingName}` : ''} · 房间 {game.roomId} 第 {game.number} 局 · {dateText(game.endedAt ?? game.startedAt)}
            </div>
          </div>

          {studyOn && studyTree ? (
            <div class="gp-controls">
              <StudyBoard initial={studyTree} rule={game.rule} hasGame roomId={game.roomId} autoAt={game.moves.map((m) => !!m.auto)} numbers={false} autoplay badge={<OpeningBadge label={game.balancedOpening ? { id: game.balancedOpening.id, kind: 'custom', name: game.balancedOpening.name, intro: `Rapfi 估算黑方胜率 ${(game.balancedOpening.blackWinrate * 100).toFixed(1)}%。`, enabled: true, pattern: [] } : matchOpeningLabel(game.moves, site.openingLabels)} />} />
            </div>
          ) : (<>
          <div class="gp-board">
            <OpeningBadge label={game.balancedOpening ? { id: game.balancedOpening.id, kind: 'custom', name: game.balancedOpening.name, intro: `Rapfi 估算黑方胜率 ${(game.balancedOpening.blackWinrate * 100).toFixed(1)}%。`, enabled: true, pattern: [] } : matchOpeningLabel(game.moves, site.openingLabels)} />
            <Board stones={game.moves.slice(0, step)} showNumbers={numbers} />
          </div>

          <div class="gp-controls">
            <div class="row" style={{ gap: '6px' }}>
              <button class="btn btn-sm" disabled={step === 0} aria-label="回到开头" onClick={() => go(0)}>
                ⏮
              </button>
              <button class="btn btn-sm" disabled={step === 0} aria-label="后退" onClick={() => go(step - 1)}>
                ◀
              </button>
              <span class="small num grow" style={{ textAlign: 'center' }}>
                第 {step} / {total} 手
                {game.moves[step - 1]?.auto ? <span class="auto-tag">托管</span> : null}
              </span>
              <button class="btn btn-sm" disabled={step >= total} aria-label="前进" onClick={() => go(step + 1)}>
                ▶
              </button>
              <button class="btn btn-sm" disabled={step >= total} aria-label="跳到结尾" onClick={() => go(total)}>
                ⏭
              </button>
            </div>
            <input
              class="gp-slider"
              type="range"
              min={0}
              max={total}
              value={step}
              aria-label="拖动到第几手"
              onInput={(e) => go(Number((e.target as HTMLInputElement).value))}
            />
            <div class="row" style={{ gap: '8px' }}>
              <button
                class={`btn btn-sm grow${playing ? ' btn-primary' : ''}`}
                disabled={total === 0}
                onClick={() => {
                  if (playing) return setPlaying(false);
                  if (step >= total) setStep(0);
                  setPlaying(true);
                }}
              >
                {playing ? '暂停' : step >= total ? '从头播放' : '自动播放'}
              </button>
              <button class={`chip btn-sm${numbers ? ' on' : ''}`} aria-pressed={numbers} onClick={() => setNumbers(!numbers)}>
                显示手数
              </button>
            </div>
          </div>
          </>)}

          <div class="gp-actions stack">
            {game.roomOpen && !backToRoom ? (
              <a class="btn btn-block" href={`/r/${game.roomId}`}>
                进入原房间
              </a>
            ) : null}
            <a class="btn btn-primary btn-block" href="/">
              我也来下一盘
            </a>
          </div>
        </>
      ) : null}

      <div class="watermark">{site.texts.watermark}</div>

      {guide ? (
        <div class="overlay gp-guide" onClick={closeGuide} role="dialog" aria-label="在微信里分享这盘棋">
          <svg width="90" height="110" viewBox="0 0 90 110" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="gp-guide-arrow">
            <path d="M10 104C20 60 40 30 78 10" />
            <path d="M58 8l20 2-4 19" />
          </svg>
          <span class="bold gp-guide-title">点右上角 ··· 发送给朋友 / 分享到群</span>
          <span class="gp-guide-sub">分享出去的就是这盘棋，对方点开直接看</span>
          <div class="gp-guide-art" onClick={(e) => e.stopPropagation()}>
            <WeChatMenuArt pick="send" />
          </div>
          {backToRoom ? <span class="gp-guide-sub">发完点左上角「← 返回房间」回去接着下</span> : null}
          <span class="small gp-guide-close">点任意处关闭</span>
        </div>
      ) : null}

      {toast ? <div class="toast">{toast}</div> : null}
    </div>
  );
}

function blackFirst(g: SharedGame): [SharedTeam, SharedTeam] {
  return g.teams[0].stone === 'black' ? [g.teams[0], g.teams[1]] : [g.teams[1], g.teams[0]];
}

function winnerStone(g: SharedGame) {
  return g.result?.kind === 'win' ? g.teams[g.result.winner].stone : null;
}

function TeamLine({ team, win }: { team: SharedTeam; win: boolean }) {
  return (
    <span class={`gp-team${win ? ' win' : ''}`}>
      <span class={`gp-stone ${team.stone}`} aria-label={team.stone === 'black' ? '执黑' : '执白'} />
      <span class="gp-names">{team.names.join('、') || '?'}</span>
      {win ? <span class="gp-win">胜</span> : null}
    </span>
  );
}

