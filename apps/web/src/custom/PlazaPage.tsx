import { useEffect, useRef, useState } from 'preact/hooks';
import type { CustomPuzzle } from '@renju/core';
import { Link } from 'wouter-preact';
import { goBack } from '../nav.ts';
import { getLocal, listPuzzles } from './api.ts';
import { Empty, PageHead, PlazaCard } from './parts.tsx';

interface Filter {
  sort: 'new' | 'hot';
  side: '' | 'black' | 'white';
  rule: '' | 'renju' | 'freestyle';
  /** 只看没做过的（按本机记录），自己出的也不算 */
  fresh: boolean;
}

/** 题目广场：最新 / 点赞最多，按先手、规则、没做过筛 */
export function PlazaPage() {
  const [f, setF] = useState<Filter>({ sort: 'new', side: '', rule: '', fresh: false });
  const [list, setList] = useState<CustomPuzzle[]>([]);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  /** 换了筛选后，前一次还没回来的结果作废 */
  const run = useRef(0);

  const load = async (old: CustomPuzzle[]) => {
    const my = ++run.current;
    setLoading(true);
    setErr('');
    try {
      const done = getLocal().done;
      let all = old;
      let next = true;
      let found = false;
      // 整页都做过就接着往下拿
      while (next && !found) {
        const d = await listPuzzles({ sort: f.sort, offset: String(all.length), ...(f.side ? { side: f.side } : {}), ...(f.rule ? { rule: f.rule } : {}) });
        if (my !== run.current) return;
        all = [...all, ...d.puzzles];
        next = d.more;
        found = !f.fresh || d.puzzles.some((p) => !p.mine && !(p.id in done));
      }
      setList(all);
      setMore(next);
    } catch (e) {
      if (my !== run.current) return;
      setErr((e as Error).message);
    }
    setLoading(false);
  };
  useEffect(() => {
    document.title = '题目广场 · 五子棋多人混战';
  }, []);
  useEffect(() => {
    setList([]);
    void load([]);
  }, [f]);

  const done = getLocal().done;
  const seen = new Set<string>();
  const shown = list.filter((p) => !seen.has(p.id) && seen.add(p.id) && (!f.fresh || (!p.mine && !(p.id in done))));
  const [makeOpen, setMakeOpen] = useState(false);
  const chip = (on: boolean, label: string, patch: Partial<Filter>, onPick?: () => void) => (
    <button key={label} type="button" class={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => { setF({ ...f, ...patch }); onPick?.(); }}>{label}</button>
  );
  return (
    <div class="page">
      <PageHead title="题目广场" onBack={() => goBack('/practice')} />
      <div class="pz-body">
        <div class="pz-seg" role="group" aria-label="排序">
          {([['new', '最新'], ['hot', '点赞最多']] as const).map(([k, name]) => (
            <button key={k} type="button" class={f.sort === k ? 'on' : ''} aria-pressed={f.sort === k} onClick={() => setF({ ...f, sort: k })}>{name}</button>
          ))}
        </div>
        <div class="pz-row pz-wrap">
          {chip(!f.side && !f.rule && !f.fresh, '全部', { side: '', rule: '', fresh: false }, () => setMakeOpen(true))}
          {chip(f.side === 'black', '黑先', { side: f.side === 'black' ? '' : 'black' })}
          {chip(f.side === 'white', '白先', { side: f.side === 'white' ? '' : 'white' })}
          {chip(f.rule === 'renju', '有禁', { rule: f.rule === 'renju' ? '' : 'renju' })}
          {chip(f.rule === 'freestyle', '无禁', { rule: f.rule === 'freestyle' ? '' : 'freestyle' })}
          {chip(f.fresh, '没做过', { fresh: !f.fresh })}
        </div>
        {makeOpen ? (
          <Link href="/p/new" class="btn btn-accent btn-block">＋ 我要出题</Link>
        ) : (
          <div class="pz-hint"><span class="pz-arrow" aria-hidden="true">↑</span><span class="pz-fancy">可以自己出题哦</span></div>
        )}
        {shown.map((p) => <PlazaCard key={p.id} p={p} />)}
        {err ? <Empty text={err} /> : loading ? <Empty text="加载中…" /> : !shown.length ? <Empty text="还没有这样的题" /> : more ? <button type="button" class="btn" onClick={() => void load(list)}>加载更多</button> : null}
      </div>
    </div>
  );
}
