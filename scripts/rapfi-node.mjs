/** 在 Node 里跑网页端同一份 Rapfi（apps/web/public/rapfi，单线程，连珠规则），问一个局面怎么下。 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCandidates, parseMoveLine } from '../packages/engine/src/protocol.ts';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/web/public/rapfi/250615');
const WEIGHTS = ['mix9svqrenju_bs15_black.bin.lz4', 'mix9svqrenju_bs15_white.bin.lz4'];
const CONFIG = `[general]
default_thread_num = 1
message_mode = "normal"
coord_conversion_mode = "none"
default_candidate_range = "square3_line4"
default_tt_size_kb = 262144

[model]
binary_file = "model210901.bin"

[model.evaluator]
type = "mix9svq"
[[model.evaluator.weights]]
weight_file_black = "${WEIGHTS[0]}"
weight_file_white = "${WEIGHTS[1]}"

[search]
aspiration_window = true
num_iteration_after_mate = 2
num_iteration_after_singular_root = 24
max_search_depth = 99
`;

export async function createRapfi() {
  const file = resolve(DIR, 'rapfi.js');
  const factory = new Function('require', '__filename', '__dirname', `${readFileSync(file, 'utf8')}\nreturn Rapfi;`)(createRequire(import.meta.url), file, DIR);
  let lines = [];
  const engine = await factory({
    locateFile: (f) => resolve(DIR, f),
    preRun: [
      (m) => {
        for (const f of ['model210901.bin', ...WEIGHTS]) m.FS.writeFile(`/${f}`, new Uint8Array(readFileSync(resolve(DIR, f))));
        m.FS.writeFile('/config.toml', CONFIG);
      },
    ],
    onReceiveStdout: (l) => lines.push(l),
    onReceiveStderr: () => {},
    onExit: () => {},
  });
  for (const c of ['INFO rule 4', 'START 15', `INFO max_memory ${256 * 1024 * 1024}`, 'INFO timeout_match 100000000', 'INFO time_left 2147483647', 'INFO show_detail 2', 'INFO pondering 0']) engine.sendCommand(c);
  return {
    /** stones：[{ row, col, p }]，row 从上往下，p 1 黑 2 白；win = 引擎确认要走的一方必胜 */
    best(stones, toMove, timeMs) {
      const black = stones.filter((s) => s.p === 1);
      const white = stones.filter((s) => s.p === 2);
      // 引擎按落子先后读局面，黑白要交替
      const seq = black.flatMap((s, i) => (white[i] ? [s, white[i]] : [s]));
      lines = [];
      engine.sendCommand(`INFO timeout_turn ${timeMs}`);
      engine.sendCommand(['YXBOARD', ...seq.map((s) => `${s.col},${s.row},${s.p === toMove ? 1 : 2}`), 'DONE'].join('\n'));
      engine.sendCommand('YXNBEST 1');
      const at = lines.map((l) => /^(\d+),(\d+)$/.exec(l.trim())).filter(Boolean).pop();
      const depth = lines.filter((l) => l.startsWith('MESSAGE Depth')).pop() ?? '';
      return { move: at ? { col: Number(at[1]), row: Number(at[2]) } : null, win: /Eval \+M/.test(depth) };
    },
    /** 前 nbest 个候选点；board 是 boardLines 的结果，按计算量（节点数）停 */
    analyze(board, { nodes, maxMs, nbest }) {
      lines = [];
      engine.sendCommand(`INFO timeout_turn ${maxMs}`);
      engine.sendCommand(`INFO max_node ${nodes}`);
      engine.sendCommand(['YXBOARD', ...board, 'DONE'].join('\n'));
      engine.sendCommand(`YXNBEST ${nbest}`);
      engine.sendCommand('INFO max_node 0');
      const list = parseCandidates(lines);
      // 一步就能成五时引擎不搜索，只回一个落点
      const final = lines.map(parseMoveLine).filter(Boolean).pop();
      return list.length || !final ? list : [{ move: final, winrate: 0.5, eval: 0, pv: [final], depth: 0 }];
    },
  };
}
