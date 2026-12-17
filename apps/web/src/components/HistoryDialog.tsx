import { useEffect, useState } from 'preact/hooks';
import { teamLabel, type GameSummary, type Point, type Stone } from '@renju/core';
import { Board } from './Board.tsx';
import { shareGame, shareToast } from '../shareGame.ts';
import { useSite } from '../site.ts';

type Loaded = { summary: GameSummary; moves: (Point & { stone: Stone })[] };

/**
 * 房间里的“历史对局”：先列出这个房间下过的每一局，点开只能一步一步前进、后退。
 * 想摆变化、让 AI 分析、导入图片，点“去复盘”跳到复盘推演页。只在自己这里看，不影响别人。
 */
export function HistoryDialog({ roomId, onClose }: { roomId: string; onClose: () => void }) {
  const site = useSite();
  const f = site.web.features;
  const canStudy = f.study && f.historyStudy;
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [open, setOpen] = useState<Loaded | null>(null);
  const [step, setStep] = useState(0);
  const [showNumbers, setShowNumbers] = useState(true);
  const [note, setNote] = useState('');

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

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => void (document.body.style.overflow = prev);
  }, []);

  const pick = async (g: GameSummary) => {
    try {
      const r = await fetch(`/api/games/${encodeURIComponent(g.id)}`);
      const data = (await r.json()) as { game?: { moves: (Point & { stone?: Stone })[] } };
      if (!r.ok || !data.game) throw new Error();
      const moves = data.game.moves.map((m, i) => ({ x: m.x, y: m.y, stone: m.stone ?? ((i % 2 === 0 ? 'black' : 'white') as Stone) }));
      setOpen({ summary: g, moves });
      setStep(moves.length);
    } catch {
      flash('这局棋打不开，稍后再试');
    }
  };

  const names = (g: GameSummary, t: 0 | 1) => g.roster[t].map((id) => g.nicknames[id] ?? '?').join('、');
  const resultOf = (g: GameSummary) => (g.result ? (g.result.kind === 'draw' ? '和棋' : `${teamLabel(g.roster[g.result.winner], (id) => g.nicknames[id] ?? '', '')}胜`) : '未结束');

  return (
    <div class="overlay" onClick={onClose}>
      <div
        class="dialog"
        style={{ gap: '10px', width: 'min(480px, 94vw)', textAlign: 'left', maxHeight: '92dvh', overflowY: 'auto' }}
        role="dialog"
        aria-modal="true"
        aria-label="历史对局"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="row" style={{ gap: '6px' }}>
          {open ? (
            <button class="btn btn-sm" onClick={() => setOpen(null)}>
              ‹ 列表
            </button>
          ) : null}
          <span class="bold grow">{open ? `第 ${open.summary.number} 局 · ${resultOf(open.summary)}` : '历史对局'}</span>
          <button class="btn btn-sm" aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>

        {!open ? (
          games === null ? (
            <span class="small muted">正在查这个房间下过的对局…</span>
          ) : games.length === 0 ? (
            <span class="small muted">这个房间还没有下完的对局</span>
          ) : (
            <div class="stack" style={{ gap: '6px' }}>
              {games.map((g) => (
                <button key={g.id} class="card stack" style={{ gap: '2px', padding: '10px 12px', textAlign: 'left', color: 'var(--ink)' }} onClick={() => void pick(g)}>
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
        ) : (
          <>
            <span class="tiny muted">
              {names(open.summary, 0)} 对 {names(open.summary, 1)}
            </span>
            <Board stones={open.moves.slice(0, step)} showNumbers={showNumbers} />
            <div class="row" style={{ gap: '6px' }}>
              <button class="btn btn-sm" disabled={step === 0} aria-label="后退一步" onClick={() => setStep(step - 1)}>
                ◀ 后退
              </button>
              <span class="small num grow" style={{ textAlign: 'center' }}>
                第 {step} / {open.moves.length} 手
              </span>
              <button class="btn btn-sm" disabled={step >= open.moves.length} aria-label="前进一步" onClick={() => setStep(step + 1)}>
                前进 ▶
              </button>
            </div>
            <div class="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
              <button class={`btn btn-sm${showNumbers ? ' btn-primary' : ''}`} aria-pressed={showNumbers} onClick={() => setShowNumbers(!showNumbers)}>
                手数
              </button>
              <button class="btn btn-sm" onClick={async () => flash(shareToast[await shareGame(open.summary.id, roomId, `五子棋 · 第 ${open.summary.number} 局棋谱`)])}>
                分享这盘
              </button>
              <span class="grow" />
              {canStudy ? (
                <a class="btn btn-sm btn-primary" href={`/study?game=${encodeURIComponent(open.summary.id)}&room=${roomId}`}>
                  去复盘
                </a>
              ) : null}
            </div>
            {canStudy ? <span class="tiny muted">去复盘：可以摆变化、让 AI 分析、导入图片和局面代码</span> : null}
          </>
        )}
        {note ? (
          <span class="tiny" style={{ color: 'var(--ok)' }} aria-live="polite">
            {note}
          </span>
        ) : null}
      </div>
    </div>
  );
}
