import { describe, expect, it } from 'vitest';
import { BUILTIN_EMOTE_PACK, BUILTIN_PROP_PACK, PACK_PROMPT, validatePack } from '../src/pack.ts';

const emote = (over: Record<string, unknown> = {}) => ({
  format: 'renju-pack',
  version: 1,
  type: 'emote',
  name: '测试',
  items: [{ id: 'wink-1', name: '眨眼', durationMs: 2000, sound: 'happy', ...over }],
});

describe('素材包格式', () => {
  it('内置表情和道具都能过检查', () => {
    expect(validatePack(BUILTIN_EMOTE_PACK).ok).toBe(true);
    expect(validatePack(BUILTIN_PROP_PACK).ok).toBe(true);
  });

  it('合法表情通过，并保留自定义 svg', () => {
    const r = validatePack(emote({ svg: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>' }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.pack.items[0]).toMatchObject({ id: 'wink-1', sound: 'happy' });
  });

  it('svg 里的脚本、外链、事件属性都拒掉', () => {
    for (const svg of [
      '<svg><script>alert(1)</script></svg>',
      '<svg onload="x()"><circle r="1"/></svg>',
      '<svg><image href="https://a.b/x.png"/></svg>',
      '<svg><a href="javascript:1"><circle r="1"/></a></svg>',
      '<div>不是 svg</div>',
    ]) {
      const r = validatePack(emote({ svg }));
      expect(r.ok).toBe(false);
    }
  });

  it('音效、时长、id 不合法就报错，并列出每一处', () => {
    const r = validatePack(emote({ sound: 'boom', durationMs: 99999, id: 'Bad Id' }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('id 重复、type 错、format 错都拦住', () => {
    const dup = { format: 'renju-pack', version: 1, type: 'voice', name: 'x', items: [{ id: 'hi-1', text: '你好' }, { id: 'hi-1', text: '再见' }] };
    expect(validatePack(dup).ok).toBe(false);
    expect(validatePack({ ...dup, type: 'sticker' }).ok).toBe(false);
    expect(validatePack({ ...dup, format: 'other' }).ok).toBe(false);
  });

  it('道具要 icon 和合法的 reaction/sound', () => {
    const prop = { format: 'renju-pack', version: 1, type: 'prop', name: '道具', items: [{ id: 'cake', name: '蛋糕', icon: '🍰', durationSec: 3, reaction: 'flinch', sound: 'rose' }] };
    expect(validatePack(prop).ok).toBe(true);
    expect(validatePack({ ...prop, items: [{ ...prop.items[0], icon: '' }] }).ok).toBe(false);
    expect(validatePack({ ...prop, items: [{ ...prop.items[0], reaction: 'boom' }] }).ok).toBe(false);
  });

  it('语音包 text 1 到 30 字', () => {
    const v = (text: string) => ({ format: 'renju-pack', version: 1, type: 'voice', name: 'v', items: [{ id: 'hi-1', text }] });
    expect(validatePack(v('你好')).ok).toBe(true);
    expect(validatePack(v('')).ok).toBe(false);
    expect(validatePack(v('字'.repeat(31))).ok).toBe(false);
  });

  it('提示词里带上格式和每个枚举值', () => {
    for (const s of ['renju-pack', 'happy', 'rose', 'flinch', 'durationMs']) expect(PACK_PROMPT).toContain(s);
  });
});

import { customEmoteOf, customPropOf, normalizePacks, voiceTexts } from '../src/pack.ts';

describe('站点里的素材包', () => {
  it('非法包丢掉，和内置撞 id 的条目丢掉，同类重复的也丢掉', () => {
    const emoteA = { format: 'renju-pack', version: 1, type: 'emote', name: 'A', items: [{ id: 'wink-1', name: '眨', durationMs: 2000, sound: 'happy' }, { id: 'happy', name: '撞', durationMs: 2000, sound: 'happy' }] };
    const emoteB = { format: 'renju-pack', version: 1, type: 'emote', name: 'B', items: [{ id: 'wink-1', name: '又一个', durationMs: 2000, sound: 'cry' }] };
    const bad = { format: 'nope' };
    const out = normalizePacks([emoteA, emoteB, bad]);
    expect(out).toHaveLength(1);
    expect(out[0]!.items.map((i) => i.id)).toEqual(['wink-1']);
    expect(customEmoteOf(out, 'wink-1')?.name).toBe('眨');
    expect(customEmoteOf(out, 'happy')).toBeNull();
    expect(customPropOf(out, 'wink-1')).toBeNull();
  });

  it('语音包的文字可以取出来', () => {
    const v = { format: 'renju-pack', version: 1, type: 'voice', name: 'v', items: [{ id: 'hi-1', text: '你好' }] };
    expect(voiceTexts(normalizePacks([v]))).toEqual(['你好']);
  });
});
