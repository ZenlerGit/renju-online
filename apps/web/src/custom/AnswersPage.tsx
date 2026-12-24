import { useEffect, useState } from 'preact/hooks';
import { leafPaths, PUZZLE_KIND_NAMES, PUZZLE_VERDICTS, type CustomPuzzle, type PuzzleAnswer, type PuzzleVerdict } from '@renju/core';
import { Link } from 'wouter-preact';
import { BoardThumb } from '../components/BoardThumb.tsx';
import { AvatarCircle } from '../components/Profile.tsx';
import { go, up, useSearch } from '../nav.ts';
import { readTree } from './VctPages.tsx';
import { getPuzzle, listAnswers, PuzzleError, setPuzzleOpen } from './api.ts';
import { Empty, moveCount, PageHead, puzzleSize, puzzleStones, ruleName, sideName, stoneName, TagView, timeText, VERDICT_TAG } from './parts.tsx';

type Counts = Record<'pending' | 'ok' | 'partial' | 'mixed' | 'wrong', number>;
const TABS: [PuzzleVerdict, keyof Counts, string][] = [['', 'pending', '待批改'], ['ok', 'ok', '全对'], ['partial', 'partial', '缺分支'], ['mixed', 'mixed', '有分支错'], ['wrong', 'wrong', '错']];

/** 我出的一道题：题目、赞和答的数字、收到的答案；右上角下架、重新发布、复制链接 */
export function AnswersPage({ id }: { id: string }) {
  const v = new URLSearchParams(useSearch()).get('v');
  const verdict: PuzzleVerdict = PUZZLE_VERDICTS.find((x) => x === v) ?? '';
  const [puzzle, setPuzzle] = useState<CustomPuzzle | null>(null);
  const [counts, setCounts] = useState<Counts>({ pending: 0, ok: 0, partial: 0, mixed: 0, wrong: 0 });
  const [answers, setAnswers] = useState<PuzzleAnswer[] | null>(null);
  const [more, setMore] = useState(false);
  const [menu, setMenu] = useState(false);
  const [msg, setMsg] = useState('');

  const fail = (e: unknown) => {
    if (!(e instanceof PuzzleError)) throw e;
    setMsg(e.message);
  };
  useEffect(() => {
    getPuzzle(id).then((d) => {
      if (!d.puzzle.mine) return go(`/p/${id}`, true);
      setPuzzle(d.puzzle);
      document.title = `${d.puzzle.title} · 五子棋多人混战`;
    }, fail);
  }, [id]);
  const load = async (offset: number) => {
    try {
      const d = await listAnswers(id, verdict, offset);
      setCounts(d.counts);
      setAnswers((old) => (offset ? [...(old ?? []), ...d.answers] : d.answers));
      setMore(d.more);
    } catch (e) {
      fail(e);
    }
  };
  useEffect(() => {
    if (!puzzle) return;
    setAnswers(null);
    void load(0);
  }, [puzzle?.id, verdict]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    addEventListener('click', close);
    return () => removeEventListener('click', close);
  }, [menu]);

  const copy = async () => {
    const url = `${location.origin}/p/${id}`;
    try {
      await navigator.clipboard.writeText(url);
      setMsg('链接已复制，发给朋友就能做');
    } catch {
      setMsg(url);
    }
  };
  const toggle = async () => {
    const open = puzzle!.status !== 'open';
    try {
      await setPuzzleOpen(id, open);
      setPuzzle({ ...puzzle!, status: open ? 'open' : 'off' });
      setMsg(open ? '已重新发布' : '已下架');
    } catch (e) {
      fail(e);
    }
  };
  const back = () => up('/me/puzzles?tab=mine');
  if (!puzzle) {
    return (
      <div class="page">
        <PageHead title="我出的题" onBack={back} />
        <Empty text={msg || '加载中…'} />
      </div>
    );
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // VCF 题系统判，没有待批改、缺分支这些
  const tabs = puzzle.kind === 'vct' ? TABS : TABS.filter(([, name]) => name === 'ok' || name === 'wrong' || counts[name]);
  return (
    <div class="page">
      <PageHead title={puzzle.title} onBack={back}>
        {puzzle.status === 'open' ? null : <TagView tag={{ text: puzzle.status === 'off' ? '已下架' : '已屏蔽', kind: 'bad' }} />}
        {puzzle.status === 'hidden' ? null : (
          <div class="pz-more">
            <button type="button" class="chip" aria-label="更多" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
            {menu ? (
              <div class="card pz-menu">
                {puzzle.status === 'open' ? <button type="button" onClick={() => void copy()}>复制分享链接</button> : null}
                <button type="button" onClick={() => void toggle()}>{puzzle.status === 'open' ? '下架' : '重新发布'}</button>
              </div>
            ) : null}
          </div>
        )}
      </PageHead>
      <div class="pz-body">
        <div class="pz-head-info">
          <span><BoardThumb stones={puzzleStones(puzzle)} size={puzzleSize(puzzle)} /></span>
          <div class="stack small">
            <span class="muted">{puzzle.board ? '趣味 VCF' : PUZZLE_KIND_NAMES[puzzle.kind]} · {sideName(puzzle.side)} · {ruleName(puzzle.rule)} · {timeText(puzzle.publishedAt)}</span>
            {puzzle.note ? <span>{puzzle.note}</span> : null}
            <span class="bold">♡ {puzzle.likes}{puzzle.board ? null : `　答 ${total}`}</span>
          </div>
        </div>
        {msg ? <div class="pz-note" role="status">{msg}</div> : null}
        {total || answers === null ? (
          <div class="pz-row">
            {tabs.map(([key, name, label]) => (
              <button key={name} type="button" class={`chip${verdict === key ? ' on' : ''}`} aria-pressed={verdict === key} onClick={() => go(`/p/${id}/answers${key ? `?v=${key}` : ''}`, true)}>
                {label} {counts[name]}
              </button>
            ))}
          </div>
        ) : null}
        {answers === null ? (
          <Empty text="加载中…" />
        ) : !total ? (
          <>
            {puzzle.board ? <Link href={`/p/${id}`} class="btn btn-block">自己试一遍</Link> : <Empty text="还没有人作答" />}
            {puzzle.status === 'open' ? <button type="button" class="btn btn-accent btn-block" onClick={() => void copy()}>复制分享链接</button> : null}
          </>
        ) : !answers.length ? (
          <Empty text="没有" />
        ) : (
          answers.map((a) => (
            <Link key={a.id} href={a.verdict ? `/p/${id}/result/${a.id}` : `/p/${id}/review/${a.id}`} class="card pz-card-link">
              <AvatarCircle avatar={a.avatar} name={a.nickname} />
              <span class="pz-card-text">
                <span class="bold pz-one-line">{a.nickname}</span>
                <span class="tiny muted">{puzzle.kind === 'vct' ? `${leafPaths(readTree(a.moves)).length} 支${a.opened ? '' : ' · 新'}` : `${stoneName(puzzle.side)} ${moveCount(a.moves)} 手`} · {timeText(a.createdAt)}</span>
              </span>
              <TagView tag={a.verdict ? VERDICT_TAG[a.verdict] : { text: '去批改', kind: 'wait' }} />
            </Link>
          ))
        )}
        {more ? <button type="button" class="btn" onClick={() => void load(answers!.length)}>加载更多</button> : null}
      </div>
    </div>
  );
}
