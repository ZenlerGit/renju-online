import { fileURLToPath } from 'node:url';
import { createServer, type Plugin } from 'vite';
import { saysOf, voiceKey, type LearnIndex, type LearnItem, type Lesson, type LessonFile, type Theory } from '@renju/core';
import { fail, readPack } from './pack.ts';

/**
 * 不上传，先在本机看学习包里的课：npm run learn:preview -- <学习包.json 或 .zip> …
 * 开的就是平台自己的网页，只是把 /learndata/ 换成从包里读。只管课和名词，开局谱要传到后台看。
 */
const packs = process.argv.slice(2);
if (!packs.length) fail('用法：npm run learn:preview -- <学习包.json 或 .zip> …');

const port = Number(process.env.PORT ?? 5396);
const read = packs.map((p) => readPack(p));
const items = read.flatMap((p) => p.raw.items as LearnItem[]);
const lessons = items.filter((i): i is Lesson => i.kind === 'lesson');
const theory = items.filter((i): i is Theory => i.kind === 'theory');
const files = new Map(read.flatMap((p) => Object.entries(p.files)));

const index: LearnIndex = {
  sections: [{ id: 'preview', name: '本机预览', lessons: lessons.map((l) => ({ id: l.id, title: l.title, cover: l.cover, file: `lesson/${l.id}` })) }],
  openings: [],
  shelf: { file: '', count: 0 },
  theory: theory.length ? 'theory' : '',
};

function lessonFile(l: Lesson): LessonFile {
  const says = [...saysOf(l)];
  const text = says.join('\n');
  const terms = theory.filter((t) => t.type === 'term' && [t.name, ...(t.alias ?? [])].some((n) => text.includes(n)));
  const voice = Object.fromEntries(says.map(voiceKey).filter((k) => files.has(`voice/${k}.webm`)).map((k) => [k, '1']));
  return { id: l.id, title: l.title, rule: l.rule, steps: l.steps, recap: l.recap, terms, voice };
}

function answer(name: string): unknown {
  if (name === 'index.json') return index;
  if (name === 'mine.json') return { keys: [] };
  if (name === 'theory') return theory;
  const l = lessons.find((x) => name === `lesson/${x.id}`);
  return l ? lessonFile(l) : null;
}

const fromPack: Plugin = {
  name: 'learn-preview',
  configureServer(server) {
    server.middlewares.use('/learndata', (req, res) => {
      const name = decodeURIComponent((req.url ?? '').split('?')[0]!.slice(1));
      const voice = /^v\/([0-9a-f]{16}\.webm)$/.exec(name);
      const sound = voice && files.get(`voice/${voice[1]}`);
      const body = sound ? null : answer(name);
      res.statusCode = sound || body ? 200 : 404;
      res.setHeader('content-type', sound ? 'audio/webm' : 'application/json; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      res.end(sound ? Buffer.from(sound) : JSON.stringify(body));
    });
  },
};

const root = fileURLToPath(new URL('../../apps/web', import.meta.url));
// 只给本机看：不开给局域网，平台的配置照用
const server = await createServer({ root, configFile: `${root}/vite.config.ts`, plugins: [fromPack], server: { host: '127.0.0.1', port, strictPort: true } });
await server.listen();
console.log(`${lessons.length} 课，打开 http://127.0.0.1:${port}/learn/basics`);
