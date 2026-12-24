import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { LEARN_PHRASES, saysOf, voiceKey } from '@renju/core';
import { fail, readPack } from './pack.ts';

/**
 * 给学习包配语音：npm run learn:voice -- <包>，生成同名的 .zip，直接传到后台「学习」。
 * 念过的句子存着，改了哪句只重新念哪句。每句念完用语音识别听一遍，坐标没听出来就换个念法再试。
 * 模型和运行库在仓库旁边的 renju-voice 文件夹（可以用环境变量 RENJU_VOICE_DIR 换地方），还要装 ffmpeg。
 */

const HOME = process.env.RENJU_VOICE_DIR ?? resolve(import.meta.dirname, '../../../renju-voice');
const KOKORO = `${HOME}/models/kokoro-multi-lang-v1_1/`;
const ASR = `${HOME}/models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09/`;
/** 声音 C */
const SPEAKER = 5;
const CACHE = `${HOME}/念好的/kokoro-${SPEAKER}`;

interface Audio {
  samples: Float32Array;
  sampleRate: number;
}

const input = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!input.length) fail('用法：npm run learn:voice -- <学习包.json 或 .zip>');
if (!existsSync(KOKORO) || !existsSync(ASR)) fail(`找不到语音模型：${HOME}/models`);
if (spawnSync('ffmpeg', ['-version']).error) fail('没装 ffmpeg');

const sherpa = createRequire(join(HOME, 'package.json'))('sherpa-onnx-node');
const tts = new sherpa.OfflineTts({
  model: {
    kokoro: { model: `${KOKORO}model.onnx`, voices: `${KOKORO}voices.bin`, tokens: `${KOKORO}tokens.txt`, dataDir: `${KOKORO}espeak-ng-data`, dictDir: `${KOKORO}dict`, lexicon: `${KOKORO}lexicon-us-en.txt,${KOKORO}lexicon-zh.txt` },
    numThreads: 4,
    provider: 'cpu',
  },
  maxNumSentences: 1,
});
const asr = new sherpa.OfflineRecognizer({
  featConfig: { sampleRate: 16000, featureDim: 80 },
  modelConfig: { senseVoice: { model: `${ASR}model.int8.onnx`, language: 'zh', useInverseTextNormalization: 0 }, tokens: `${ASR}tokens.txt`, numThreads: 2, provider: 'cpu' },
});

// ---------- 文字怎么念 ----------

const DIGITS = '零一二三四五六七八九';
const hanzi = (n: number) => (n < 10 ? DIGITS[n]! : (n < 20 ? '十' : `${DIGITS[Math.floor(n / 10)]}十`) + (n % 10 ? DIGITS[n % 10] : ''));
/** 列字母写成模型念得准的样子。J 念「勾」是定好的 */
const LETTERS: Record<string, string> = { A: '诶', B: ' B', C: ' C', D: ' D', E: '伊', F: ' F', G: '季', H: '诶尺', I: ' I', J: '勾', K: ' K', L: ' L', M: ' M', N: ' N', O: '欧' };
const COORD = /([A-O])(1[0-5]|[1-9])(?!\d)/g;

/** gap 是字母和数字之间加的停顿 */
function spoken(say: string, gap: string): string {
  return say
    .replace(/([A-O]\d+)\s*(?=[黑白][\s棋]?\s*[A-O]\d)/g, '$1，')
    .replace(COORD, (_, c: string, r: string) => LETTERS[c] + gap + hanzi(+r))
    .replace(/第 ?(\d+) ?手/g, (_, n: string) => `第${hanzi(+n)}手`);
}

const PAUSE: Record<string, number> = { '：': 0.32, '；': 0.4, '。': 0.55, '！': 0.55, '？': 0.6 };

/** 按句末标点切开合成，中间垫静音 */
function synth(text: string, speed: number): Audio {
  const out: Float32Array[] = [];
  let rate = 24000;
  for (const part of text.match(/[^。！？；：]+[。！？；：]?/g) ?? [text]) {
    const a = tts.generate({ text: part.replace('？', ''), sid: SPEAKER, speed, enableExternalBuffer: false }) as Audio;
    rate = a.sampleRate;
    out.push(trim(a.samples, rate), new Float32Array(Math.round(rate * (PAUSE[part.at(-1)!] ?? 0))));
  }
  const samples = new Float32Array(out.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of out) {
    samples.set(x, at);
    at += x.length;
  }
  return { samples, sampleRate: rate };
}

/** 去掉头尾的静音 */
function trim(s: Float32Array, rate: number): Float32Array {
  const n = Math.round(rate * 0.01);
  const loud = (i: number) => s.subarray(i, i + n).some((v) => Math.abs(v) > 0.012);
  let a = 0;
  let b = s.length;
  while (a < b && !loud(a)) a += n;
  while (b - n > a && !loud(b - n)) b -= n;
  return s.slice(Math.max(0, a - n * 2), Math.min(s.length, b + n * 4));
}

// ---------- 听写核对 ----------

/** 识别出来可能写成的同音字 */
const HEAR: Record<string, string> = {
  A: 'A|诶|欸|哎', B: 'B|必|毕|币|比|笔|闭', C: 'C|西|希|息', D: 'D|第|地|弟|低|底|帝', E: 'E|一|伊|以|意|医', F: 'F|[诶A][夫弗]|艾弗',
  G: 'G|级|记|鸡|机|吉|季|祭|寄|计|际|继|即', H: 'H|[A诶欸一爱艾]\\s*[池迟持尺吃驰齿至]', I: 'I|爱|哀|艾|唉', J: '勾|沟|钩|够|狗|J',
  K: 'K|尅|开', L: 'L', M: 'M', N: 'N|恩|嗯', O: 'O|欧|哦',
};
const HEAR_NUM = ['', '一意以', '二', '三散伞', '四死似', '五吾无武雾舞', '六溜留', '七气期棋起妻其', '八吧巴把', '九就久酒', '十时石'];

/** 识别要 16000 采样率：按比例取平均 */
function to16k({ samples, sampleRate }: Audio): Float32Array {
  const step = sampleRate / 16000;
  return Float32Array.from({ length: Math.floor(samples.length / step) }, (_, i) => {
    const part = samples.subarray(Math.floor(i * step), Math.max(Math.floor(i * step) + 1, Math.floor((i + 1) * step)));
    return part.reduce((x, y) => x + y, 0) / part.length;
  });
}

/** 没听出来的坐标 */
function missed(say: string, a: Audio): string[] {
  const s = asr.createStream();
  s.acceptWaveform({ samples: to16k(a), sampleRate: 16000 });
  asr.decode(s);
  let heard = (asr.getResult(s).text as string).toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
  const out: string[] = [];
  for (const [coord, c, r] of say.matchAll(COORD)) {
    const n = +r!;
    const num = n > 10 ? `[十时石]\\s*[${HEAR_NUM[n - 10]}]` : `[${HEAR_NUM[n]}]`;
    const hit = new RegExp(`(?:${HEAR[c!]})\\s*${num}`).exec(heard);
    if (hit) heard = `${heard.slice(0, hit.index)}#${heard.slice(hit.index + hit[0].length)}`;
    else out.push(coord);
  }
  return out;
}

/** 先按正常念法，坐标没听出来就换一种，留最好的 */
const TRIES: [gap: string, speed: number][] = [['', 0.92], ['', 0.82], [' ', 0.9], ['', 1], ['、', 0.95]];

function record(say: string): { audio: Audio; miss: string[] } {
  let best: { audio: Audio; miss: string[] } | null = null;
  for (const [gap, speed] of TRIES) {
    const audio = synth(spoken(say, gap), speed);
    const miss = missed(say, audio);
    if (!best || miss.length < best.miss.length) best = { audio, miss };
    if (!best.miss.length) break;
  }
  return best!;
}

function saveOpus(file: string, a: Audio): void {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', String(a.sampleRate), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libopus', '-b:a', '24k', '-application', 'voip', '-map_metadata', '-1', file], {
    input: Buffer.from(a.samples.buffer, a.samples.byteOffset, a.samples.byteLength),
  });
  if (r.status !== 0) fail(`转 Opus 失败：${r.stderr}`);
}

// ---------- 跑 ----------

mkdirSync(CACHE, { recursive: true });
for (const file of input) {
  const { raw, files } = readPack(file);
  const says = [...saysOf(raw), ...Object.values(LEARN_PHRASES)];
  const doubt: string[] = [];
  let made = 0;
  let total = 0;
  says.forEach((say, i) => {
    const path = `${CACHE}/${voiceKey(say)}`;
    if (!existsSync(`${path}.webm`)) {
      const { audio, miss } = record(say);
      writeFileSync(`${path}.json`, JSON.stringify({ say, miss }));
      saveOpus(`${path}.webm`, audio);
      made++;
      console.log(`${i + 1}/${says.length} ${miss.length ? '?' : '✓'} ${say}`);
    }
    const { miss } = JSON.parse(readFileSync(`${path}.json`, 'utf8')) as { miss: string[] };
    if (miss.length) doubt.push(`${miss.join(' ')}　${say}\n   ${path}.webm`);
    const bytes = readFileSync(`${path}.webm`);
    total += bytes.length;
    files[`voice/${voiceKey(say)}.webm`] = bytes;
  });
  files['pack.json'] = strToU8(JSON.stringify(raw));
  const out = file.replace(/\.(json|zip)$/i, '') + '.zip';
  writeFileSync(out, zipSync(files, { level: 0 }));
  console.log(`\n好了：${out}\n${says.length} 句，新念 ${made} 句，语音一共 ${(total / 1024).toFixed(0)} KB`);
  if (doubt.length) console.log(`\n这 ${doubt.length} 句里有坐标机器没听出来，点开听一下，不清楚就改讲稿再跑：\n${doubt.join('\n')}`);
}
