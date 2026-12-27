import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  createReview,
  gradeGame,
  sharedResultReason,
  sharedResultShort,
  sharedRuleName,
  teamLabel,
  type GameReport,
  type GameSummary,
  type SharedGame,
  type SharedTeam,
} from '@renju/core';
import { AiIcon, IconAction, ShareIcon, StudyBoard, type ReviewMode } from './Study.tsx';
import { WeChatMenuArt } from './Guide.tsx';
import { AvatarCircle } from './Profile.tsx';
import { gamePath, takeShareGuide } from '../shareGame.ts';
import { encodeGameGif } from '../gameGif.ts';
import { drawBoardCard, gameBoardCard, type CardPlayer } from './room/gameImage.ts';
import { ShareSheet } from './ShareSheet.tsx';
import { useSite } from '../site.ts';
import { getStore, StoreFullError } from '../store/index.ts';
import { favoriteGameId } from '@renju/core';
import { analysisOf, canAnalyzeGame, fillLine, jobProgress, loadSavedAnalysis, openingSkip, setViewingGame, startGameAnalysis, useGameAnalysis } from '../engine/gameAnalysis.ts';
import '../gamepage.css';

const pad = (n: number) => String(n).padStart(2, '0');
function dateText(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 历史对局：这个房间下过的每一局，点开看棋（前进后退、拖动、自动播放、整盘分析，
 * 在实战外落子进推演）。打开一盘时整页一屏放下，不上下滑动。房间里点“历史对局”、点别人分享的对局链接、房间解散后看对局，都是这一个弹层。
 * 打开某一局时地址栏是 /r/<房间号>?g=<对局id>，关掉回到 /r/<房间号>。
 */
export function HistoryDialog({ roomId, gameId, alive, onClose }: { roomId: string; gameId?: string | null; alive: boolean; onClose: () => void }) {
  const site = useSite();
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(gameId ?? null);
  const [game, setGame] = useState<SharedGame | null>(null);
  const [note, setNote] = useState('');
  const [guide, setGuide] = useState(false);
  const [sheet, setSheet] = useState<'png' | 'gif' | null>(null);
  const [reviewOn, setReviewOn] = useState(false);
  const [skip, setSkip] = useState<number | null>(null);
  const [starred, setStarred] = useState(false);
  const tick = useGameAnalysis();
  useEffect(() => {
    if (gameId) setOpenId(gameId);
  }, [gameId]);

  const flash = (text: string) => {
    setNote(text);
    if (text) window.setTimeout(() => setNote(''), 2500);
  };

  useEffect(() => {
    fetch(`/api/rooms/${roomId}/games`)
      .then((r) => (r.ok ? r.json() : { games: [] }))
      .then((d: { games?: GameSummary[] }) => setGames(d.games ?? []))
      .catch(() => setGames([]));
  }, [roomId]);

  // 打开的那一局：取棋谱；地址栏跟着变（分享、转发都是这个地址）
  useEffect(() => {
    history.replaceState(null, '', openId ? `/r/${roomId}?g=${openId}` : `/r/${roomId}`);
    setGame(null);
    setReviewOn(false);
    setSkip(null);
    setViewingGame(openId);
    if (!openId) return;
    let alive = true;
    fetch(`/api/games/${encodeURIComponent(openId)}`)
      .then(async (r) => {
        const data = (await r.json()) as { game?: SharedGame };
        if (!r.ok || !data.game) throw new Error();
        if (!alive) return;
        setGame(data.game);
        void getStore().favorites.get(favoriteGameId(data.game.id)).then((hit) => alive && setStarred(!!hit));
        if (takeShareGuide(data.game.id)) setGuide(true);
        void loadSavedAnalysis(data.game);
        void openingSkip(data.game).then((n) => alive && setSkip(n));
      })
      .catch(() => alive && (flash('这局棋打不开'), setOpenId(null)));
    return () => {
      alive = false;
    };
  }, [openId]);
  useEffect(
    () => () => {
      history.replaceState(null, '', `/r/${roomId}`);
      setViewingGame(null);
    },
    [],
  );

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => void (document.body.style.overflow = prev);
  }, []);

  const initial = useMemo(() => (game ? createReview(game.id, game.moves) : null), [game]);
  const names = (g: GameSummary, t: 0 | 1) => g.roster[t].map((id) => g.nicknames[id] ?? '?').join('、');
  const resultOf = (g: GameSummary) => (g.result ? (g.result.kind === 'draw' ? '和棋' : `${teamLabel(g.roster[g.result.winner], (id) => g.nicknames[id] ?? '', '')}胜`) : '未结束');

  /** 分享页要的样子：和对局结束页一样的一张图（两方人名、执子、胜负） */
  const cardOf = (g: SharedGame) => {
    const teams = g.teams.map((t) => t.names.map((name): CardPlayer => ({ name }))) as [CardPlayer[], CardPlayer[]];
    const view = { id: g.id, colors: [g.teams[0].stone, g.teams[1].stone] as const, moves: g.moves.map((m) => ({ x: m.x, y: m.y, stone: m.stone })), result: g.result };
    const title = sharedResultShort(g);
    const footer = [`房间 ${roomId} · 第 ${g.number} 局`, `${sharedRuleName(g)} · ${dateText(g.endedAt ?? g.startedAt)}`];
    return { title, footer, teams, view, card: () => gameBoardCard(view, teams, roomId, title, footer) };
  };

  // ---------- 整盘分析 ----------
  const cfg = site.bots.gameAnalysis;
  const view = game ? analysisOf(game.id) : null;
  const scan = view?.result?.scan ?? view?.job?.scan;
  const report: GameReport | null = useMemo(
    () => (game && scan && skip !== null ? gradeGame(game.moves, scan, skip, cfg) : null),
    [game, scan, skip, cfg, tick, scan?.length],
  );
  const job = view?.job ?? null;
  const failed = job?.status === 'failed';
  const review: ReviewMode | null =
    game && reviewOn && report && (view?.result || job)
      ? {
          report,
          lines: view?.result?.lines ?? job?.lines ?? {},
          running: job ? { done: job.scan.length, total: game.moves.length + 1, progress: jobProgress(job), failed } : null,
          who: (i) => game.moves[i]?.who,
          fillLine: (i) => fillLine(game, i, cfg),
        }
      : null;
  const done = !!view?.result && !job;
  const summary = done && report ? summaryOf(game!, report) : null;
  const analyzeBtn = (() => {
    if (!game || !site.bots.analysis) return null;
    const usable = canAnalyzeGame(game);
    const label = failed ? '继续分析' : reviewOn ? '退出分析' : job ? `分析中 ${Math.round(jobProgress(job) * 100)}%` : '整盘分析';
    const click = () => {
      if (failed) {
        setReviewOn(true);
        return void startGameAnalysis(game, cfg);
      }
      if (reviewOn) return setReviewOn(false);
      setReviewOn(true);
      if (!view?.result && !job) void startGameAnalysis(game, cfg);
    };
    return (
      <IconAction
        label={label}
        title={usable || view?.result ? '整盘分析：算出每一手的胜率，标出关键手' : '这个规则或这台手机用不了整盘分析'}
        on={reviewOn}
        disabled={(!usable && !view?.result) || skip === null}
        onClick={click}
        icon={<AiIcon spin={!!job && !failed} />}
      />
    );
  })();

  return (
    <div class="overlay" onClick={onClose}>
      <div
        class={`dialog hd${openId ? ' hd-game' : ''}${reviewOn ? ' hd-review' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="历史对局"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="row" style={{ gap: '6px' }}>
          <button class="btn btn-sm" onClick={onClose}>
            ‹ {alive ? '返回房间' : '返回'}
          </button>
          <span class="bold grow" style={{ textAlign: 'center' }}>{game ? `第 ${game.number} 局` : '历史对局'}</span>
          {game ? (
            <button
              class="btn btn-sm"
              style={{ minWidth: '34px', padding: '0 6px', background: 'transparent', border: 'none', fontSize: '18px', color: starred ? '#eab308' : 'var(--muted)' }}
              aria-label={starred ? '取消收藏这局' : '收藏这局'}
              title={starred ? '取消收藏这局' : '收藏这局'}
              onClick={async () => {
                const fid = favoriteGameId(game.id);
                const store = getStore().favorites;
                if (starred) {
                  await store.remove(fid);
                  setStarred(false);
                  flash('已取消收藏');
                  return;
                }
                try {
                  const now = Date.now();
                  await store.put({
                    id: fid,
                    kind: 'game',
                    gameId: game.id,
                    roomId,
                    number: game.number,
                    title: `房间 ${roomId} · 第 ${game.number} 局`,
                    savedAt: now,
                    updatedAt: now,
                  });
                  setStarred(true);
                  flash('已收藏到「我的 → 收藏」');
                } catch (e) {
                  if (e instanceof StoreFullError) flash(e.message);
                }
              }}
            >
              {starred ? '★' : '☆'}
            </button>
          ) : null}
          {game ? (
            <span class="ge-share-group">
              <button class="gp-share-btn" aria-label="分享这局" title="分享这局" onClick={() => setSheet('png')}>
                <ShareIcon />
              </button>
              <button class="btn btn-sm" aria-label="做成动图分享" title="做成动图分享" onClick={() => setSheet('gif')}>动图</button>
            </span>
          ) : null}
          {openId ? (
            <button class="btn btn-sm" onClick={() => setOpenId(null)}>
              全部对局
            </button>
          ) : null}
        </div>

        {!openId ? (
          games === null ? (
            <span class="small muted">正在查这个房间下过的对局…</span>
          ) : games.length === 0 ? (
            <span class="small muted">这个房间还没有下过的对局</span>
          ) : (
            <div class="stack" style={{ gap: '6px' }}>
              {games.map((g) => (
                <button key={g.id} class="card stack" style={{ gap: '2px', padding: '10px 12px', textAlign: 'left', color: 'var(--ink)' }} onClick={() => setOpenId(g.id)}>
                  <span class="bold small">
                    第 {g.number} 局 · {resultOf(g)} · {g.moves} 手
                    {g.analyzed ? <span class="hd-tag">已分析</span> : null}
                  </span>
                  <span class="hd-ppl">
                    {([0, 1] as const).map((t) => (
                      <span class="hd-ppl-team" key={t}>
                        {g.roster[t].map((id) => (
                          <AvatarCircle key={id} name={g.nicknames[id] ?? '?'} size={24} />
                        ))}
                      </span>
                    ))}
                    <span class="tiny muted">
                      {names(g, 0)} 对 {names(g, 1)}
                      {g.openingName ? ` · ${g.openingName}` : ''}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )
        ) : !game || !initial ? (
          <span class="small muted">正在加载棋谱…</span>
        ) : (
          <>
            <div class="hd-players">
              <div class="gp-versus">
                <TeamLine team={blackFirst(game)[0]} win={winnerStone(game) === 'black'} />
                <span class="gp-vs muted">vs</span>
                <TeamLine team={blackFirst(game)[1]} win={winnerStone(game) === 'white'} />
                <span class="grow" />
                <span class="tiny muted hd-meta">
                  {sharedRuleName(game)} · {dateText(game.endedAt ?? game.startedAt)}
                </span>
              </div>
              {summary ? (
                <span class="small hd-sum">
                  <b>{summary}</b>
                  {reviewOn ? (
                    <button class="hd-again" onClick={() => void startGameAnalysis(game, cfg)}>
                      重新分析
                    </button>
                  ) : null}
                </span>
              ) : (
                <span class="small hd-sum">
                  <b>{sharedResultShort(game)}</b>
                  <span class="muted"> · {sharedResultReason(game)}{game.openingName ? ` · ${game.openingName}` : ''}</span>
                </span>
              )}
            </div>
            <StudyBoard
              initial={initial}
              rule={game.rule}
              hasGame
              numbers={true}
              autoplay
              analysis={false}
              autoAt={game.moves.map((m) => !!m.auto)}
              openingLabel={game.balancedOpening ? { id: game.balancedOpening.id, kind: 'custom', name: game.balancedOpening.name, intro: `Rapfi 估算黑方胜率 ${(game.balancedOpening.blackWinrate * 100).toFixed(1)}%。`, enabled: true, pattern: [] } : undefined}
              beforePlay={analyzeBtn}
              review={review}
            />
          </>
        )}
        {note ? (
          <span class="tiny" style={{ color: 'var(--ok)' }} aria-live="polite">
            {note}
          </span>
        ) : null}
      </div>

      {game && sheet ? (() => {
        const c = cardOf(game);
        return (
          <ShareSheet
            title={`五子棋 · 房间 ${roomId} 第 ${game.number} 局`}
            fileBase={`五子棋-${roomId}-第${game.number}局`}
            url={location.origin + gamePath(roomId, game.id)}
            png={() => drawBoardCard(c.card())}
            gif={() => encodeGameGif(c.card(), site.gif)}
            initial={sheet}
            onClose={() => setSheet(null)}
            flash={flash}
          />
        );
      })() : null}
      {guide ? (
        <div class="overlay gp-guide" onClick={(e) => (e.stopPropagation(), setGuide(false))} role="dialog" aria-label="在微信里分享这局">
          <svg width="90" height="110" viewBox="0 0 90 110" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="gp-guide-arrow">
            <path d="M10 104C20 60 40 30 78 10" />
            <path d="M58 8l20 2-4 19" />
          </svg>
          <span class="bold gp-guide-title">点右上角 ··· 发送给朋友 / 分享到群</span>
          <span class="gp-guide-sub">分享出去的就是这一局，对方点开直接看</span>
          <div class="gp-guide-art" onClick={(e) => e.stopPropagation()}>
            <WeChatMenuArt pick="send" />
          </div>
          <span class="small gp-guide-close">点任意处关闭</span>
        </div>
      ) : null}
    </div>
  );
}

/** 分析后的一行总结：只数关键手；组队时加上失误最多的人 */
function summaryOf(g: SharedGame, r: GameReport): string {
  const bad = [0, 0];
  let good = 0;
  const byName: Record<string, number> = {};
  for (const k of r.keys) {
    if (k.kind === 'good') good++;
    else if (k.kind !== 'dubious') {
      bad[k.side]!++;
      const who = g.moves[k.i]?.who;
      if (who) byName[who] = (byName[who] ?? 0) + 1;
    }
  }
  const parts = [`黑失误 ${bad[0]}`, `白失误 ${bad[1]}`, `好手 ${good}`];
  const top = Object.entries(byName).sort((a, b) => b[1] - a[1])[0];
  if (top) parts.push(`失误最多 ${top[0]}`);
  return `${sharedResultShort(g)} · ${parts.join(' · ')}`;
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
      {team.names.map((n, i) => (
        <AvatarCircle key={i} name={n} size={26} />
      ))}
      <span class="gp-names">{team.names.join('、') || '?'}</span>
      {win ? <span class="gp-win">胜</span> : null}
    </span>
  );
}
