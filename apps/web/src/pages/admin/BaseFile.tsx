import { useRef, useState } from 'preact/hooks';
import { call } from './kit.tsx';

/**
 * 题库的基础题库：内容不在仓库里，在服务器数据目录，这里整份换。
 * 选一个 JSON 文件发给 path，换好马上生效，上传的题和后台设置不动。
 */
export function BaseFileCard({ note, path, onDone, onOk, onError, onOut }: { note: string; path: string; onDone: () => void; onOk: (t: string) => void; onError: (t: string) => void; onOut: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (f: File) => {
    let raw: unknown;
    try {
      raw = JSON.parse(await f.text());
    } catch {
      return onError('不是 JSON 文件');
    }
    if (!confirm(`用「${f.name}」整份换掉基础题库？上传的题和后台设置不动。`)) return;
    setBusy(true);
    const r = await call<{ count: number; dropped: number }>('POST', path, raw);
    setBusy(false);
    if (r.status === 401) return onOut();
    if (!r.ok) return onError(r.data.error ?? '没换成');
    onOk(`基础题库换好了：收了 ${r.data.count} 题${r.data.dropped ? `，${r.data.dropped} 题没收` : ''}`);
    onDone();
  };
  return (
    <section class="adm-card adm-pad">
      <div class="adm-row-between" style={{ gap: '10px', flexWrap: 'wrap' }}>
        <div>
          <h2 class="adm-h2">基础题库</h2>
          <p class="adm-hint">{note}</p>
        </div>
        <input ref={input} type="file" accept=".json" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void pick(f); }} />
        <button type="button" class="adm-btn adm-btn-sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? '换中…' : '换基础题库'}</button>
      </div>
    </section>
  );
}
