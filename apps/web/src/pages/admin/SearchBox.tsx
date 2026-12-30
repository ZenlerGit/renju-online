import { render, type VNode } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { MENU, PAGES, type AdminPageMeta, type PageId } from './menu.ts';

/**
 * 搜设置。条目不用手写：把每一页在页面外画一遍，收集卡片标题、每一项的名字和说明，
 * 所以新加的设置自动搜得到。要向服务器取数据的页画不全，在 EXTRA 里补几条。
 */
export interface Hit {
  page: PageId;
  tab: string;
  /** 卡片标题 */
  heading: string;
  /** 这一项的名字；空的是整张卡片或整页 */
  label: string;
  hint: string;
}

/** 别的叫法 → 设置里的字 */
const ALIAS: [string, string][] = [
  ['看答案', '每人每天能看几道题的答案'],
  ['机器人', 'AI'], ['引擎', 'AI'], ['读秒', '步时'], ['加秒', '加时'], ['皮肤', '主题'], ['手数', '序号'], ['音效', '声音'],
  ['赛博斗蛐蛐', '每步至少'], ['间隔', '每步至少'], ['记录', '日志'], ['回退', '后台改动'], ['tg', '部署通知'], ['小程序', '小游戏'], ['底栏', '房间布局'], ['记忆表', '内存'], ['空闲', '闲置'], ['思考时间', '每步最长'], ['Telegram', '部署通知'], ['SMTP', '发件邮箱'], ['授权码', '发件邮箱'], ['验证码', '发件邮箱'], ['在线人数', '在线玩家'],
];

const EXTRA: Omit<Hit, 'hint'>[] = [
  { page: 'rules', tab: 'list', heading: '规则分类', label: '' },
  { page: 'rules', tab: 'names', heading: '标准开局', label: '' },
  { page: 'rules', tab: 'names', heading: '自定义开局', label: '' },
  { page: 'rules', tab: 'names', heading: '平衡开局库', label: '' },
  { page: 'rules', tab: 'book', heading: '开局库', label: '' },
  { page: 'rules', tab: 'book', heading: '结论类型', label: '' },
  { page: 'endgame', tab: 'vcf', heading: '题库总览', label: '' },
  { page: 'endgame', tab: 'vcf', heading: '上传求解结果', label: '' },
  { page: 'endgame', tab: 'vcf', heading: 'PK 房间可选题数', label: '' },
  { page: 'endgame', tab: 'sanshou', heading: 'VCT 题集', label: '每人每天能看几道题的答案' },
  { page: 'endgame', tab: 'sanshou', heading: '上传题集', label: '' },
  { page: 'endgame', tab: 'puzzles', heading: '玩家出的题', label: '' },
  { page: 'ai', tab: 'endgame', heading: 'VCT 的防守方', label: '每步最长' },
  { page: 'ai', tab: 'endgame', heading: 'VCT 的防守方', label: '计算量' },
  { page: 'logs', tab: 'debug', heading: '调试模式', label: '允许设备打开调试' },
  { page: 'players', tab: 'events', heading: '数据报表', label: '' },
  { page: 'players', tab: 'events', heading: '明细保留', label: '' },
];

function collect(draw: (page: PageId, tab: string) => VNode | null): Hit[] {
  const out: Hit[] = [];
  for (const p of PAGES) {
    for (const t of p.tabs) {
      out.push({ page: p.id, tab: t.id, heading: '', label: t.name, hint: t.desc ?? (t.name ? '' : p.desc) });
      const node = draw(p.id, t.id);
      if (!node) continue;
      const box = document.createElement('div');
      render(node, box);
      for (const card of Array.from(box.querySelectorAll('.adm-card'))) {
        const heading = card.querySelector('.adm-h2')?.textContent ?? '';
        out.push({ page: p.id, tab: t.id, heading, label: '', hint: card.querySelector('.adm-note')?.textContent ?? '' });
        for (const el of Array.from(card.querySelectorAll('.adm-label'))) out.push({ page: p.id, tab: t.id, heading, label: el.textContent ?? '', hint: el.parentElement?.querySelector('.adm-hint')?.textContent ?? '' });
      }
      render(null, box);
    }
  }
  for (const e of EXTRA) if (!out.some((h) => h.page === e.page && h.tab === e.tab && h.heading === e.heading && h.label === e.label)) out.push({ ...e, hint: '' });
  return out;
}

const pageOf = (id: PageId): AdminPageMeta => PAGES.find((p) => p.id === id)!;
const titleOf = (h: Hit) => h.label || h.heading || pageOf(h.page).name;
/** 「房间 › 完整模式 › 建房」 */
export function pathOf(h: Hit): string {
  const p = pageOf(h.page);
  const group = MENU.find((g) => g.pages.includes(p))!.name;
  const tab = p.tabs.find((t) => t.id === h.tab)?.name;
  return [...new Set([group, p.name, tab, h.heading])].filter((x) => x && x !== titleOf(h)).join(' › ');
}

export function search(all: readonly Hit[], text: string): Hit[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const score = (h: Hit): number => {
    const title = titleOf(h).toLowerCase();
    const path = pathOf(h).toLowerCase();
    const hint = h.hint.toLowerCase();
    let sum = 0;
    for (const w of words) {
      const alias = ALIAS.filter(([a]) => a.toLowerCase().includes(w)).map(([, b]) => b.toLowerCase());
      const s = title === w ? 9 : title.startsWith(w) ? 7 : title.includes(w) ? 6 : path.includes(w) ? 3 : hint.includes(w) ? 2 : alias.some((b) => title.includes(b)) ? 2 : alias.some((b) => path.includes(b)) ? 1 : 0;
      if (!s) return 0;
      sum += s;
    }
    return sum;
  };
  return all
    .map((h, i) => ({ h, i, s: score(h) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, 12)
    .map((x) => x.h);
}

function Marked({ text, words }: { text: string; words: string[] }) {
  const at = words.map((w) => [text.toLowerCase().indexOf(w), w.length] as const).find(([i]) => i >= 0);
  if (!at) return <>{text}</>;
  const [i, n] = at;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + n)}</mark>{text.slice(i + n)}</>;
}

export function SearchBox({ draw, onGo }: { draw: (page: PageId, tab: string) => VNode | null; onGo: (h: Hit) => void }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [index, setIndex] = useState<Hit[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => search(index, text), [index, text]);
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // 按 / 直接开始搜
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== '/' || (e.target as HTMLElement).closest('input, textarea, select')) return;
      e.preventDefault();
      input.current?.focus();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
  const pick = (h: Hit | undefined) => {
    if (!h) return;
    setText('');
    setOpen(false);
    input.current?.blur();
    onGo(h);
  };
  const show = open && words.length > 0;
  return (
    <div class="adm-search">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.8-3.8" /></svg>
      <input
        ref={input}
        type="search"
        placeholder="搜设置"
        aria-label="搜设置"
        role="combobox"
        aria-expanded={show}
        value={text}
        onFocus={() => {
          setIndex(collect(draw));
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onInput={(e) => {
          setText((e.currentTarget as HTMLInputElement).value);
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setAt((i) => Math.min(hits.length - 1, i + 1)));
          else if (e.key === 'ArrowUp') (e.preventDefault(), setAt((i) => Math.max(0, i - 1)));
          else if (e.key === 'Enter') pick(hits[at]);
          else if (e.key === 'Escape') (setText(''), input.current?.blur());
        }}
      />
      <kbd aria-hidden="true">/</kbd>
      {show ? (
        <ul class="adm-hits" role="listbox">
          {hits.length ? hits.map((h, i) => (
            <li key={`${h.page}${h.tab}${h.heading}${h.label}`} role="option" aria-selected={i === at} class={i === at ? 'on' : ''} onMouseEnter={() => setAt(i)} onMouseDown={(e) => (e.preventDefault(), pick(h))}>
              <b><Marked text={titleOf(h)} words={words} /></b>
              <span>{pathOf(h)}</span>
            </li>
          )) : <li class="none">没有找到</li>}
        </ul>
      ) : null}
    </div>
  );
}
