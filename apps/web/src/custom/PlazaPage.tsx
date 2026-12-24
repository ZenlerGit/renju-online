import { useEffect, useRef, useState } from 'preact/hooks';
import type { CustomPuzzle } from '@renju/core';
import { Link } from 'wouter-preact';
import { goBack, setSearch, useSearch } from '../nav.ts';
import { getLocal, listPuzzles } from './api.ts';
import { Empty, PageHead, PlazaCard } from './parts.tsx';

/** 筛选：每组最多选一个，组和组可以一起选；再点一下取消。rule 只在 VCT 下有，style 只在 VCF 下有 */
const GROUPS = {
  kind: [['', '全部'], ['vct', 'VCT'], ['vcf', 'VCF']],
  rule: [['renju', '有禁'], ['freestyle', '无禁']],
  style: [['plain', '普通'], ['fun', '趣味']],
  side: [['black', '黑先'], ['white', '白先']],
  /** 按本机记录；自己出的题两边都不算 */
  done: [['yes', '做过'], ['no', '没做过']],
} as const;
type Group = keyof typeof GROUPS;

/** 题目广场：最新 / 点赞最多，按题型、先手、做没做过筛；选了什么记在网址里 */
export function PlazaPage() {
  const search = useSearch();
  const q = Object.fromEntries(new URLSearchParams(search)) as Partial<Record<Group | 'sort', string>>;
  const pick = (key: Group | 'sort', value: string) => setSearch({ ...q, ...(key === 'kind' ? { rule: '', style: '' } : {}), [key]: value });
  const [list, setList] = useState<CustomPuzzle[]>([]);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  /** 换了筛选后，前一次还没回来的结果作废 */
  const run = useRef(0);

  const done = getLocal().done;
  const fits = (p: CustomPuzzle) => !q.done || (!p.mine && p.id in done === (q.done === 'yes'));

  const load = async (old: CustomPuzzle[]) => {
    const my = ++run.current;
    setLoading(true);
    setErr('');
    try {
      let all = old;
      let next = true;
      let found = false;
      // 整页都不合「做过 / 没做过」就接着往下拿
      while (next && !found) {
        const d = await listPuzzles({ sort: q.sort ?? '', kind: q.kind ?? '', rule: q.rule ?? '', style: q.style ?? '', side: q.side ?? '', offset: String(all.length) });
        if (my !== run.current) return;
        all = [...all, ...d.puzzles];
        next = d.more;
        found = d.puzzles.some(fits);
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
    document.title = '题目广场 · 群弈五子棋';
  }, []);
  useEffect(() => {
    setList([]);
    void load([]);
  }, [search]);

  const seen = new Set<string>();
  const shown = list.filter((p) => !seen.has(p.id) && seen.add(p.id) && fits(p));
  const chips = (key: Group) => (
    <div key={key} class="pz-group" role="group">
      {GROUPS[key].map(([value, name]) => {
        const on = (q[key] ?? '') === value;
        return <button key={value} type="button" class={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => pick(key, on ? '' : value)}>{name}</button>;
      })}
    </div>
  );
  return (
    <div class="page">
      <PageHead title="题目广场" onBack={() => goBack('/practice')} />
      <div class="pz-body">
        <div class="pz-seg" role="group" aria-label="排序">
          {([['', '最新'], ['hot', '点赞最多']] as const).map(([k, name]) => (
            <button key={k} type="button" class={(q.sort ?? '') === k ? 'on' : ''} aria-pressed={(q.sort ?? '') === k} onClick={() => pick('sort', k)}>{name}</button>
          ))}
        </div>
        <div class="pz-filters">
          {chips('kind')}
          <div class="pz-filter-row">{([...(q.kind === 'vct' ? ['rule'] : q.kind === 'vcf' ? ['style'] : []), 'side', 'done'] as Group[]).map(chips)}</div>
        </div>
        {shown.map((p) => <PlazaCard key={p.id} p={p} />)}
        {err ? <Empty text={err} /> : loading ? <Empty text="加载中…" /> : !shown.length ? <Empty text="还没有这样的题" /> : more ? <button type="button" class="btn" onClick={() => void load(list)}>加载更多</button> : null}
        <div class="pz-dock">
          <Link href={`/p/new?${new URLSearchParams({ kind: q.kind ?? '', rule: q.rule ?? '', style: q.style ?? '' })}`} class="btn btn-accent btn-block">＋ 我要出题</Link>
        </div>
      </div>
    </div>
  );
}
