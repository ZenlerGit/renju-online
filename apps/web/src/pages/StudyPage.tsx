import { useState } from 'preact/hooks';
import { createReview, movesFromString, reviewPlay, type Point, type ReviewState, type RuleId } from '@renju/core';
import { StudyBoard } from '../components/Study.tsx';
import { useSite } from '../site.ts';
import '../gamepage.css';

type Loaded = { tree: ReviewState; rule: RuleId; hasGame: boolean; roomId: string | null; title: string };

/** 一串着法能不能连成一盘：不重复、不出界 */
function treeFromMoves(gameId: string | null, moves: Point[]): ReviewState | null {
  let t: ReviewState | null = createReview(gameId, []);
  for (const m of moves) {
    t = t && reviewPlay(t, m);
    if (!t) return null;
  }
  return gameId ? createReview(gameId, moves) : t;
}

/**
 * 复盘推演（首页入口）：导入一盘棋或一个局面，自己摆变化、让 AI 分析。
 * 导入方式：空棋盘摆谱、粘贴局面代码（或棋谱分享链接）；图片识谱是下一期。
 */
export function StudyPage() {
  const site = useSite();
  const f = site.web.features;
  const [rule, setRule] = useState<RuleId>('renju');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const importCode = async () => {
    setError('');
    const text = code.trim();
    if (!text) return setError('先粘贴局面代码，比如 h8i9j10');
    // 棋谱分享链接：直接载入那一局（实战 + 原规则）
    const link = /\/g\/([\w-]{8,64})/.exec(text);
    if (link) {
      setBusy(true);
      try {
        const r = await fetch(`/api/games/${encodeURIComponent(link[1]!)}`);
        const data = (await r.json()) as { game?: { id: string; moves: Point[]; rule: RuleId; roomId: string; number: number } };
        if (!r.ok || !data.game) throw new Error();
        const g = data.game;
        setLoaded({ tree: createReview(g.id, g.moves), rule: g.rule, hasGame: true, roomId: g.roomId, title: `房间 ${g.roomId} 第 ${g.number} 局` });
      } catch {
        setError('这个棋谱链接打不开，检查一下是否完整');
      } finally {
        setBusy(false);
      }
      return;
    }
    let moves: Point[];
    try {
      moves = movesFromString(text);
    } catch {
      return setError('局面代码里有不认识的坐标，列是 a–o，行是 1–15');
    }
    if (!moves.length) return setError('没读到坐标，局面代码长这样：h8i9j10');
    const tree = treeFromMoves(null, moves);
    if (!tree) return setError('局面代码里有重复的落点，检查一下');
    // 导入的着法当作“实战”，从最后一手开始看
    setLoaded({ tree: createReview(null, moves), rule, hasGame: true, roomId: null, title: `导入的棋局 · ${moves.length} 手` });
  };

  return (
    <div class="page gp-page">
      <div class="topbar gp-topbar">
        <a class="gp-brand bold" href="/">‹ 首页</a>
        <span class="grow bold gp-topbar-title">复盘推演{loaded ? ` · ${loaded.title}` : ''}</span>
      </div>

      {!f.study ? (
        <div class="gp-empty stack">
          <span class="bold">复盘推演暂未开放</span>
          <a class="btn btn-primary" href="/">回到首页</a>
        </div>
      ) : loaded ? (
        <div class="gp-controls">
          <StudyBoard
            initial={loaded.tree}
            rule={loaded.rule}
            hasGame={loaded.hasGame}
            roomId={loaded.roomId}
            extra={<button class="btn btn-sm" onClick={() => setLoaded(null)}>换一局</button>}
          />
        </div>
      ) : (
        <div class="stack" style={{ gap: '14px', padding: '8px 16px 24px' }}>
          <span class="small muted">导入一盘棋，自己摆变化，让 AI 帮你分析。只在你自己这里，不影响别人。</span>
          <div class="row" style={{ gap: '8px' }}>
            <span class="small bold">规则</span>
            {(['renju', 'freestyle'] as const).map((r) => (
              <button key={r} class={`chip${rule === r ? ' on' : ''}`} aria-pressed={rule === r} onClick={() => setRule(r)}>
                {r === 'renju' ? '有禁手' : '无禁手'}
              </button>
            ))}
          </div>
          <button class="btn btn-primary" style={{ minHeight: '56px' }} onClick={() => setLoaded({ tree: createReview(null, []), rule, hasGame: false, roomId: null, title: '空棋盘' })}>
            空棋盘摆谱
          </button>
          {f.studyCode ? (
            <div class="card stack" style={{ gap: '8px', padding: '12px 14px' }}>
              <span class="bold">粘贴局面代码</span>
              <span class="tiny muted">像 h8i9j10 这样按顺序写的坐标；也可以粘贴棋谱分享链接</span>
              <textarea class="input" rows={3} value={code} placeholder="h8i9j10…" onInput={(e) => setCode((e.target as HTMLTextAreaElement).value)} />
              {error ? <span class="small" style={{ color: '#b42318' }}>{error}</span> : null}
              <button class="btn" disabled={busy} onClick={importCode}>{busy ? '正在载入…' : '导入'}</button>
            </div>
          ) : null}
        </div>
      )}
      <div class="watermark">{site.texts.watermark}</div>
    </div>
  );
}
