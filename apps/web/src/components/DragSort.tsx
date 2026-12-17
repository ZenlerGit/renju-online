/**
 * 拖动排序：每一行放一个 ≡ 把手，按住上下拖，松手后按新顺序排列。
 * 行元素加 data-sort-row，同一个列表的行要在同一个父元素下（表格的 tr、普通 div 都行）。
 * 规则列表、规则分类、快捷短语等所有后台能自定义的列表都用它。
 */
export function moveItem<T>(list: T[], from: number, to: number): void {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return;
  const [x] = list.splice(from, 1);
  list.splice(to, 0, x!);
}

export function DragHandle({ index, onMove, label }: { index: number; onMove: (from: number, to: number) => void; label: string }) {
  const down = (e: PointerEvent) => {
    const handle = e.currentTarget as HTMLElement;
    const row = handle.closest('[data-sort-row]') as HTMLElement | null;
    const box = row?.parentElement;
    if (!row || !box) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const rows = Array.from(box.children).filter((el): el is HTMLElement => el instanceof HTMLElement && el.hasAttribute('data-sort-row'));
    const mids = rows.map((r) => {
      const b = r.getBoundingClientRect();
      return b.top + b.height / 2;
    });
    const startY = e.clientY;
    const h = row.getBoundingClientRect().height;
    let to = index;
    row.classList.add('sort-dragging');
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      row.style.transform = `translateY(${dy}px)`;
      const y = mids[index]! + dy;
      to = mids.filter((m, i) => i !== index && m < y).length;
      rows.forEach((r, i) => {
        if (i === index) return;
        const shift = index < to && i > index && i <= to ? -h : index > to && i >= to && i < index ? h : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
        r.style.transition = 'transform 0.18s';
      });
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      row.classList.remove('sort-dragging');
      rows.forEach((r) => ((r.style.transform = ''), (r.style.transition = '')));
      if (to !== index) onMove(index, to);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };
  return (
    <button
      type="button"
      class="drag-handle"
      aria-label={`拖动排序：${label}（也可以用上下方向键）`}
      title="按住拖动排序"
      onPointerDown={down}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp') (e.preventDefault(), onMove(index, index - 1));
        if (e.key === 'ArrowDown') (e.preventDefault(), onMove(index, index + 1));
      }}
    >
      ≡
    </button>
  );
}
