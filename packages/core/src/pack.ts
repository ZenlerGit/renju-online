/**
 * 素材包标准格式（表情 / 道具 / 语音）。
 * 外面的 AI 按 PACK_PROMPT 生成一个 JSON 文件，后台粘贴或上传后用 validatePack 检查，通过才能存。
 * 这里只定格式和检查，不碰渲染；网页端的表情脸、道具动画仍然是代码里的，
 * BUILTIN_PACK 把现有的 8 种表情、7 种道具「抽取」成同一格式，方便以后替换。
 */

export const PACK_FORMAT = 'renju-pack';
export const PACK_VERSION = 1;
export type PackType = 'emote' | 'prop' | 'voice';
export const PACK_TYPES: readonly PackType[] = ['emote', 'prop', 'voice'];

/** 表情音效：网页端现有的合成音效 id（roomfx-sound.ts 的 SOUNDS） */
export const EMOTE_SOUNDS = ['happy', 'angry', 'awkward', 'cry', 'smug', 'surprised', 'question', 'sleep'] as const;
/** 道具音效：网页端现有的道具 id（props/play.ts 的 PROP_KINDS） */
export const PROP_SOUNDS = ['rose', 'coffee', 'egg', 'tomato', 'dog', 'peng', 'bird'] as const;
/** 道具被扔后的反应：none 不动，flinch 缩一下，knock 敲一下 */
export const PROP_REACTIONS = ['none', 'flinch', 'knock'] as const;

export interface EmoteItem {
  id: string;
  name: string;
  /** 可选：自己画的脸（一个 <svg> 文件内容）。没有就用网页里现有的脸 */
  svg?: string;
  durationMs: number;
  sound: (typeof EMOTE_SOUNDS)[number];
}
export interface PropItem {
  id: string;
  name: string;
  /** emoji，菜单上显示的图标 */
  icon: string;
  durationSec: number;
  reaction: (typeof PROP_REACTIONS)[number];
  sound: (typeof PROP_SOUNDS)[number];
}
export interface VoiceItem {
  id: string;
  /** 快捷语文字，念出来也是这段 */
  text: string;
}
export type PackItem = EmoteItem | PropItem | VoiceItem;

export interface PackFile {
  format: typeof PACK_FORMAT;
  version: typeof PACK_VERSION;
  type: PackType;
  name: string;
  author?: string;
  items: PackItem[];
}

const ID_RE = /^[a-z][a-z0-9-]{1,23}$/;
const MAX_ITEMS = 50;
const MAX_SVG = 20_000;
/** 上传的 svg 只允许基础图形，不允许脚本、外链、事件属性 */
const SVG_BAD = /<\s*(script|foreignObject|iframe|object|embed|image|use)\b|\son[a-z]+\s*=|javascript:|href\s*=|url\(\s*['"]?\s*(https?:|\/\/)/i;

function str(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.trim().length > 0 && [...v.trim()].length <= max ? v.trim() : null;
}

function checkSvg(s: string): string | null {
  if (!/^\s*<svg[\s>]/i.test(s)) return '自定义脸必须是一个 <svg> 文件';
  if (s.length > MAX_SVG) return `自定义脸超过 ${MAX_SVG} 字`;
  if (SVG_BAD.test(s)) return '自定义脸里有不允许的内容（脚本、外链、事件属性或 use/image）';
  return null;
}

/** 检查一份素材包。通过返回整理好的 pack；不通过返回每一处的错误（中文，给后台看） */
export function validatePack(raw: unknown): { ok: true; pack: PackFile } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['顶层必须是一个 JSON 对象'] };
  const r = raw as Record<string, unknown>;
  if (r.format !== PACK_FORMAT) errors.push(`format 必须是 "${PACK_FORMAT}"`);
  if (r.version !== PACK_VERSION) errors.push(`version 必须是 ${PACK_VERSION}`);
  const type = r.type as PackType;
  if (!PACK_TYPES.includes(type)) errors.push('type 必须是 emote、prop 或 voice');
  const name = str(r.name, 20);
  if (!name) errors.push('name 必填，1 到 20 字');
  const author = r.author === undefined ? undefined : str(r.author, 30);
  if (r.author !== undefined && !author) errors.push('author 如果写了，要 1 到 30 字');
  if (!Array.isArray(r.items) || r.items.length < 1 || r.items.length > MAX_ITEMS) {
    errors.push(`items 必须是 1 到 ${MAX_ITEMS} 项的数组`);
  }
  const seen = new Set<string>();
  const items: PackItem[] = [];
  if (Array.isArray(r.items) && PACK_TYPES.includes(type)) {
    r.items.forEach((it, i) => {
      const at = `第 ${i + 1} 项`;
      if (!it || typeof it !== 'object') return errors.push(`${at}：必须是对象`);
      const o = it as Record<string, unknown>;
      const id = typeof o.id === 'string' ? o.id : '';
      if (!ID_RE.test(id)) errors.push(`${at}：id 必须是小写字母开头、只含小写字母、数字、-，2 到 24 字`);
      else if (seen.has(id)) errors.push(`${at}：id「${id}」重复`);
      seen.add(id);
      const nm = str(o.name ?? o.text, type === 'voice' ? 30 : 6);
      if (type !== 'voice' && !nm) errors.push(`${at}：name 必填，1 到 6 字`);
      if (type === 'emote') {
        const dur = o.durationMs;
        if (typeof dur !== 'number' || dur < 500 || dur > 6000) errors.push(`${at}：durationMs 必须在 500 到 6000 之间`);
        if (!(EMOTE_SOUNDS as readonly unknown[]).includes(o.sound)) errors.push(`${at}：sound 必须是 ${EMOTE_SOUNDS.join('/')} 之一`);
        let svg: string | undefined;
        if (o.svg !== undefined) {
          const s = typeof o.svg === 'string' ? o.svg : '';
          const bad = checkSvg(s);
          if (bad) errors.push(`${at}：${bad}`);
          else svg = s.trim();
        }
        if (nm && typeof dur === 'number' && (EMOTE_SOUNDS as readonly unknown[]).includes(o.sound)) {
          items.push({ id, name: nm, durationMs: dur, sound: o.sound as EmoteItem['sound'], ...(svg ? { svg } : {}) });
        }
      } else if (type === 'prop') {
        const icon = str(o.icon, 8);
        if (!icon) errors.push(`${at}：icon 必填（emoji）`);
        const dur = o.durationSec;
        if (typeof dur !== 'number' || dur < 1 || dur > 6) errors.push(`${at}：durationSec 必须在 1 到 6 之间`);
        if (!(PROP_REACTIONS as readonly unknown[]).includes(o.reaction)) errors.push(`${at}：reaction 必须是 ${PROP_REACTIONS.join('/')} 之一`);
        if (!(PROP_SOUNDS as readonly unknown[]).includes(o.sound)) errors.push(`${at}：sound 必须是 ${PROP_SOUNDS.join('/')} 之一`);
        if (nm && icon && typeof dur === 'number' && (PROP_REACTIONS as readonly unknown[]).includes(o.reaction) && (PROP_SOUNDS as readonly unknown[]).includes(o.sound)) {
          items.push({ id, name: nm, icon, durationSec: dur, reaction: o.reaction as PropItem['reaction'], sound: o.sound as PropItem['sound'] });
        }
      } else if (type === 'voice') {
        const text = str(o.text, 30);
        if (!text) errors.push(`${at}：text 必填，1 到 30 字`);
        if (text) items.push({ id, text });
      }
    });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, pack: { format: PACK_FORMAT, version: PACK_VERSION, type, name: name!, ...(author ? { author } : {}), items } };
}

/** 给外面 AI 的提示词：照这个写，输出的必须是一个 JSON 文件内容，不要其他文字 */
export const PACK_PROMPT = `请生成一个「群弈五子棋」素材包，输出必须是一个合法的 JSON 文件内容，不要任何解释文字，不要 Markdown 代码块以外的内容。

顶层结构（固定）：
{
  "format": "renju-pack",
  "version": 1,
  "type": "emote" | "prop" | "voice",
  "name": "素材包名字（1-20 字）",
  "author": "作者（可选，1-30 字）",
  "items": [ ...1 到 50 项... ]
}

type = "emote"（表情）每项：
{ "id": "小写字母开头，只含小写字母、数字、-，2-24 字", "name": "中文名 1-6 字", "durationMs": 500 到 6000 的整数, "sound": "happy|angry|awkward|cry|smug|surprised|question|sleep 之一", "svg": "可选，一个完整的 <svg>...</svg>，viewBox 正方形，只用 circle/ellipse/path/rect/line/g，不要 script、外链、事件属性、image、use、foreignObject" }

type = "prop"（道具）每项：
{ "id": "同上", "name": "中文名 1-6 字", "icon": "一个 emoji", "durationSec": 1 到 6 之间的数字, "reaction": "none|flinch|knock 之一", "sound": "rose|coffee|egg|tomato|dog|peng|bird 之一" }

type = "voice"（快捷语）每项：
{ "id": "同上", "text": "快捷语文字 1-30 字" }

要求：
- id 在同一个包里不能重复。
- 不要写色情、辱骂、针对真人的内容；名字和快捷语要适合所有年龄的五子棋玩家。
- 只输出 JSON，能直接被 JSON.parse 解析。`;

/** 现有的 8 种表情、7 种道具抽成标准格式（画面仍是代码里的，这里只记元数据） */
export const BUILTIN_EMOTE_PACK: PackFile = {
  format: PACK_FORMAT,
  version: PACK_VERSION,
  type: 'emote',
  name: '内置表情',
  items: [
    { id: 'happy', name: '开心', durationMs: 2700, sound: 'happy' },
    { id: 'angry', name: '发怒', durationMs: 2700, sound: 'angry' },
    { id: 'awkward', name: '尴尬', durationMs: 2700, sound: 'awkward' },
    { id: 'cry', name: '流泪', durationMs: 2700, sound: 'cry' },
    { id: 'smug', name: '得意', durationMs: 2700, sound: 'smug' },
    { id: 'question', name: '疑问', durationMs: 2700, sound: 'question' },
    { id: 'surprised', name: '惊讶', durationMs: 2700, sound: 'surprised' },
    { id: 'sleep', name: '睡着', durationMs: 2700, sound: 'sleep' },
  ],
};

export const BUILTIN_PROP_PACK: PackFile = {
  format: PACK_FORMAT,
  version: PACK_VERSION,
  type: 'prop',
  name: '内置道具',
  items: [
    { id: 'rose', name: '送玫瑰', icon: '🌹', durationSec: 4, reaction: 'none', sound: 'rose' },
    { id: 'coffee', name: '卡布奇诺', icon: '☕', durationSec: 4, reaction: 'none', sound: 'coffee' },
    { id: 'egg', name: '扔鸡蛋', icon: '🥚', durationSec: 3.4, reaction: 'flinch', sound: 'egg' },
    { id: 'tomato', name: '扔番茄', icon: '🍅', durationSec: 3.4, reaction: 'flinch', sound: 'tomato' },
    { id: 'dog', name: '扔小汪', icon: '🐶', durationSec: 3.4, reaction: 'flinch', sound: 'dog' },
    { id: 'peng', name: '扔企鹅', icon: '🐧', durationSec: 3.2, reaction: 'knock', sound: 'peng' },
    { id: 'bird', name: '小鸟', icon: '🐦', durationSec: 3.6, reaction: 'none', sound: 'bird' },
  ],
};

/** 站点里存的素材包：只留检查通过的；自定义 id 不能和内置的撞，同一类型里也不能重复 */
export const MAX_PACKS = 20;
export function normalizePacks(raw: unknown): PackFile[] {
  if (!Array.isArray(raw)) return [];
  const out: PackFile[] = [];
  const used = { emote: new Set<string>(EMOTE_SOUNDS), prop: new Set<string>(PROP_SOUNDS), voice: new Set<string>() };
  for (const p of raw.slice(0, MAX_PACKS)) {
    const r = validatePack(p);
    if (!r.ok) continue;
    const keep = r.pack.items.filter((it) => {
      const key = r.pack.type === 'voice' ? (it as VoiceItem).text : it.id;
      const set = used[r.pack.type];
      if (set.has(key)) return false;
      set.add(key);
      return true;
    });
    if (keep.length) out.push({ ...r.pack, items: keep });
  }
  return out;
}

/** 自定义表情 / 道具：按 id 找，没有返回 null（内置的不在这里找） */
export function customEmoteOf(packs: readonly PackFile[], id: string): EmoteItem | null {
  for (const p of packs) if (p.type === 'emote') for (const it of p.items) if (it.id === id) return it as EmoteItem;
  return null;
}
export function customPropOf(packs: readonly PackFile[], id: string): PropItem | null {
  for (const p of packs) if (p.type === 'prop') for (const it of p.items) if (it.id === id) return it as PropItem;
  return null;
}
/** 语音包里的快捷语文字，合进站点的快捷语 */
export function voiceTexts(packs: readonly PackFile[]): string[] {
  return packs.flatMap((p) => (p.type === 'voice' ? p.items.map((it) => (it as VoiceItem).text) : []));
}
