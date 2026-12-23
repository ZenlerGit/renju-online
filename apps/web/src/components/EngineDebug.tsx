import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { debugEnvLine, debugState, debugText, ENGINE_DEBUG, serverCompareOn, serverDebugOn, setServerCompare, subscribeDebug } from '../engine/debug.ts';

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

/** 引擎调试面板：固定在屏幕底部，点一下收起或展开 */
export function EngineDebug() {
  const [, tick] = useState(0);
  const [open, setOpen] = useState(true);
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
  const copy = (e: Event) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(debugText()).then(() => setCopied(true), () => undefined);
  };
  return (
    <div class="eng-debug" onClick={() => setOpen(!open)}>
      <div>🛠 {debugEnvLine()}</div>
      {open ? (
        <>
          {serverDebugOn() ? (
            <label onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={serverCompareOn()} onChange={(e) => setServerCompare((e.target as HTMLInputElement).checked)} /> 复盘单步分析时服务器也算（对比）
            </label>
          ) : null}
          {notes.map((n, i) => (
            <div key={i} class="eng-note">{n}</div>
          ))}
          <button type="button" class="eng-copy" onClick={copy}>{copied ? '已复制' : '复制记录'}</button>
          {runs.map((r, i) => (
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
          ))}
        </>
      ) : null}
    </div>
  );
}
