// 整段声音：四下落子是等距的四个八分音符，每下 = 陶瓷碰木盘的一声轻响 + 木琴一样的音高；整组扭动时「叮」一声，音高接着旋律走
const N = { D5: 587.33, E5: 659.26, G5: 783.99, A5: 880, B5: 987.77, C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1567.98, A6: 1760, C7: 2093, D7: 2349.32 };
export const TUNES = {
  up: { name: '上扬', notes: ['G5', 'C6', 'E6', 'G6'], ding: ['G6', 'C7'] },
  guo: { name: '国风', notes: ['D6', 'A5', 'C6', 'D6'], ding: ['A6', 'D7'] },
  play: { name: '俏皮', notes: ['E6', 'C6', 'D6', 'G5'], ding: ['G6', 'C7'] },
};
export const DINGS = { two: { name: '两声连' }, one: { name: '单声' }, bell: { name: '铃铛' } };
const TAU = Math.PI * 2;
/** 把几个泛音叠到 out 上：每个是 [倍数, 音量, 衰减秒数]，起音 2 毫秒 */
const ring = (out, sr, at, f, g, parts) => { const i0 = Math.round(at * sr); for (let i = i0; i < out.length; i++) { const t = (i - i0) / sr; let v = 0; for (const [m, a, d] of parts) v += a * Math.exp(-t / d) * Math.sin(TAU * f * m * t); out[i] += v * g * Math.min(1, t / 0.002); } };
const clack = (out, sr, at, g) => { let seed = 97, last = 0; const i0 = Math.round(at * sr); for (let i = i0; i < Math.min(out.length, i0 + sr * 0.12); i++) { const t = (i - i0) / sr, x = ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1, hp = x - last; last = x; out[i] += g * Math.min(1, t * 6000) * (hp * 0.45 * Math.exp(-t * 1100) + 0.4 * Math.sin(TAU * 3150 * t) * Math.exp(-t / 0.016) + 0.25 * Math.sin(TAU * 4870 * t) * Math.exp(-t / 0.011) + 0.25 * Math.sin(TAU * 1130 * t) * Math.exp(-t / 0.018)); } };
const WOOD = [[1, 1, 0.17], [4, 0.28, 0.05], [9.2, 0.08, 0.02]];
const GLASS = [[1, 1, 0.42], [2, 0.22, 0.26], [3, 0.1, 0.14], [5.4, 0.05, 0.05]];
const BELL = [[1, 1, 0.55], [2.76, 0.38, 0.28], [5.4, 0.18, 0.12], [8.93, 0.07, 0.05]];
export function track(tune, ding, sr, hits, dingAt, len) {
  const out = new Float32Array(Math.round(sr * len)), T = TUNES[tune], [lo, hi] = T.ding;
  hits.forEach((at, i) => { clack(out, sr, at, 0.3); ring(out, sr, at, N[T.notes[i]], 0.34, WOOD); });
  if (ding === 'two') { ring(out, sr, dingAt, N[lo], 0.24, GLASS); ring(out, sr, dingAt + 0.09, N[hi], 0.3, GLASS); }
  else ring(out, sr, dingAt, N[hi], 0.32, ding === 'one' ? GLASS : BELL);
  const dry = out.slice(); for (const [ms, g] of [[23, 0.12], [41, 0.09], [67, 0.06], [97, 0.04]]) { const d = Math.round((ms * sr) / 1000); for (let i = d; i < out.length; i++) out[i] += dry[i - d] * g; }
  const fade = sr * 0.15; return out.map((v, i) => Math.tanh(v * 1.25) * Math.min(1, (out.length - i) / fade));
}
