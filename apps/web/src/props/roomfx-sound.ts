// 由动效设计稿（renju-fx/fx-sound.js）搬来
// 五子棋房间动效的音效：全部用 WebAudio 现场合成，没有音频文件、没有真人语音。
// 浏览器要求先有一次用户点击才能出声：在第一次点击里调用 unlockAudio()。

import { isMuted as siteMuted } from '../sound.ts';

let ac: AudioContext | null = null, master: GainNode | null = null, nb: AudioBuffer | null = null, muted = false;

export function setMuted(v: boolean) { muted = !!v; }
export function isMuted() { return muted; }
export function unlockAudio() { ctx(true); }

function ctx(force?: boolean): AudioContext | null {
  if ((muted || siteMuted()) && !force) return null;
  if (!ac) {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ac = new C();
    master = ac.createGain(); master.gain.value = 0.7; master.connect(ac.destination);
    const n = ac.sampleRate; nb = ac.createBuffer(1, n, n);
    const d = nb.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ac.state === 'suspended') ac.resume();
  return ac;
}

function env(g: GainNode, t: number, a: number, d: number, v: number) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
}

// 一个音：f0 滑到 f1；vib = [颤音频率, 颤音幅度 Hz]；lp = 低通截止频率
function tone(t: number, f0: number, f1: number, dur: number, type: OscillatorType, vol: number, vib?: [number, number] | null, lp?: number) {
  const ac = ctxNow();
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type || 'sine';
  o.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  if (vib) {
    const l = ac.createOscillator(), lg = ac.createGain();
    l.frequency.value = vib[0]; lg.gain.value = vib[1];
    l.connect(lg); lg.connect(o.frequency); l.start(t); l.stop(t + dur + 0.05);
  }
  env(g, t, 0.012, dur, vol);
  let src: AudioNode = o;
  if (lp) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; f.Q.value = 3; o.connect(f); src = f; }
  src.connect(g); g.connect(master!); o.start(t); o.stop(t + dur + 0.05);
}

function noise(t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, vol: number, q?: number, a?: number) {
  const ac = ctxNow();
  const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = nb!; s.loop = true;
  f.type = type; f.Q.value = q || 1;
  f.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  env(g, t, a || 0.005, dur, vol);
  s.connect(f); f.connect(g); g.connect(master!); s.start(t); s.stop(t + dur + 0.1);
}

const ctxNow = (): AudioContext => ac!;

const SOUNDS: Record<string, (t: number) => void> = {
  // 开心：上行四个音 + 一声叮
  happy(t: number) {
    [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.08, f, f, 0.14, 'triangle', 0.18));
    tone(t + 0.36, 2093, 2093, 0.3, 'sine', 0.06);
  },
  // 发怒："哼!" + 低吼 + 冒气声
  angry(t: number) {
    tone(t, 190, 120, 0.18, 'sawtooth', 0.22, null, 900); noise(t, 0.12, 'bandpass', 500, 300, 0.25, 1.5);
    tone(t + 0.22, 115, 90, 0.55, 'sawtooth', 0.2, [9, 6], 700);
    noise(t + 0.35, 0.5, 'highpass', 3000, 3000, 0.07, 0.7, 0.1); noise(t + 0.95, 0.5, 'highpass', 3000, 3000, 0.07, 0.7, 0.1);
  },
  // 尴尬：往下滑的"哇~哇~哇~"
  awkward(t: number) {
    tone(t, 494, 466, 0.22, 'triangle', 0.16);
    tone(t + 0.26, 466, 440, 0.22, 'triangle', 0.16);
    tone(t + 0.52, 440, 330, 0.5, 'triangle', 0.16, [6, 8]);
  },
  // 流泪：带颤音的"呜~呜~"
  cry(t: number) {
    tone(t, 720, 520, 0.45, 'sine', 0.16, [7, 18]);
    tone(t + 0.5, 660, 430, 0.6, 'sine', 0.16, [7, 18]);
  },
  // 得意：口哨上挑再落 + 墨镜戴上时一声亮闪
  smug(t: number) {
    tone(t, 600, 1500, 0.18, 'sine', 0.12);
    tone(t + 0.22, 1500, 900, 0.2, 'sine', 0.1);
    tone(t + 0.75, 2637, 2637, 0.3, 'triangle', 0.09); tone(t + 0.8, 3520, 3520, 0.25, 'sine', 0.05);
  },
  // 疑问："嗯?" 尾音上扬
  question(t: number) {
    tone(t, 300, 340, 0.12, 'sine', 0.14);
    tone(t + 0.14, 340, 640, 0.22, 'sine', 0.14);
  },
  // 惊讶：快速上滑 + 一声啵
  surprised(t: number) {
    noise(t, 0.05, 'bandpass', 1800, 1800, 0.25, 2);
    tone(t, 380, 1300, 0.16, 'sine', 0.18);
    tone(t + 0.18, 1568, 1568, 0.2, 'triangle', 0.1);
  },
  // 睡着：两声呼噜 + 一点呼气的哨音
  sleep(t: number) {
    noise(t, 0.5, 'lowpass', 300, 500, 0.25, 4, 0.45);
    tone(t + 0.95, 1200, 1500, 0.4, 'sine', 0.035);
    noise(t + 1.25, 0.5, 'lowpass', 300, 500, 0.25, 4, 0.45);
  }
};

/** 播某个表情的音效：id 见 fx-emotes.js 的 EMOTES。 */
export function playEmoteSound(id: string) {
  const c = ctx(); if (!c || !SOUNDS[id]) return;
  SOUNDS[id](c.currentTime + 0.05);
}

/** 落子：起跳轻轻"嘣"、踩下去"咚嗒"、跳回去再"嘣"。delay 是脚踩下去的时刻（秒），默认 0.28。 */
export function playMove(delay = 0.28) {
  const c = ctx(); if (!c) return;
  const t0 = c.currentTime, t = t0 + delay;
  tone(t0 + 0.02, 330, 620, 0.1, 'sine', 0.07);
  noise(t, 0.05, 'bandpass', 1800, 1800, 0.5, 1.2, 0.002);
  tone(t, 950, 620, 0.06, 'triangle', 0.2);
  tone(t, 170, 70, 0.14, 'sine', 0.35);
  tone(t0 + 0.42, 360, 680, 0.1, 'sine', 0.06);
}
