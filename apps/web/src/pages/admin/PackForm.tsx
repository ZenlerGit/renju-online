import { useState } from 'preact/hooks';
import { PACK_PROMPT, validatePack } from '@renju/core';
import { Card } from './kit.tsx';

/**
 * 素材包上传（第一版）：复制提示词给其他 AI，把它输出的 JSON 粘贴进来检查。
 * 检查通过只显示摘要，还没有存到站点里（存的接口下一步再加）。
 */
export function PackForm() {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(PACK_PROMPT);
      setMsg({ ok: true, lines: ['提示词已复制，粘贴给其他 AI 即可'] });
    } catch {
      setMsg({ ok: false, lines: ['复制失败，请手动选中下面的提示词'] });
    }
  };
  const check = () => {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      return setMsg({ ok: false, lines: [`不是合法的 JSON：${(e as Error).message}`] });
    }
    const r = validatePack(raw);
    if (!r.ok) return setMsg({ ok: false, lines: r.errors });
    const kind = { emote: '表情', prop: '道具', voice: '语音' }[r.pack.type];
    setMsg({ ok: true, lines: [`通过：${kind}包「${r.pack.name}」，共 ${r.pack.items.length} 项（还没存，存的接口下一步加）`] });
  };
  return (
    <Card title="素材包（表情 / 道具 / 语音）" note="表情、道具、语音都用同一个 JSON 格式。先复制提示词让其他 AI 生成，再粘贴到这里检查。">
      <div class="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" class="btn" onClick={copy}>复制提示词</button>
        <button type="button" class="btn btn-primary" onClick={check} disabled={!text.trim()}>检查</button>
      </div>
      <textarea
        class="input"
        rows={8}
        placeholder="把 AI 输出的 JSON 粘贴到这里"
        value={text}
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }}
      />
      {msg ? (
        <div class="small" style={{ color: msg.ok ? 'var(--ok, #2f5d4a)' : 'var(--danger, #b42318)' }}>
          {msg.lines.map((l) => <div key={l}>{l}</div>)}
        </div>
      ) : null}
      <details>
        <summary class="small">查看提示词</summary>
        <pre class="small" style={{ whiteSpace: 'pre-wrap' }}>{PACK_PROMPT}</pre>
      </details>
    </Card>
  );
}
