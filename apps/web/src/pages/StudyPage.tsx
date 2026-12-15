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

const EMPTY = (rule: RuleId): Loaded => ({ tree: createReview(null, []), rule, hasGame: false, roomId: null, title: '' });

/**
 * 复盘推演（首页入口）：进来就是空棋盘，自己摆变化、让 AI 分析。
 * 棋盘下面“局面代码”弹窗：看 / 改当前局面的代码（也能粘贴棋谱分享链接），确定后按代码重新摆。
 * 图片识谱是下一期，先放一个灰掉的入口。
 */
export function StudyPage() {
  const site = useSite();
  const f = site.web.features;
  const [loaded, setLoaded] = useState<Loaded>(() => EMPTY('renju'));
  const rule = loaded.rule;

  /** 局面代码弹窗点确定：成功返回空，失败返回提示 */
  const applyCode = async (text: string): Promise<string | void> => {
    if (!text) {
      setLoaded(EMPTY(rule));
      return;
    }
    // 棋谱分享链接：直接载入那一局（实战 + 原规则）
    const link = /\/g\/([\w-]{8,64})/.exec(text);
    if (link) {
      try {
        const r = await fetch(`/api/games/${encodeURIComponent(link[1]!)}`);
        const data = (await r.json()) as { game?: { id: string; moves: Point[]; rule: RuleId; roomId: string; number: number } };
        if (!r.ok || !data.game) throw new Error();
        const g = data.game;
        setLoaded({ tree: createReview(g.id, g.moves), rule: g.rule, hasGame: true, roomId: g.roomId, title: `房间 ${g.roomId} 第 ${g.number} 局` });
        return;
      } catch {
        return '这个棋谱链接打不开，检查一下是否完整';
      }
    }
    // 坐标之间可以有空格、逗号等分隔；除此之外还剩字就是写错了
    const rest = text.replace(/[a-o]\d{1,2}/gi, '').replace(/[\s,，;；、.。\-—>→]+/g, '');
    if (rest) return `有看不懂的内容：${rest.slice(0, 12)}。列是 a–o，行是 1–15`;
    let moves: Point[];
    try {
      moves = movesFromString(text);
    } catch {
      return '局面代码里有不认识的坐标，列是 a–o，行是 1–15';
    }
    if (!moves.length) return '没读到坐标，局面代码长这样：h8i9j10';
    if (!treeFromMoves(null, moves)) return '局面代码里有重复的落点，检查一下';
    // 按代码摆好，停在最后一手；代码这一串当作主线
    setLoaded({ tree: createReview(null, moves), rule, hasGame: false, roomId: null, title: `${moves.length} 手` });
  };

  return (
    <div class="page gp-page">
      <div class="topbar gp-topbar">
        <a class="gp-brand bold" href="/">‹ 首页</a>
        <span class="grow bold gp-topbar-title">复盘推演{loaded.title ? ` · ${loaded.title}` : ''}</span>
      </div>

      {!f.study ? (
        <div class="gp-empty stack">
          <span class="bold">复盘推演暂未开放</span>
          <a class="btn btn-primary" href="/">回到首页</a>
        </div>
      ) : (
        <div class="gp-controls">
          <div class="row" style={{ gap: '8px', marginBottom: '8px' }}>
            <span class="small bold">规则</span>
            {(['renju', 'freestyle'] as const).map((r) => (
              <button key={r} class={`chip${rule === r ? ' on' : ''}`} aria-pressed={rule === r} disabled={loaded.hasGame} onClick={() => setLoaded((l) => ({ ...l, rule: r }))}>
                {r === 'renju' ? '有禁手' : '无禁手'}
              </button>
            ))}
            {loaded.hasGame ? <span class="tiny muted">按原局规则</span> : null}
          </div>
          <StudyBoard
            initial={loaded.tree}
            rule={rule}
            hasGame={loaded.hasGame}
            roomId={loaded.roomId}
            onCode={f.studyCode ? applyCode : undefined}
            extra={
              <button class="btn btn-sm" disabled title="图片识谱正在开发">
                图片识谱（即将上线）
              </button>
            }
          />
        </div>
      )}
      <div class="watermark">{site.texts.watermark}</div>
    </div>
  );
}
