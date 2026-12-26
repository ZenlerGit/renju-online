import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { DEBUG_ITEMS, debugEnvLine, debugItemChecked, debugOn, debugState, debugText, ENGINE_DEBUG, setDebugItem, subscribeDebug, type DebugItem } from '../engine/debug.ts';

let host: HTMLDivElement | null = null;
/** 按调试开关挂上或拿掉面板（开过就不重复挂） */
export function syncEngineDebugPanel(): void {
  if (ENGINE_DEBUG && !host) {
    host = document.createElement('div');
    document.body.appendChild(host);
    render(<EngineDebug />, host);
  } else if (!ENGINE_DEBUG && host) {
    render(null, host);
    host.remove();
    host = null;
  }
}

/** 调试条：固定在屏幕底部，点一下收起或展开；「开关」里勾哪项才显示、才记哪项 */
export function EngineDebug() {
  const [, tick] = useState(0);
  const [open, setOpen] = useState(true);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    const off = subscribeDebug(() => tick((n) => n + 1));
    const t = window.setInterval(() => tick((n) => n + 1), 500);
    return () => {
      off();
      window.clearInterval(t);
    };
  }, []);
  const [copied, setCopied] = useState(false);
  const { runs, notes } = debugState();
  const now = Date.now();
  const stop = (e: Event) => e.stopPropagation();
  const copy = (e: Event) => {
    stop(e);
    void navigator.clipboard?.writeText(debugText()).then(() => setCopied(true), () => undefined);
  };
  const on = (Object.keys(DEBUG_ITEMS) as DebugItem[]).filter(debugItemChecked).length;
  return (
    <div class="eng-debug" onClick={() => setOpen(!open)}>
      <div>
        🛠 调试 · 开了 {on} 项
        <button type="button" class="eng-copy" onClick={(e) => (stop(e), setOpen(true), setPicking(!picking))}>{picking ? '收起开关' : '开关'}</button>
        <button type="button" class="eng-copy" onClick={copy}>{copied ? '已复制' : '复制记录'}</button>
      </div>
      {open ? (
        <>
          {picking
            ? (Object.entries(DEBUG_ITEMS) as [DebugItem, (typeof DEBUG_ITEMS)[DebugItem]][]).map(([item, { name, hint }]) => (
                <label key={item} class="eng-item" onClick={stop}>
                  <input type="checkbox" checked={debugItemChecked(item)} onChange={(e) => setDebugItem(item, (e.target as HTMLInputElement).checked)} /> <b>{name}</b> {hint}
                </label>
              ))
            : null}
          {debugOn('env') ? <div>{debugEnvLine()}</div> : null}
          {notes.map((n, i) => (
            <div key={i} class="eng-note">{DEBUG_ITEMS[n.item].name}：{n.text}</div>
          ))}
          {debugOn('engine')
            ? runs.map((r, i) => (
                <div key={r.id}>
                  <b>{r.tag}</b> · {r.mode} · {r.budget} · {(((r.endedAt ?? now) - r.startedAt) / 1000).toFixed(1)}秒 {r.result ? `· ${r.result}` : '· 计算中'}
                  {i === 0 ? (
                    r.log.map((line, k) => (
                      <div key={k} class="eng-info">{line}</div>
                    ))
                  ) : r.info ? (
                    <div class="eng-info">{r.info}</div>
                  ) : null}
                </div>
              ))
            : null}
        </>
      ) : null}
    </div>
  );
}
