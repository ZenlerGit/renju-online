import { useEffect, useState } from 'preact/hooks';
import type { PickPresets } from '@renju/core';
import { useSite } from '../site.ts';
import { applyPickPreset } from '../prefs.ts';
import { NAMED_EVENT } from './NicknameGate.tsx';

const KEY = 'renju.pick';

/** 这台设备选过游玩方式（或跳过）就不再问 */
function picked(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true;
  }
}

function markPicked(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {}
}

/**
 * 新玩家第一次起好名字后问一次：安静下棋 / 热闹娱乐。
 * 只在本次打开网页时起名才弹（老玩家刷新不弹）。右上角跳过就保持默认值。
 */
export function PickModeGate() {
  const site = useSite();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => {
      if (!picked()) setOpen(true);
    };
    addEventListener(NAMED_EVENT, on);
    return () => removeEventListener(NAMED_EVENT, on);
  }, []);
  if (!open) return null;
  const choose = (which: keyof PickPresets | null) => {
    if (which) applyPickPreset(site.pickPresets[which]);
    markPicked();
    setOpen(false);
  };
  return (
    <div class="overlay" role="dialog" aria-modal="true" aria-label="选游玩方式">
      <div class="dialog" style={{ position: 'relative' }}>
        <button type="button" class="btn btn-sm" style={{ position: 'absolute', top: '10px', right: '10px' }} onClick={() => choose(null)}>
          跳过
        </button>
        <span class="bold" style={{ fontSize: '18px' }}>你想怎么玩？</span>
        <span class="small muted">以后在设置里随时能改</span>
        <button type="button" class="btn btn-block" onClick={() => choose('quiet')}>
          <span class="bold">安静下棋</span>
          <span class="tiny muted" style={{ display: 'block' }}>不要特效、道具、弹幕，专心下棋</span>
        </button>
        <button type="button" class="btn btn-primary btn-block" onClick={() => choose('lively')}>
          <span class="bold">热闹娱乐</span>
          <span class="tiny" style={{ display: 'block' }}>特效、道具、弹幕全都开</span>
        </button>
      </div>
    </div>
  );
}
