import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONFIG, QUICK_PHRASES, normalizeSiteConfig } from '@renju/core';
import { validateSiteConfig, summarizeChange } from '../src/site.ts';
import { audioKind } from '../src/admin/site.ts';

const withPhrases = (phrases: unknown) => ({ ...structuredClone(DEFAULT_SITE_CONFIG), chat: { phrases } });

describe('快捷短语', () => {
  it('旧配置没有快捷短语：用出厂的', () => {
    const c = normalizeSiteConfig({});
    expect(c.chat.phrases.map((p) => p.text)).toEqual([...QUICK_PHRASES]);
  });

  it('保存：去首尾空格，语音文件名要对', () => {
    const r = validateSiteConfig(withPhrases([{ text: ' 不必理会 ', voice: '0123456789abcdef.mp3' }, { text: '好棋！', voice: '' }]));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.chat.phrases).toEqual([{ text: '不必理会', voice: '0123456789abcdef.mp3' }, { text: '好棋！' }]);
    expect(summarizeChange(DEFAULT_SITE_CONFIG, r.config)).toContain('快捷短语');
  });

  it('空句、重复、太长、坏文件名都不让存', () => {
    expect(validateSiteConfig(withPhrases([{ text: '  ' }])).ok).toBe(false);
    expect(validateSiteConfig(withPhrases([{ text: '好' }, { text: '好' }])).ok).toBe(false);
    expect(validateSiteConfig(withPhrases([{ text: '一'.repeat(21) }])).ok).toBe(false);
    expect(validateSiteConfig(withPhrases([{ text: '好', voice: '../../etc/passwd' }])).ok).toBe(false);
    expect(validateSiteConfig(withPhrases(Array.from({ length: 21 }, (_, i) => ({ text: `第${i}句` })))).ok).toBe(false);
  });

  it('按文件头认音频格式', () => {
    const pad = (h: Buffer) => Buffer.concat([h, Buffer.alloc(16)]);
    expect(audioKind(pad(Buffer.from('ID3')))).toBe('mp3');
    expect(audioKind(pad(Buffer.from([0xff, 0xfb])))).toBe('mp3');
    expect(audioKind(pad(Buffer.from('OggS')))).toBe('ogg');
    expect(audioKind(pad(Buffer.from('RIFF\0\0\0\0WAVE')))).toBe('wav');
    expect(audioKind(pad(Buffer.from('\0\0\0\x20ftypM4A ')))).toBe('m4a');
    expect(audioKind(pad(Buffer.from('<html>')))).toBe(null);
  });
});

describe('特效总开关', () => {
  it('旧配置没有：全部打开；能单独关；不是布尔值不让存', () => {
    expect(Object.values(normalizeSiteConfig({}).fx).every(Boolean)).toBe(true);
    const c = structuredClone(DEFAULT_SITE_CONFIG);
    c.fx.prop = false;
    const r = validateSiteConfig(c);
    expect(r.ok && r.config.fx.prop === false && r.config.fx.emote === true).toBe(true);
    if (r.ok) expect(summarizeChange(DEFAULT_SITE_CONFIG, r.config)).toContain('特效总开关');
    expect(validateSiteConfig({ ...structuredClone(DEFAULT_SITE_CONFIG), fx: { prop: 'no' } }).ok).toBe(false);
  });
});
