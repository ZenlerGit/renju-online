// 整段声音：四下落子是等距的四个八分音符，旋律 G C E G 往上走；整组扭动时「叮」两声连，接着旋律
const NOTES = [392, 523.25, 659.26, 783.99], DING = [1567.98, 2093], TAU = Math.PI * 2;
/** 落子的音色。parts 是泛音 [倍数, 音量, 衰减秒数]，soft 起音秒数，knock 木头闷响的音量，cut 高于这个频率的削掉，vol 四声的最大音量 */
export const TIMBRES = {
  marimba: { name: '软木琴', parts: [[1, 1, 0.24], [4, 0.1, 0.05]], soft: 0.006, knock: 0.12, cut: 2200, vol: 0.36 },
  felt: { name: '软钢琴', parts: [[1, 1, 0.42], [2, 0.4, 0.26], [3, 0.16, 0.16], [4, 0.06, 0.1]], soft: 0.009, knock: 0.06, cut: 2000, vol: 0.32 },
  pluck: { name: '拨弦', parts: [[1, 1, 0.3], [2, 0.5, 0.18], [3, 0.32, 0.11], [4, 0.18, 0.07], [5, 0.1, 0.05]], soft: 0.003, knock: 0, cut: 2600, vol: 0.32 },
  kalimba: { name: '拇指琴', parts: [[1, 1, 0.36], [2, 0.08, 0.2], [5.4, 0.07, 0.03]], soft: 0.004, knock: 0.08, cut: 2800, vol: 0.34 },
  block: { name: '木鱼', parts: [[1, 1, 0.07], [2.4, 0.3, 0.03]], soft: 0.002, knock: 0.25, cut: 2400, vol: 0.42 },
  stone: { name: '轻落子', parts: [[1, 0.55, 0.1]], soft: 0.003, knock: 0.6, cut: 1800, vol: 0.42 },
};
const GLASS = [[1, 1, 0.42], [2, 0.22, 0.26], [3, 0.1, 0.14], [5.4, 0.05, 0.05]];
const ring = (out, sr, at, f, g, parts, soft) => { const i0 = Math.round(at * sr); for (let i = i0; i < out.length; i++) { const t = (i - i0) / sr; let v = 0; for (const [m, a, d] of parts) v += a * Math.exp(-t / d) * Math.sin(TAU * f * m * t); out[i] += v * g * Math.min(1, t / soft); } };
/** 棋子落在木盘上的闷响：两个低音共鸣加一点沙沙声，音高固定 */
const knock = (out, sr, at, g) => { let seed = 97; const i0 = Math.round(at * sr); for (let i = i0; i < Math.min(out.length, i0 + sr * 0.15); i++) { const t = (i - i0) / sr, x = ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1; out[i] += g * Math.min(1, t / 0.0015) * (Math.sin(TAU * 310 * t) * Math.exp(-t / 0.03) + 0.6 * Math.sin(TAU * 720 * t) * Math.exp(-t / 0.018) + 0.5 * x * Math.exp(-t / 0.006)); } };
export function track(timbre, sr, hits, dingAt, len) {
  const T = TIMBRES[timbre], n = Math.round(sr * len), out = new Float32Array(n), ding = new Float32Array(n);
  hits.forEach((at, i) => { ring(out, sr, at, NOTES[i], 1, T.parts, T.soft); knock(out, sr, at, T.knock); });
  const k = 1 - Math.exp((-TAU * T.cut) / sr); for (let p = 0; p < 2; p++) { let y = 0; for (let i = 0; i < n; i++) out[i] = y += k * (out[i] - y); }
  let m = 0; for (const v of out) m = Math.max(m, Math.abs(v)); for (let i = 0; i < n; i++) out[i] *= T.vol / m;
  ring(ding, sr, dingAt, DING[0], 0.24, GLASS, 0.002); ring(ding, sr, dingAt + 0.09, DING[1], 0.3, GLASS, 0.002);
  for (let i = 0; i < n; i++) out[i] += ding[i];
  const dry = out.slice(); for (const [ms, g] of [[23, 0.12], [41, 0.09], [67, 0.06], [97, 0.04]]) { const d = Math.round((ms * sr) / 1000); for (let i = d; i < n; i++) out[i] += dry[i - d] * g; }
  return out.map((v, i) => Math.tanh(v * 1.25) * Math.min(1, (n - i) / (sr * 0.15)));
}
