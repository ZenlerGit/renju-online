import { useEffect, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { positionCode, type CustomPuzzle, type PuzzleProgress, type WrongPuzzle } from '@renju/core';
import { loadBadges, myPuzzles, rememberDone, sentAnswers, type SentAnswer } from '../../custom/api.ts';
import { codeStones, Empty, moveCount, PageHead, PuzzleCard, puzzleSize, puzzleStones, sideName, stoneName, timeText, VERDICT_TAG, type Tag } from '../../custom/parts.tsx';
import { dropFromWrongBook, loadPuzzleProgress, updatePuzzleProgress } from '../../endgame/progress.ts';
import { findPuzzleById } from '../../endgame/puzzles.ts';
import { go, useSearch } from '../../nav.ts';
import { subPath } from './routes.ts';

type Tab = 'wrong' | 'mine' | 'sent';

/** 错题本里没存局面的老记录：到题库里找出来补上 */
async function fillWrongBook(p: PuzzleProgress): Promise<PuzzleProgress> {
  const found = new Map<string, Partial<WrongPuzzle>>();
  for (const w of p.wrong) {
    if (w.code !== undefined) continue;
    const q = await findPuzzleById(w.id);
    found.set(
      w.id,
      q ? { title: q.title, side: q.side, code: positionCode({ black: q.stones.filter((s) => s.stone === 'black'), white: q.stones.filter((s) => s.stone === 'white') }) } : { code: '' },
    );
  }
  if (!found.size) return p;
  return updatePuzzleProgress((cur) => ({ ...cur, wrong: cur.wrong.map((w) => ({ ...w, ...found.get(w.id) })) }));
}

/** 我的 → 残局：错题本、我出的题、我提交的答案 */
export function PuzzlesPage({ onBack }: { onBack: () => void }) {
  const t = new URLSearchParams(useSearch()).get('tab');
  const tab: Tab = t === 'mine' || t === 'sent' ? t : 'wrong';
  const [progress, setProgress] = useState<PuzzleProgress | null>(null);
  const [mine, setMine] = useState<CustomPuzzle[] | null>(null);
  const [sent, setSent] = useState<SentAnswer[] | null>(null);
  const [err, setErr] = useState('');
  const [show, setShow] = useState<'all' | 'open' | 'solved'>('all');

  useEffect(() => {
    void loadPuzzleProgress().then((p) => {
      setProgress(p);
      void fillWrongBook(p).then(setProgress, () => {});
    });
    myPuzzles().then((d) => setMine(d.puzzles), (e: Error) => setErr(e.message));
    sentAnswers().then(
      (d) => {
        // 同一题按最新一次的结果记
        for (const a of [...d.answers].sort((x, y) => x.id - y.id)) rememberDone(a.puzzleId, a.verdict);
        setSent(d.answers);
      },
      (e: Error) => setErr(e.message),
    );
    void loadBadges();
  }, []);

  const wrong = progress?.wrong ?? [];
  const solved = wrong.filter((x) => x.solved).length;
  const pending = (mine ?? []).reduce((n, p) => n + p.pending, 0);
  const fresh = (sent ?? []).filter((a) => a.verdict && !a.seen).length;
  const tabs: [Tab, string, number | null, string, boolean][] = [
    ['wrong', '错题本', progress ? wrong.length : null, solved ? `${solved} 道已解开` : '', false],
    ['mine', '我出的题', mine && mine.length, pending ? `${pending} 份待批改` : '', true],
    ['sent', '我提交的', sent && sent.length, fresh ? `${fresh} 份新批回` : '', true],
  ];
  const book = wrong.filter((x) => show === 'all' || !!x.solved === (show === 'solved'));

  return (
    <div class="page">
      <PageHead title="残局" onBack={onBack}>
        <Link href="/p/new" class="chip pz-make">＋ 出题</Link>
      </PageHead>
      <div class="pz-body">
        <div class="pz-note">
          挑战 第 <b>{progress?.bestLevel ?? '—'}</b> 级 · 最高分 <b>{progress?.bestScore ?? '—'}</b>
        </div>
        <div class="pz-seg" role="tablist">
          {tabs.map(([k, name, n, state, hot]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} class={tab === k ? 'on' : ''} onClick={() => go(`${subPath('puzzles')}?tab=${k}`, true)}>
              <span>{name}{n === null ? '' : ` ${n}`}</span>
              {state ? <small class={hot ? 'hot' : ''}>{state}</small> : null}
            </button>
          ))}
        </div>

        {tab === 'wrong' ? (
          <>
            {wrong.length ? (
              <div class="pz-row">
                {([['all', '全部'], ['open', '没解开'], ['solved', '已解开']] as const).map(([k, name]) => (
                  <button key={k} type="button" class={`chip${show === k ? ' on' : ''}`} aria-pressed={show === k} onClick={() => setShow(k)}>{name}</button>
                ))}
              </div>
            ) : null}
            {book.map((w) => {
              const custom = w.id.startsWith('p:');
              return (
                <PuzzleCard
                  key={w.id}
                  stones={codeStones(w.code)}
                  title={w.title ?? `残局题 ${w.id}`}
                  sub={[custom ? '自制题' : '挑战', w.side ? sideName(w.side) : '', w.added ? '我加的' : custom ? '被判错' : '做错'].filter(Boolean).join(' · ')}
                  tag={w.solved ? { text: '已解开', kind: 'ok' } : { text: '没解开', kind: 'bad' }}
                  href={custom ? `/p/${w.id.slice(2)}` : `/endgame?puzzle=${encodeURIComponent(w.id)}`}
                  extra={<button type="button" class="pz-card-x" aria-label="从错题本移出" onClick={() => void updatePuzzleProgress((p) => dropFromWrongBook(p, w.id)).then(setProgress)}>✕</button>}
                />
              );
            })}
            {progress && !book.length ? <Empty text={wrong.length ? '没有' : '错题本是空的'} /> : null}
          </>
        ) : tab === 'mine' ? (
          mine === null ? (
            <Empty text={err || '加载中…'} />
          ) : mine.length ? (
            mine.map((p) => {
              const tag: Tag = p.pending ? { text: `${p.pending} 待批`, kind: 'wait' } : p.status !== 'open' ? { text: p.status === 'off' ? '已下架' : '已屏蔽', kind: 'bad' } : p.answers ? { text: '已批完', kind: 'ok' } : null;
              return <PuzzleCard key={p.id} stones={puzzleStones(p)} size={puzzleSize(p)} title={p.title} sub={p.board ? `趣味 VCF · ♡ ${p.likes}` : `${p.answers} 份答案 · ♡ ${p.likes}`} tag={tag} href={`/p/${p.id}/answers`} />;
            })
          ) : (
            <>
              <Empty text="还没出过题" />
              <Link href="/p/new" class="btn btn-accent btn-block">＋ 出题</Link>
            </>
          )
        ) : sent === null ? (
          <Empty text={err || '加载中…'} />
        ) : sent.length ? (
          sent.map((a) => {
            const t = VERDICT_TAG[a.verdict];
            const isNew = !!a.verdict && !a.seen;
            return (
              <PuzzleCard
                key={a.id}
                stones={puzzleStones(a.puzzle)}
                title={a.puzzle.title}
                sub={`${stoneName(a.puzzle.side)} ${moveCount(a.moves)} 手 · ${isNew ? '刚批改' : timeText(a.createdAt)}`}
                tag={isNew ? { ...t, text: `新 · ${t.text}` } : t}
                href={`/p/${a.puzzleId}/result/${a.id}`}
              />
            );
          })
        ) : (
          <>
            <Empty text="还没做过别人出的题" />
            <Link href="/plaza" class="btn btn-accent btn-block">去题目广场</Link>
          </>
        )}
      </div>
    </div>
  );
}
