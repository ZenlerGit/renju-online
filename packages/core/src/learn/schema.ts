import { z } from 'zod';

/**
 * 学习包的格式：后台上传、本地导出、语音脚本都只认这一份，类型也从这里推出来。
 * 只在服务端和脚本里运行（引入了 zod），玩家的网页只用类型。说明见 docs/规划-学习模块.md 第四节。
 */

const coords = z.string().regex(/^(?:[a-o](?:1[0-5]|[1-9]))+$/, '坐标要小写连写，比如 h8i9');
const position = z.string().regex(/^(?:start|(?:[a-o](?:1[0-5]|[1-9]))+|b:(?:[a-o](?:1[0-5]|[1-9]))*;w:(?:[a-o](?:1[0-5]|[1-9]))*)$/, '局面写成 h8h9i9 或 b:h8i9;w:h9');
const drops = z.string().regex(/^[bw][a-o](?:1[0-5]|[1-9])(?: [bw][a-o](?:1[0-5]|[1-9]))*$/, '落子写成 bh8 wh9');
const id = (prefix: string) => z.string().regex(new RegExp(`^${prefix}-[a-z0-9-]{1,40}$`), `id 要以 ${prefix}- 开头，后面用小写字母、数字、横线`);
const text = z.string().trim().min(1).max(300);

export const TONES = ['gold', 'red', 'blue', 'green', 'grey'] as const;
const tone = z.enum(TONES).optional();

const line = z.strictObject({ on: coords, tone, label: z.string().max(8).optional(), thin: z.literal(true).optional() });
const marks = z.strictObject({
  lines: z.array(line).optional(),
  dots: z.array(z.strictObject({ at: coords, tone, label: z.string().max(4).optional() })).optional(),
  crosses: coords.optional(),
  arrows: z.array(z.strictObject({ from: coords, to: coords, tone })).optional(),
});

const beat = z.strictObject({ say: text, pos: position.optional(), drop: drops.optional(), marks: marks.optional() });
const beats = z.array(beat).min(1).max(60);

/** 每种提问都能写：题目文字、轮到谁、答对和答错接着讲什么 */
const askBase = { text: text.optional(), side: z.enum(['black', 'white']).optional(), right: beats.optional(), wrong: beats.optional() };

const ask = z.discriminatedUnion('kind', [
  /** 点一个最好的点 */
  z.strictObject({
    kind: z.literal('point'),
    ...askBase,
    good: coords,
    also: coords.optional(),
    /** 一样对的点，各有各的讲法 */
    fine: z.array(z.strictObject({ at: coords, then: beats })).optional(),
    bad: z.array(z.strictObject({ at: coords, then: beats })).optional(),
    rest: z.union([z.literal('win'), beats]).optional(),
    unsure: coords.optional(),
  }),
  /** 把符合的点都点出来 */
  z.strictObject({ kind: z.literal('all'), ...askBase, points: coords }),
  /** 选一个 */
  z.strictObject({ kind: z.literal('choose'), ...askBase, options: z.array(z.strictObject({ text: z.string().trim().min(1).max(30), ok: z.literal(true).optional() })).min(2).max(6) }),
  /** 数一数各有几个；lines 是答完画出来的那几条 */
  z.strictObject({ kind: z.literal('count'), ...askBase, rows: z.array(z.strictObject({ name: z.string().trim().min(1).max(8), n: z.number().int().min(0).max(9), lines: z.array(line).optional() })).min(1).max(6) }),
]);

const source = z.array(z.strictObject({ from: z.enum(['own', 'game', 'lib', 'book', 'app']), name: z.string().max(80), by: z.string().max(80).optional(), use: z.enum(['ok', 'ask', 'no']) })).min(1);

const lesson = z.strictObject({
  kind: z.literal('lesson'),
  id: id('l'),
  title: z.string().trim().min(1).max(20),
  cover: position,
  rule: z.enum(['renju', 'freestyle']).optional(),
  steps: z
    .array(z.strictObject({ part: z.string().max(12).optional(), beats, ask: ask.optional(), cam: z.strictObject({ at: coords, zoom: z.number().min(1).max(3) }).optional() }))
    .min(1)
    .max(200),
  theory: z.array(id('t')).optional(),
  recap: z.array(text).max(5).optional(),
  source,
});

const theory = z.strictObject({
  kind: z.literal('theory'),
  id: id('t'),
  type: z.enum(['term', 'rule']),
  name: z.string().trim().min(1).max(20),
  text,
  when: z.string().max(200).optional(),
  alias: z.array(z.string().trim().min(1).max(20)).optional(),
  pos: position.optional(),
  marks: marks.optional(),
  group: z.string().trim().min(1).max(20),
  source,
  todo: z.array(z.string().max(60)).optional(),
});

/** 开局谱。seg 是从某个局面往下的一段，内容在包里的 book/<file>.bin（book.ts 的格式）；at 为空的是主干 */
const opening = z.strictObject({
  kind: z.literal('opening'),
  /** 每一支都只有结论，变化以后再补 */
  soon: z.boolean().optional(),
  /** 新手谱：不进 26 个开局的目录，单独列在「新手必学」 */
  starter: z.literal(true).optional(),
  id: id('o'),
  title: z.string().trim().min(1).max(20),
  cover: position,
  /** 学员执哪方；不写就两边都能选 */
  side: z.enum(['black', 'white']).optional(),
  segs: z
    .array(z.strictObject({ at: z.string().regex(/^(?:[a-o](?:1[0-5]|[1-9]))*$/), file: z.string().regex(/^[0-9a-f]{16}$/), nodes: z.number().int().min(1) }))
    .min(1)
    .max(5000),
  source,
});

export const itemSchema = z.discriminatedUnion('kind', [lesson, theory, opening]);

export const packSchema = z.strictObject({
  format: z.literal('renju-learn'),
  version: z.literal(1),
  items: z.array(z.unknown()).min(1).max(1000),
});

export type Tone = (typeof TONES)[number];
export type Marks = z.infer<typeof marks>;
export type Beat = z.infer<typeof beat>;
export type Ask = z.infer<typeof ask>;
export type Lesson = z.infer<typeof lesson>;
export type LessonStep = Lesson['steps'][number];
export type Theory = z.infer<typeof theory>;
export type Opening = z.infer<typeof opening>;
export type LearnItem = z.infer<typeof itemSchema>;
export type LearnKind = LearnItem['kind'];
