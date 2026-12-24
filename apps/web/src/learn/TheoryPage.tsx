import { useEffect, useState } from 'preact/hooks';
import type { TheoryCard } from '@renju/core';
import { up } from '../nav.ts';
import { getJson, loadIndex } from './api.ts';
import { TermSheet } from './terms.tsx';

/** 名词和棋理（/learn/t），按分类列 */
export function TheoryPage() {
  const [all, setAll] = useState<TheoryCard[]>([]);
  const [open, setOpen] = useState<TheoryCard | null>(null);
  useEffect(() => void loadIndex().then((i) => (i.theory ? getJson<TheoryCard[]>(`/learndata/${i.theory}`) : [])).then(setAll, () => undefined), []);
  return (
    <div class="page ln">
      <header class="ln-top"><button type="button" class="ln-icon" aria-label="返回" onClick={() => up('/learn/basics')}>‹</button><b class="grow">名词</b></header>
      <div class="ln-theory">
        {[...new Set(all.map((t) => t.group))].map((g) => (
          <section key={g}>
            <h2>{g}</h2>
            {all.filter((t) => t.group === g).map((t) => (
              <button key={t.id} type="button" class="card" onClick={() => setOpen(t)}><b>{t.name}</b><span>{t.text}</span></button>
            ))}
          </section>
        ))}
      </div>
      {open ? <TermSheet term={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
