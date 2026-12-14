import { useEffect, useState } from 'preact/hooks';
import type { OpeningLabel } from '@renju/core';

export function OpeningBadge({ label, animate = false }: { label: OpeningLabel | null; animate?: boolean }) {
  const [center, setCenter] = useState(false);
  const [details, setDetails] = useState(false);
  useEffect(() => {
    if (!label || !animate) { setCenter(false); return; }
    setCenter(true);
    const timer = window.setTimeout(() => setCenter(false), 1500);
    return () => window.clearTimeout(timer);
  }, [label?.id]);
  if (!label) return null;
  return <>
    <button class={`opening-badge${center ? ' center' : ''}`} onClick={() => setDetails(true)} aria-label={`${label.name}开局，查看介绍`}>
      {label.name} <span aria-hidden="true">ⓘ</span>
    </button>
    {details ? <div class="opening-modal-backdrop" onClick={() => setDetails(false)} role="presentation">
      <section class="opening-modal" role="dialog" aria-modal="true" aria-label={`${label.name}开局介绍`} onClick={(e) => e.stopPropagation()}>
        <button class="opening-modal-close" aria-label="关闭" onClick={() => setDetails(false)}>×</button>
        <span class="tiny muted">{label.kind === 'standard' ? '标准开局' : '自定义开局'}</span>
        <h2>{label.name}</h2>
        <p>{label.intro || '暂无开局介绍。'}</p>
      </section>
    </div> : null}
  </>;
}
