import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import './Tip.css';

interface Tip {
  /** 大字 */
  title: string;
  /** 大字下面的小字 */
  text?: string;
  /** 要点的东西；有它就不自动消失 */
  action?: ComponentChildren;
}

const SHOW_MS = 2200;

/** 屏幕正中的大字提示，后面压一层暗色；过一会儿自己消失，点哪里都能马上关 */
export function useTip(): [ComponentChildren, (tip: Tip | null) => void] {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    if (!tip || tip.action) return;
    const timer = setTimeout(() => setTip(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [tip]);
  const view = tip ? (
    <div class="pz-tip" role="alert" onClick={() => setTip(null)}>
      <b>{tip.title}</b>
      {tip.text ? <span>{tip.text}</span> : null}
      {tip.action}
    </div>
  ) : null;
  return [view, setTip];
}
