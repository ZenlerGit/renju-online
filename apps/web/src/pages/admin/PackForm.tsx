import { useState } from 'preact/hooks';
import { PACK_PROMPT, PACK_TYPES, validatePack, type PackFile, type PackType } from '@renju/core';
import { Card, type FormProps } from './kit.tsx';

const KIND: Record<PackType, string> = { emote: '表情', prop: '道具', voice: '语音' };

/**
 * 素材包（表情 / 道具 / 语音）。复制提示词给其他 AI，粘贴它输出的 JSON，检查通过后「添加」，
 * 再用页面右上角的保存存进站点。语音包的快捷语会加进「聊天」的快捷语列表；删掉包时一起删掉。
 */
export function PackForm({ c, set }: FormProps) {
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const [pending, setPending] = useState<PackFile | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(PACK_PROMPT);
      setMsg({ ok: true, lines: ['提示词已复制，粘贴给其他 AI 即可'] });
    } catch {
      setMsg({ ok: false, lines: ['复制失败，请手动选中下面的提示词'] });
    }
  };
  const check = () => {
    setPending(null);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      return setMsg({ ok: false, lines: [`不是合法的 JSON：${(e as Error).message}`] });
    }
    const r = validatePack(raw);
    if (!r.ok) return setMsg({ ok: false, lines: r.errors });
    setPending(r.pack);
    setMsg({ ok: true, lines: [`通过：${KIND[r.pack.type]}包「${r.pack.name}」，共 ${r.pack.items.length} 项。点「添加」，再点页面右上角「保存」才会生效`] });
  };
  const add = () => {
    if (!pending) return;
    const p = pending;
    set((x) => {
      x.packs = [...(x.packs ?? []), p];
      if (p.type === 'voice') {
        for (const it of p.items) {
          const text = (it as { text: string }).text;
          if (!x.chat.phrases.some((q) => q.text === text)) x.chat.phrases.push({ text, group: p.name });
        }
      }
    });
    setPending(null);
    setText('');
    setMsg({ ok: true, lines: [`已添加「${p.name}」，记得保存`] });
  };
  const remove = (i: number) => {
    const gone = c.packs[i];
    set((x) => {
      x.packs.splice(i, 1);
      if (gone?.type === 'voice') {
        const texts = new Set(gone.items.map((it) => (it as { text: string }).text));
        x.chat.phrases = x.chat.phrases.filter((q) => !texts.has(q.text));
      }
    });
  };
  const packs = c.packs ?? [];
  return (
    <Card title="素材包（表情 / 道具 / 语音）" note="同一个 JSON 格式。先复制提示词让其他 AI 生成，粘贴检查后添加，最后保存。">
      <div class="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" class="btn" onClick={copy}>复制提示词</button>
        <button type="button" class="btn" onClick={check} disabled={!text.trim()}>检查</button>
        <button type="button" class="btn btn-primary" onClick={add} disabled={!pending}>添加</button>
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
      <div>
        <div class="small">已添加的素材包（{packs.length}）</div>
        {packs.length === 0 ? <div class="small muted">还没有</div> : null}
        {packs.map((p, i) => (
          <div key={`${p.type}-${p.name}-${i}`} class="row" style={{ gap: 8, alignItems: 'center' }}>
            <span>{KIND[p.type]}包「{p.name}」· {p.items.length} 项</span>
            <button type="button" class="btn" onClick={() => remove(i)}>删除</button>
          </div>
        ))}
      </div>
      <details>
        <summary class="small">查看提示词（{PACK_TYPES.length} 种类型）</summary>
        <pre class="small" style={{ whiteSpace: 'pre-wrap' }}>{PACK_PROMPT}</pre>
      </details>
    </Card>
  );
}
