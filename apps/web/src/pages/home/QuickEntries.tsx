import { QUICK_MAX, homeImageUrl, type QuickEntry, type QuickIcon } from '@renju/core';
import { homeSeen } from '../../homeSeen.ts';
import { openHomeLink } from '../../homeLinks.ts';

/** 内置图标（线形 24px，和底部 tab 同一种画法） */
export const QUICK_ICON_PATHS: Record<QuickIcon, string> = {
  robot: 'M5 8h14v11H5zM12 4v4M9 13h.01M15 13h.01M9.5 16.5h5',
  enter: 'M14 4h6v16h-6M4 12h11M11 8l4 4-4 4',
  book: 'M4 4h7a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-5a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h5z',
  grid: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
  plaza: 'M4 20V9l8-5 8 5v11M9 20v-6h6v6',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8',
  spark: 'M12 3v5M12 16v5M3 12h5M16 12h5M12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  chat: 'M4 5h16v11H9l-5 4z',
};

export function QuickIconSvg({ name, size = 28 }: { name: QuickIcon; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={QUICK_ICON_PATHS[name]} />
    </svg>
  );
}

/** 首页快捷入口：一行 4 个，最多两行 */
export function QuickEntries({ items }: { items: QuickEntry[] }) {
  if (!items.length) return null;
  return (
    <nav class="hq" aria-label="快捷入口">
      {items.slice(0, QUICK_MAX).map((q) => (
        <button key={q.id} type="button" class="hq-item" onClick={() => openHomeLink(q.link, { slot: 'quick', id: q.id })}>
          <span class="hq-icon">
            {q.icon.kind === 'image' ? <img src={homeImageUrl(q.icon.file)} alt="" /> : <QuickIconSvg name={q.icon.name} />}
            {q.corner === 'dot' ? <i class="red-dot" aria-label="有新动静" /> : null}
            {q.corner === 'new' && !homeSeen(q.id) ? <span class="badge-new hq-new">新</span> : null}
          </span>
          {q.name}
        </button>
      ))}
    </nav>
  );
}
