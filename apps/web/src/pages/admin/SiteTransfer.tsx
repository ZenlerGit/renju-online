import { useEffect, useState } from 'preact/hooks';
import { call, Card } from './kit.tsx';

/** 站点配置按模块导出、导入。导入先看差异，勾选的字段才换进来。 */

interface ModuleMeta {
  id: string;
  name: string;
  desc: string;
}

interface FieldDiff {
  key: string;
  changed: boolean;
  before: string;
  after: string;
}

interface ModuleDiff {
  id: string;
  name: string;
  fields: FieldDiff[];
}

const fieldId = (mod: string, key: string) => `${mod}/${key}`;

export function SiteTransfer() {
  const [modules, setModules] = useState<ModuleMeta[]>([]);
  const [exportPick, setExportPick] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState('');

  const [file, setFile] = useState<unknown>(null);
  const [fileName, setFileName] = useState('');
  const [diffs, setDiffs] = useState<ModuleDiff[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    void call<{ modules: ModuleMeta[] }>('GET', '/api/manage/site/modules').then((r) => {
      if (r.ok) setModules(r.data.modules);
    });
  }, []);

  const toggle = (set: Set<string>, id: string): Set<string> => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  };

  const exportNow = async () => {
    if (exportPick.size === 0) return setMsg('先勾选要导出的模块');
    const ids = modules.map((m) => m.id).filter((id) => exportPick.has(id));
    const r = await call<Record<string, unknown>>('GET', `/api/manage/site/export?modules=${ids.join(',')}`);
    if (!r.ok) return setMsg(r.data.error ?? '导出失败');
    const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `站点配置-${ids.join('+')}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setMsg(`已导出：${ids.map((id) => modules.find((m) => m.id === id)?.name ?? id).join('、')}`);
  };

  const pickFile = async (f: File | undefined) => {
    setDiffs(null);
    setPicked(new Set());
    setMsg('');
    if (!f) return;
    setFileName(f.name);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await f.text());
    } catch {
      return setMsg('这个文件不是 JSON');
    }
    const r = await call<{ modules: ModuleDiff[] }>('POST', '/api/manage/site/import/diff', parsed);
    if (!r.ok) return setMsg(r.data.error ?? '文件不对');
    setFile(parsed);
    setDiffs(r.data.modules);
    // 默认勾上有差异的字段
    const next = new Set<string>();
    for (const mod of r.data.modules) for (const f2 of mod.fields) if (f2.changed) next.add(fieldId(mod.id, f2.key));
    setPicked(next);
  };

  const apply = async () => {
    if (!diffs || picked.size === 0) return setMsg('还没选要导入的内容');
    const picks: Record<string, string[]> = {};
    for (const id of picked) {
      const [mod, key] = id.split('/') as [string, string];
      (picks[mod] ??= []).push(key);
    }
    const r = await call<{ version: number }>('POST', '/api/manage/site/import/apply', { file, picks });
    if (!r.ok) return setMsg(r.data.error ?? '导入失败');
    setMsg(`已导入，配置版本 ${r.data.version}`);
    setDiffs(null);
    setPicked(new Set());
  };

  return (
    <div>
      <Card title="导出" note="勾选要带走的模块，导出成一个 JSON 文件。不含玩家数据和机器人令牌。">
        <div class="adm-grid">
          {modules.map((m) => (
            <label key={m.id} class="adm-check">
              <input type="checkbox" checked={exportPick.has(m.id)} onChange={() => setExportPick((s) => toggle(s, m.id))} />
              <span>
                <b>{m.name}</b>
                <small> {m.desc}</small>
              </span>
            </label>
          ))}
        </div>
        <div class="adm-row">
          <button class="adm-btn" onClick={() => void exportNow()}>导出所选</button>
        </div>
      </Card>

      <Card title="导入" note="选一个导出的文件，先看每个字段的差异，勾选的才会换进当前配置。没勾的保持不变。">
        <input type="file" accept="application/json,.json" onChange={(e) => void pickFile((e.currentTarget as HTMLInputElement).files?.[0])} />
        {fileName && diffs ? <p class="adm-hint">文件：{fileName}</p> : null}
        {diffs ? (
          <div>
            {diffs.map((mod) => (
              <div key={mod.id} class="adm-diff-mod">
                <b>{mod.name}</b>
                {mod.fields.map((f) => {
                  const id = fieldId(mod.id, f.key);
                  return (
                    <div key={id} class={`adm-diff-field${f.changed ? '' : ' same'}`}>
                      <label class="adm-check">
                        <input
                          type="checkbox"
                          checked={picked.has(id)}
                          onChange={() => setPicked((s) => toggle(s, id))}
                        />
                        <span>
                          {f.key} {f.changed ? <em>（有差异）</em> : <small>（一样）</small>}
                        </span>
                      </label>
                      {f.changed ? (
                        <details>
                          <summary>看差异</summary>
                          <div class="adm-diff-cols">
                            <pre>当前：{'\n'}{f.before}</pre>
                            <pre>导入：{'\n'}{f.after}</pre>
                          </div>
                        </details>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
            <div class="adm-row">
              <button class="adm-btn adm-btn-danger" onClick={() => void apply()}>导入所选（{picked.size} 项）</button>
            </div>
          </div>
        ) : null}
      </Card>

      {msg ? <p class="adm-hint">{msg}</p> : null}
    </div>
  );
}
