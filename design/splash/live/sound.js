// 陶瓷棋子敲木棋盘。每一下 = 极短的碰撞声 + 陶瓷的几个高音 + 木盘的几个共鸣，音高固定、几十毫秒就收住
export const KINDS = {
  crisp: { name: '清脆', stone: [[3150, 1, 20], [4870, 0.62, 14], [7260, 0.4, 10], [9900, 0.2, 7]], wood: [[640, 0.5, 26], [1130, 0.5, 19], [1870, 0.32, 13]] },
  warm: { name: '温润', stone: [[2380, 0.7, 24], [3720, 0.42, 16], [5600, 0.2, 10]], wood: [[470, 0.75, 34], [905, 0.6, 25], [1490, 0.3, 16]] },
  solid: { name: '厚木盘', stone: [[2720, 0.5, 15], [4350, 0.25, 10]], wood: [[330, 0.85, 42], [690, 0.8, 30], [1240, 0.45, 19]] },
};
export function hit(kind, sr, n = 0) {
  const k = KINDS[kind], len = Math.round(sr * 0.4), dry = new Float32Array(len), detune = [1, 1.035, 0.98, 1.015][n % 4];
  let seed = 97 + n * 31; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const strike = (at, g, bright) => { let last = 0; for (let i = Math.round(at * sr); i < len; i++) { const t = i / sr - at, a = Math.min(1, t * 6000), x = rnd(), hp = x - last; last = x; let v = hp * 0.45 * Math.exp(-t * 1100); for (const [f, amp, ms] of k.stone) v += amp * bright * 0.5 * Math.sin(6.28318 * f * detune * t) * Math.exp((-t * 1000) / ms); for (const [f, amp, ms] of k.wood) v += amp * 0.6 * Math.sin(6.28318 * f * detune * t) * Math.exp((-t * 1000) / ms); dry[i] += v * a * g; } };
  strike(0, 1, 1); strike(0.058, 0.13, 1.2); // 落稳时轻轻磕第二下
  const out = Float32Array.from(dry); for (const [ms, g] of [[9, 0.14], [16, 0.1], [27, 0.07], [41, 0.045]]) { const d = Math.round((ms * sr) / 1000); for (let i = d; i < len; i++) out[i] += dry[i - d] * g; }
  let m = 0; for (const v of out) m = Math.max(m, Math.abs(v)); return out.map((v, i) => (v / m) * 0.85 * Math.min(1, (len - i) / (sr * 0.03)));
}
