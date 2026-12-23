// 在 arm64 Linux 上直接跑编好的安卓引擎，用网站上的权重算一个局面：检查权重能不能读、多线程有没有效果，打印每秒步数。
// 用法：node scripts/rapfi-android/verify.mjs [引擎文件…]，不写就跑 arm64 的两份
import { spawn } from 'node:child_process';
import { chmodSync, cpSync, mkdtempSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const jni = join(root, 'android-shell/app/src/main/jniLibs/arm64-v8a');
const engines = process.argv.length > 2 ? process.argv.slice(2).map((p) => resolve(p)) : [join(jni, 'librapfi-engine.so'), join(jni, 'librapfi-engine-dotprod.so')];
const RULES = {
  freestyle: { code: 0, weights: 'weight_file = "mix9svqfreestyle_bsmix.bin.lz4"' },
  renju: { code: 4, weights: 'weight_file_black = "mix9svqrenju_bs15_black.bin.lz4"\nweight_file_white = "mix9svqrenju_bs15_white.bin.lz4"' },
};
const SECONDS = 6;

function run(engine, rule, threads) {
  const dir = mkdtempSync(join(tmpdir(), 'rapfi-'));
  cpSync(join(root, 'apps/web/public/rapfi/250615'), dir, { recursive: true });
  writeFileSync(
    join(dir, 'config.toml'),
    `[general]\ndefault_thread_num = ${threads}\nmessage_mode = "normal"\ncoord_conversion_mode = "none"\n\n[model]\nbinary_file = "model210901.bin"\n\n[model.evaluator]\ntype = "mix9svq"\n[[model.evaluator.weights]]\n${RULES[rule].weights}\n`,
  );
  chmodSync(engine, 0o755);
  const p = spawn(engine, { cwd: dir });
  const lines = [];
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => (p.kill(), fail(new Error(`没有在时间内算完：\n${lines.join('\n')}`))), (SECONDS + 20) * 1000);
    p.on('error', fail);
    p.on('exit', (code, signal) => (clearTimeout(timer), fail(new Error(`引擎退出 ${code ?? signal}：\n${lines.join('\n')}`))));
    let buf = '';
    const onData = (d) => {
      buf += d;
      const parts = buf.split(/\r?\n/);
      buf = parts.pop();
      for (const line of parts) {
        lines.push(line);
        if (!/^\d+,\d+$/.test(line)) continue;
        clearTimeout(timer);
        p.removeAllListeners('exit');
        p.kill();
        if (lines.some((l) => /ERROR|not correct|fail/i.test(l))) return fail(new Error(lines.join('\n')));
        const speed = Number(lines.findLast((l) => l.startsWith('INFO SPEED '))?.slice(11));
        const depth = lines.findLast((l) => /^MESSAGE Depth/.test(l))?.match(/Depth (\S+)/)?.[1];
        return ok({ speed, depth, move: line });
      }
    };
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    p.stdin.write(
      [`INFO rule ${RULES[rule].code}`, 'START 15', `INFO max_memory ${256 * 1024 * 1024}`, 'INFO timeout_match 100000000', 'INFO time_left 2147483647', 'INFO show_detail 2', 'INFO pondering 0', `INFO timeout_turn ${SECONDS * 1000}`, 'INFO max_node 0', 'INFO strength 100', 'YXBOARD', '7,7,2', '8,6,1', '8,8,2', 'DONE', 'YXNBEST 3', ''].join('\n'),
    );
  });
}

const cores = availableParallelism();
let bad = false;
for (const engine of engines) {
  for (const rule of ['freestyle', 'renju']) {
    for (const threads of [1, cores]) {
      const what = `${engine.split(/[\\/]/).pop()} ${rule} ${threads} 线程`;
      try {
        const r = await run(engine, rule, threads);
        console.log(`${process.env.CI ? '::notice::' : ''}${what}：每秒 ${r.speed} 步，${SECONDS} 秒到第 ${r.depth} 层，落点 ${r.move}`);
        if (!(r.speed > 0)) throw new Error('没有报速度');
      } catch (e) {
        bad = true;
        console.log(`${process.env.CI ? '::error::' : ''}${what}：${String(e.message).slice(0, 1500).replaceAll('\n', process.env.CI ? '%0A' : '\n')}`);
      }
    }
  }
}
process.exit(bad ? 1 : 0);
