import { useEffect, useState } from 'preact/hooks';
import { debugEnvLine, debugState, serverCompareOn, setServerCompare, subscribeDebug } from '../engine/debug.ts';

/** 测试环境的引擎调试面板：固定在屏幕底部，点一下收起或展开 */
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
  const { runs, notes } = debugState();
  const now = Date.now();
  return (
    <div class="eng-debug" onClick={() => setOpen(!open)}>
      <div>🛠 {debugEnvLine()}</div>
      {open ? (
        <>
          <label onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={serverCompareOn()} onChange={(e) => setServerCompare((e.target as HTMLInputElement).checked)} /> 复盘单步分析时服务器也算（对比）
          </label>
          {notes.map((n, i) => (
            <div key={i} class="eng-note">{n}</div>
          ))}
          {runs.map((r) => (
            <div key={r.id}>
              <b>{r.tag}</b> · {r.mode} · {r.budget} · {(((r.endedAt ?? now) - r.startedAt) / 1000).toFixed(1)}秒 {r.result ? `· ${r.result}` : '· 计算中'}
              {r.info ? <div class="eng-info">{r.info}</div> : null}
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}
