import { useEffect, useState } from 'preact/hooks';
import { singleOnly } from '../engine/analyze.ts';

export const SINGLE_TIP = '当前为单线程计算，想体验多线程快速计算，可移步 APP';

/** 这台设备的 AI 只能单线程算时，提一句可以去 App */
export function SingleTip() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let alive = true;
    void singleOnly().then((s) => alive && setShow(s), () => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return show ? <p class="tiny muted" style={{ margin: '4px 0' }}>{SINGLE_TIP}</p> : null;
}
