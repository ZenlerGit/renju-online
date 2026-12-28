// 把 sherpa-onnx 官方的中文语音模型打成 App 下载用的 zip：apps/web/public/tts/<名字>.zip，校验值写进同目录的 SHA256SUMS，再生成文件表 assets.json。
// zip 里平铺模型要用的几个文件和 config.json（格式见 android-shell 的 SpeechBridge.java）。
// 用法：node scripts/tts-model/pack.mjs <名字>，名字是下面 MODELS 里的一个。要 tar 能解 .tar.bz2（Linux、macOS、Git Bash、Windows 10 起自带的都行）
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const FSTS = ['phone.fst', 'date.fst', 'number.fst'];

/** 名字 → 官方包、包里的目录、要的文件；sid 是多人模型里用哪个人的声音 */
const MODELS = {
  'zh-aishell3': {
    tar: 'tts-models/vits-icefall-zh-aishell3.tar.bz2',
    dir: 'vits-icefall-zh-aishell3',
    config: { type: 'vits', model: 'model.onnx', lexicon: 'lexicon.txt', tokens: 'tokens.txt', ruleFsts: FSTS, sid: 10 },
  },
  'zh-baker': {
    tar: 'tts-models/matcha-icefall-zh-baker.tar.bz2',
    dir: 'matcha-icefall-zh-baker',
    vocoder: 'vocoder-models/hifigan_v2.onnx',
    config: { type: 'matcha', model: 'model-steps-3.onnx', vocoder: 'hifigan_v2.onnx', lexicon: 'lexicon.txt', tokens: 'tokens.txt', ruleFsts: FSTS, sid: 0 },
  },
  'zh-xiaoya': {
    tar: 'tts-models/vits-piper-zh_CN-xiao_ya-medium-int8.tar.bz2',
    dir: 'vits-piper-zh_CN-xiao_ya-medium-int8',
    config: { type: 'vits', model: 'zh_CN-xiao_ya-medium.onnx', lexicon: 'lexicon.txt', tokens: 'tokens.txt', ruleFsts: FSTS, sid: 0 },
  },
};

const name = process.argv[2];
const m = MODELS[name];
if (!m) {
  console.error(`用法：node scripts/tts-model/pack.mjs <${Object.keys(MODELS).join('|')}>`);
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'tts-'));
try {
  const get = async (path) => {
    const res = await fetch(`${RELEASE}/${path}`);
    if (!res.ok) throw new Error(`${path}：${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
  writeFileSync(join(work, 'model.tar.bz2'), await get(m.tar));
  execFileSync('tar', ['xjf', 'model.tar.bz2'], { cwd: work });
  const files = new Map();
  const c = m.config;
  for (const f of [c.model, c.lexicon, c.tokens, ...c.ruleFsts]) files.set(f, readFileSync(join(work, m.dir, f)));
  if (m.vocoder) files.set(c.vocoder, await get(m.vocoder));
  files.set('config.json', Buffer.from(JSON.stringify(c, null, 2)));

  const out = join(import.meta.dirname, '../../apps/web/public/tts');
  if (!existsSync(out)) mkdirSync(out, { recursive: true });
  const zip = makeZip(files);
  writeFileSync(join(out, `${name}.zip`), zip);
  const sums = join(out, 'SHA256SUMS');
  const lines = (existsSync(sums) ? readFileSync(sums, 'utf8') : '').split('\n').filter((l) => l.trim() && !l.trim().endsWith(` ${name}.zip`));
  lines.push(`${createHash('sha256').update(zip).digest('hex')}  ${name}.zip`);
  writeFileSync(sums, lines.sort((a, b) => a.split(/\s+/)[1].localeCompare(b.split(/\s+/)[1])).join('\n') + '\n');
  execFileSync(process.execPath, [join(import.meta.dirname, '../asset-index.mjs'), out], { stdio: 'inherit' });
  console.log(`${name}.zip：${(zip.length / 1e6).toFixed(1)} MB`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

/** 最简单的 zip：每个文件 deflate 压一下，没有目录 */
function makeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [file, data] of files) {
    const nameBuf = Buffer.from(file);
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    parts.push(head, nameBuf, packed);
    central.push(dir, nameBuf);
    offset += head.length + nameBuf.length + packed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBuf, end]);
}
