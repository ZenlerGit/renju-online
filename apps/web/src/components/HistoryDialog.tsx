import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  createReview,
  matchOpeningLabel,
  movesToString,
  sharedResultReason,
  sharedResultShort,
  sharedRuleName,
  teamLabel,
  type GameSummary,
  type Point,
  type SharedGame,
  type SharedTeam,
} from '@renju/core';
import { StudyBoard } from './Study.tsx';
import { OpeningBadge } from './OpeningBadge.tsx';
import { WeChatMenuArt } from './Guide.tsx';
import { shareGame, shareToast, takeShareGuide } from '../shareGame.ts';
import { useSite } from '../site.ts';
import '../gamepage.css';

const pad = (n: number) => String(n).padStart(2, '0');
function dateText(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 历史对局：这个房间下过的每一局，点开看棋（前进后退、拖动、自动播放、AI 分析，
 * 在实战外落子进推演）。房间里点“历史对局”、点别人分享的对局链接、房间解散后看对局，都是这一个弹层。
 * 打开某一局时地址栏是 /r/<房间号>?g=<对局id>，关掉回到 /r/<房间号>。
 */
export function HistoryDialog({ roomId, gameId, alive, onClose }: { roomId: string; gameId?: string | null; alive: boolean; onClose: () => void }) {
  const site = useSite();
  const f = site.web.features;
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(gameId ?? null);
  const [game, setGame] = useState<SharedGame | null>(null);
  const [note, setNote] = useState('');
  const [guide, setGuide] = useState(false);
  const line = useRef<{ line: Point[]; at: number }>({ line: [], at: 0 });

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
    if (!openId) return;
    let alive = true;
    fetch(`/api/games/${encodeURIComponent(openId)}`)
      .then(async (r) => {
        const data = (await r.json()) as { game?: SharedGame };
        if (!r.ok || !data.game) throw new Error();
        if (!alive) return;
        setGame(data.game);
        if (takeShareGuide(data.game.id)) setGuide(true);
      })
      .catch(() => alive && (flash('这局棋打不开'), setOpenId(null)));
    return () => {
      alive = false;
    };
  }, [openId]);
  useEffect(() => () => history.replaceState(null, '', `/r/${roomId}`), []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => void (document.body.style.overflow = prev);
  }, []);

  const initial = useMemo(() => (game ? createReview(game.id, game.moves) : null), [game]);
  const names = (g: GameSummary, t: 0 | 1) => g.roster[t].map((id) => g.nicknames[id] ?? '?').join('、');
  const resultOf = (g: GameSummary) => (g.result ? (g.result.kind === 'draw' ? '和棋' : `${teamLabel(g.roster[g.result.winner], (id) => g.nicknames[id] ?? '', '')}胜`) : '未结束');

  const share = async () => {
    if (!game) return;
    const out = await shareGame(roomId, game.id, `五子棋 · 房间 ${roomId} 第 ${game.number} 局`);
    if (out === 'guide') setGuide(true);
    else flash(shareToast[out]);
  };
  /** 去复盘：带上这条线的全部棋，停在现在这一手；房间号只记在这个标签页，用来“返回房间” */
  const study = () => {
    if (!game) return;
    const { line: l, at } = line.current;
    try {
      sessionStorage.setItem('renju.studyRoom', roomId);
    } catch {}
    location.href = `/study?code=${movesToString(l).replace(/[^a-o0-9]/gi, '')}&rule=${game.rule}&at=${at}`;
  };

  return (
    <div class="overlay" onClick={onClose}>
      <div
        class="dialog"
        style={{ gap: '10px', width: 'min(480px, 94vw)', textAlign: 'left', maxHeight: '94dvh', overflowY: 'auto' }}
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
                  </span>
                  <span class="tiny muted">
                    {names(g, 0)} 对 {names(g, 1)}
                    {g.openingName ? ` · ${g.openingName}` : ''}
                  </span>
                </button>
              ))}
            </div>
          )
        ) : !game || !initial ? (
          <span class="small muted">正在加载棋谱…</span>
        ) : (
          <>
            <div class="stack" style={{ gap: '4px' }}>
              <div class="gp-versus">
                <TeamLine team={blackFirst(game)[0]} win={winnerStone(game) === 'black'} />
                <span class="gp-vs muted">vs</span>
                <TeamLine team={blackFirst(game)[1]} win={winnerStone(game) === 'white'} />
              </div>
              <span class="small">
                <b>{sharedResultShort(game)}</b>
                <span class="muted"> · {sharedResultReason(game)} · {sharedRuleName(game)}{game.openingName ? ` · ${game.openingName}` : ''} · {dateText(game.endedAt ?? game.startedAt)}</span>
              </span>
            </div>
            <StudyBoard
              initial={initial}
              rule={game.rule}
              hasGame
              numbers={false}
              autoplay
              canPlay={f.sharedStudy}
              autoAt={game.moves.map((m) => !!m.auto)}
              onLine={(l, at) => (line.current = { line: l, at })}
              badge={<OpeningBadge label={game.balancedOpening ? { id: game.balancedOpening.id, kind: 'custom', name: game.balancedOpening.name, intro: `Rapfi 估算黑方胜率 ${(game.balancedOpening.blackWinrate * 100).toFixed(1)}%。`, enabled: true, pattern: [] } : matchOpeningLabel(game.moves, site.openingLabels)} />}
            />
            <div class="row" style={{ gap: '6px' }}>
              <button class="btn btn-sm grow" onClick={share}>
                分享这局
              </button>
              {f.study && f.historyStudy ? (
                <button class="btn btn-sm btn-primary grow" onClick={study}>
                  去复盘
                </button>
              ) : null}
            </div>
          </>
        )}
        {note ? (
          <span class="tiny" style={{ color: 'var(--ok)' }} aria-live="polite">
            {note}
          </span>
        ) : null}
      </div>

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
