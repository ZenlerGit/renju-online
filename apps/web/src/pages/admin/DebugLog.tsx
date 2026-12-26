import { useEffect, useState } from 'preact/hooks';
import { call, Card, Field, Toggle, type FormProps } from './kit.tsx';
import { DEBUG_ITEMS } from '../../engine/debug.ts';

interface Row {
  at: string;
  device: string;
  kind: string;
  text: string;
}

const KINDS: Record<string, string> = { ...Object.fromEntries(Object.entries(DEBUG_ITEMS).map(([k, v]) => [k, v.name])), run: '计算', note: '提示', rejection: '报错', 'engine-error': '引擎出错' };

function deviceOf(ua: string): string {
  const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? '安卓' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : '其他';
  const app = /MicroMessenger/i.test(ua) ? '微信' : /; wv\)/.test(ua) ? 'App' : '浏览器';
  return `${os} ${app}`;
}

/** 一行日志：时间 UA {"build","kind","data"}；太长被截断的 JSON 就原样显示 */
export function parseLog(line: string): Row {
  const m = /^(\S+) (.*?) (\{.*)$/.exec(line);
  if (!m) return { at: '', device: '', kind: '', text: line };
  const at = new Date(m[1]!).toLocaleString('zh-CN', { hour12: false });
  const device = deviceOf(m[2]!);
  try {
    const { kind, data } = JSON.parse(m[3]!) as { kind: string; data: unknown };
    let text = typeof data === 'string' ? data : kind === 'env' ? (data as { env: string }).env : JSON.stringify(data);
    if (kind === 'run') {
      const r = data as { tag: string; mode: string; ms: number; info: string; result: string; speed?: number };
      const depth = /Depth (\S+)/.exec(r.info)?.[1];
      text = [r.tag, r.mode, `${(r.ms / 1000).toFixed(1)} 秒`, depth ? `第 ${depth} 层` : '', r.speed ? `每秒 ${(r.speed / 10_000).toFixed(1)} 万步` : '', r.result].filter(Boolean).join(' · ');
    }
    return { at, device, kind: KINDS[kind] ?? kind, text };
  } catch {
    return { at, device, kind: '', text: m[3]! };
  }
}

/** 调试日志：打开了调试的设备发来的引擎信息和报错，只读，最新的在前 */
export function DebugLog({ c, set }: FormProps) {
  const [lines, setLines] = useState<string[] | null>(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const load = () =>
    void call<{ lines: string[] }>('GET', '/api/manage/debug/log').then((r) => {
      if (r.ok) setLines(r.data.lines);
      setErr(r.ok ? '' : (r.data.error ?? '读取失败'));
    });
  useEffect(load, []);
  return (
    <>
      <Card title="调试模式">
        <div class="adm-form">
          <Field label="允许设备打开调试" hint="打开并保存后，在哪台设备的「意见反馈」里输入「调试模式」提交，那台设备就出现调试条；再输一次关掉。调试条里点「开关」，勾哪项才显示哪项、才把哪项发到下面（每台设备自己记），标了「刷新后记」的勾上后刷新一次页面。别的玩家看不到。" wide>
            <Toggle on={c.bots.debugMode} label="允许设备打开调试" onChange={(v) => set((x) => (x.bots.debugMode = v))} />
          </Field>
        </div>
      </Card>
      <Card
        title="调试日志"
        right={
          <span class="adm-inline">
            <button type="button" class="adm-btn adm-btn-sm" onClick={load}>刷新</button>
            <button type="button" class="adm-btn adm-btn-sm" disabled={!lines?.length} onClick={() => void navigator.clipboard.writeText(lines!.join('\n')).then(() => setCopied(true))}>{copied ? '已复制' : '复制全部'}</button>
            <button type="button" class="adm-btn adm-btn-sm adm-btn-danger" disabled={!lines?.length} onClick={() => confirm('清空全部调试日志？清了就找不回来。') && void call('POST', '/api/manage/debug/clear').then(load)}>清空</button>
          </span>
        }
      >
        {err ? <p class="adm-warn">{err}</p> : !lines ? <p class="adm-muted">加载中…</p> : !lines.length ? <p class="adm-muted">还没有日志。</p> : (
          <div class="adm-table-wrap">
            <table class="adm-table adm-table-log">
              <thead><tr><th>时间</th><th>设备</th><th>类型</th><th>内容</th></tr></thead>
              <tbody>
                {lines.map(parseLog).map((r, i) => (
                  <tr key={i}><td class="adm-num">{r.at}</td><td>{r.device}</td><td>{r.kind}</td><td class="adm-log-text">{r.text.length > 200 ? <details><summary>点开看全部</summary>{r.text}</details> : r.text}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
