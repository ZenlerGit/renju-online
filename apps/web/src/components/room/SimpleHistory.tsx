import { useEffect, useState } from 'preact/hooks';
import { getRule, type GameSummary, type SharedGame } from '@renju/core';
import { Board } from '../Board.tsx';
import { AvatarCircle } from '../Profile.tsx';
import { shareGame, shareToast } from '../../shareGame.ts';
import './simpleHistory.css';

const pad = (n: number) => String(n).padStart(2, '0');
const when = (ms: number) => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}:${pad(d.getMinutes())}`;
};
const Arrow = ({ left }: { left?: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={left ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
  </svg>
);

/** 简易模式的历史对局：上面翻局，下面逐手翻看，能分享这局；没有复盘和分析 */
export function SimpleHistory({ roomId, gameId, onClose }: { roomId: string; gameId?: string | null; onClose: () => void }) {
  const [list, setList] = useState<GameSummary[] | null>(null);
  const [at, setAt] = useState(0);
  const [game, setGame] = useState<SharedGame | null>(null);
  const [step, setStep] = useState(0);
  const [note, setNote] = useState('');

  useEffect(() => {
    fetch(`/api/rooms/${roomId}/games`)
      .then((r) => (r.ok ? r.json() : { games: [] }))
      .then((d: { games?: GameSummary[] }) => {
        const games = (d.games ?? []).filter((g) => g.result).sort((a, b) => a.number - b.number);
        setList(games);
        const i = gameId ? games.findIndex((g) => g.id === gameId) : -1;
        setAt(i >= 0 ? i : Math.max(0, games.length - 1));
      })
      .catch(() => setList([]));
  }, [roomId]);

  const cur = list?.[at] ?? null;
  useEffect(() => {
    setGame(null);
    if (!cur) return;
    let alive = true;
    fetch(`/api/games/${encodeURIComponent(cur.id)}`)
      .then((r) => r.json())
      .then((d: { game?: SharedGame }) => {
        if (!alive || !d.game) return;
        setGame(d.game);
        setStep(d.game.moves.length);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [cur?.id]);

  const r = game?.result ?? cur?.result ?? null;
  const winStone = r && r.kind === 'win' && game ? game.teams[r.winner].stone : null;
  const title = !r ? '' : r.kind === 'draw' ? '和棋' : winStone ? `${winStone === 'black' ? '黑方' : '白方'}胜` : '';
  const total = game?.moves.length ?? 0;
  const order = game && r?.kind === 'win' ? [r.winner, r.winner === 0 ? 1 : 0] : [0, 1];

  return (
    <div class="overlay" onClick={onClose}>
      <div class="sheet sh" role="dialog" aria-label="历史对局" onClick={(e) => e.stopPropagation()}>
        <button class="s-x sh-x" aria-label="关闭" onClick={onClose}>×</button>
        {list && list.length === 0 ? (
          <span class="sh-empty">这个房间还没有下完的对局</span>
        ) : (
          <>
            <div class="sh-nav">
              <button aria-label="上一局" disabled={at <= 0} onClick={() => setAt(at - 1)}><Arrow left /></button>
              <b>{cur ? `第 ${cur.number} 局${title ? ` · ${title}` : ''}` : '加载中…'}</b>
              <button aria-label="下一局" disabled={!list || at >= list.length - 1} onClick={() => setAt(at + 1)}><Arrow /></button>
            </div>
            {game ? (
              <>
                <span class="sh-info">
                  {when(game.startedAt)} · {game.teams[0].names.length}v{game.teams[1].names.length} · {getRule(game.rule).name} · {total} 手
                </span>
                <div class="sh-teams">
                  {order.map((t) => (
                    <div key={t} class={`sh-team${r?.kind === 'win' && r.winner === t ? ' win' : ''}`}>
                      <i class={`ge-stone ${game.teams[t as 0 | 1].stone}`} aria-hidden="true" />
                      {game.teams[t as 0 | 1].names.map((n, i) => (
                        <span key={i} class="sh-p">
                          <AvatarCircle name={n} size={28} color="#8a6a3c" />
                          {n}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
                <div class="sh-board">
                  <Board stones={game.moves.slice(0, step)} showNumbers showCoords={false} />
                </div>
                <div class="sh-steps">
                  <button aria-label="后退一手" disabled={step <= 0} onClick={() => setStep(step - 1)}><Arrow left /></button>
                  <b class="num">{step} / {total}</b>
                  <button aria-label="前进一手" disabled={step >= total} onClick={() => setStep(step + 1)}><Arrow /></button>
                </div>
                <button
                  class="s-ok"
                  onClick={async () => {
                    const out = await shareGame(roomId, game.id, `五子棋 · 第 ${game.number} 局 · ${title}`);
                    if (shareToast[out]) {
                      setNote(shareToast[out]);
                      window.setTimeout(() => setNote(''), 2500);
                    }
                  }}
                >
                  分享这局
                </button>
                {note ? <span class="sh-note">{note}</span> : null}
              </>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
