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
  /** 里面有要填的：点空白处不关 */
  keep?: boolean;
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
  // 有要填的：弹出键盘时跟着缩到看得见的那块里居中，按钮不被键盘盖住
  const [box, setBox] = useState<{ top: string; bottom: string } | undefined>(undefined);
  const keep = !!tip?.keep;
  useEffect(() => {
    const vv = window.visualViewport;
    if (!keep || !vv) return;
    const fit = () => setBox({ top: `${vv.offsetTop}px`, bottom: `${Math.max(0, document.documentElement.clientHeight - vv.offsetTop - vv.height)}px` });
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
      setBox(undefined);
    };
  }, [keep]);
  const view = tip ? (
    <div class="pz-tip" role="alert" style={box} onClick={() => tip.keep || setTip(null)}>
      <b>{tip.title}</b>
      {tip.text ? <span>{tip.text}</span> : null}
      {tip.action}
    </div>
  ) : null;
  return [view, setTip];
}
