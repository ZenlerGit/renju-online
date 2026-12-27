import { useEffect, useState } from 'preact/hooks';
import { STEP_SHOW, toCoord, type StarterPicks, type StepBookRow, type StepState } from '@renju/core';
import { Card, fmtTime } from './kit.tsx';

const STATE: Record<StepState, [string, string]> = {
  ok: ['已验证', 'good'],
  author: ['作者标的', 'plain'],
  gap: ['有缺口', 'bad'],
  none: ['没有必胜打法', 'bad'],
};
type Entry = StepBookRow['entries'][number];

/** 批量勾：每个白 4 的一打，只勾已验证和作者标的 */
const firsts = (b: StepBookRow) => b.entries.filter((e) => e.rank === 1 && (e.state === 'ok' || e.state === 'author'));

/** 新手必学：从谱库里按 开局 → 白 4 → 第几打 勾，保存就生效 */
export function StarterPicker({ books, saved, onSave }: { books: StepBookRow[]; saved: StarterPicks; onSave: (p: StarterPicks) => void }) {
  const [draft, setDraft] = useState(saved);
  const [open, setOpen] = useState<string[]>(books.length === 1 ? [books[0]!.title] : []);
  useEffect(() => setDraft(saved), [JSON.stringify(saved)]);
  const picks = new Set(draft.picks);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const change = (list: readonly Entry[], on: boolean) => {
    const next = new Set(picks);
    for (const e of list) if (on) next.add(e.id);
    else next.delete(e.id);
    setDraft({ ...draft, picks: [...next] });
  };
  const all = books.flatMap((b) => b.entries);
  const fours = (b: StepBookRow) => [...new Set(b.entries.map((e) => e.w4))];
  /** 批量勾的时候跳过了几个白 4 */
  const skipped = (list: readonly StepBookRow[]) => list.reduce((n, b) => n + fours(b).length - new Set(firsts(b).map((e) => e.w4)).size, 0);
  const batch = (list: StepBookRow[], entries: readonly Entry[]) => (
    <span class="adm-chips">
      <button type="button" class="adm-btn" onClick={() => change(list.flatMap(firsts), true)}>勾上所有白 4 的一打{skipped(list) ? `（${skipped(list)} 个白 4 的一打没有必胜，跳过）` : ''}</button>
      <button type="button" class="adm-btn" onClick={() => change(entries, false)}>全不勾</button>
    </span>
  );
  return (
    <Card title="新手必学" note="从谱库里勾，保存以后马上生效，不用发布。一个都没勾时，前台不显示「新手必学」。" right={<button type="button" class="adm-btn adm-btn-primary" disabled={!dirty} onClick={() => onSave(draft)}>保存</button>}>
      <div class="adm-learn-row"><b class="adm-learn-name">全部 {books.length} 个开局　勾了 {all.filter((e) => picks.has(e.id)).length} 个打点</b>{batch(books, all)}</div>
      {books.map((b) => {
        const shown = open.includes(b.title);
        return (
          <div key={b.title}>
            <div class="adm-learn-row">
              <button type="button" class="adm-branch-name" aria-expanded={shown} onClick={() => setOpen(shown ? open.filter((x) => x !== b.title) : [...open, b.title])}><b>{shown ? '▾' : '▸'} {b.title}</b>　勾了 {b.entries.filter((e) => picks.has(e.id)).length} 个</button>
              <span class="adm-hint">谱库 {fmtTime(b.made)}　{(b.bytes / 1e6).toFixed(0)} MB</span>
            </div>
            {shown ? (
              <div class="adm-pick">
                {batch([b], b.entries)}
                <label>白每步先标几个防点 <input class="adm-input" type="number" min={1} max={225} value={draft.show[b.title] ?? STEP_SHOW} onChange={(e) => {
                  const n = Math.round(Number((e.currentTarget as HTMLInputElement).value));
                  if (n >= 1 && n <= 225) setDraft({ ...draft, show: { ...draft.show, [b.title]: n } });
                }} /><span class="adm-hint">其余的点「更多」看；棋谱学习里也按这个</span></label>
                {fours(b).map((w4) => (
                  <fieldset key={w4}>
                    <legend>{w4}　{toCoord(b.entries.find((e) => e.w4 === w4)!.at4)}</legend>
                    {b.entries.filter((e) => e.w4 === w4).map((e) => (
                      <label key={e.id}>
                        <input type="checkbox" checked={picks.has(e.id) && e.state !== 'none'} disabled={e.state === 'none'} onChange={(ev) => change([e], (ev.currentTarget as HTMLInputElement).checked)} />
                        {e.rank} 打 {toCoord(e.at5)} <span class={`adm-verdict ${STATE[e.state][1]}`}>{STATE[e.state][0]}</span>
                      </label>
                    ))}
                  </fieldset>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </Card>
  );
}
