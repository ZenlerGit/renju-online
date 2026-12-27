import { useState } from 'preact/hooks';
import { SIMPLE_MODE_OPEN, type Mode } from '../mode.ts';
import { ModeSwitchDialog } from './ModeSwitch.tsx';

/** 顶栏的模式木牌：写当前模式，点了弹确认再切到另一个模式 */
export function ModePlate({ mode }: { mode: Mode }) {
  const [open, setOpen] = useState(false);
  if (!SIMPLE_MODE_OPEN) return null;
  const name = mode === 'simple' ? '简易模式' : '完整模式';
  return (
    <>
      <button type="button" class={`mode-plate ${mode === 'simple' ? 'light' : 'dark'}`} aria-label={`切换界面模式，现在是${name}`} onClick={() => setOpen(true)}>
        {name}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M7 7h11l-3-3M17 17H6l3 3" />
        </svg>
      </button>
      {open ? <ModeSwitchDialog to={mode === 'simple' ? 'full' : 'simple'} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
