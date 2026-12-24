/**
 * 互动道具的音效：全部用 WebAudio 现场合成（照搬演示板），不用下载文件。
 * 正式版可以换成录好的 mp3。房间静音时不播。
 */
let ac: AudioContext | null = null;
let master: GainNode | null = null;
let nb: AudioBuffer | null = null;

function audio(): AudioContext | null {
  if (!ac) {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ac = new C();
    const len = ac.sampleRate;
    nb = ac.createBuffer(1, len, len);
    const d = nb.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    master = ac.createGain();
    master.gain.value = 0.7;
    master.connect(ac.destination);
  }
  if (ac.state === 'suspended') void ac.resume();
  return ac;
}

function tone(t: number, f0: number, f1: number, dur: number, type: OscillatorType, vol: number) {
  const o = ac!.createOscillator();
  const g = ac!.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(master!);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise(t: number, dur: number, ftype: BiquadFilterType, f0: number, f1: number, vol: number, q = 1, attack = 0.005) {
  const s = ac!.createBufferSource();
  const f = ac!.createBiquadFilter();
  const g = ac!.createGain();
  s.buffer = nb;
  s.loop = true;
  f.type = ftype;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  if (f1 && f1 !== f0) f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f);
  f.connect(g);
  g.connect(master!);
  s.start(t);
  s.stop(t + dur + 0.05);
}

const whoosh = (t: number, dur: number, vol: number) => noise(t, dur, 'bandpass', 350, 2800, vol, 1.3, dur * 0.65);

function pour(t: number, dur: number) {
  const s = ac!.createBufferSource();
  const f = ac!.createBiquadFilter();
  const g = ac!.createGain();
  s.buffer = nb;
  s.loop = true;
  f.type = 'bandpass';
  f.Q.value = 2.5;
  f.frequency.setValueAtTime(700, t);
  f.frequency.linearRampToValueAtTime(1500, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.22, t + 0.15);
  g.gain.setValueAtTime(0.22, t + dur - 0.2);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  s.connect(f);
  f.connect(g);
  g.connect(master!);
  s.start(t);
  s.stop(t + dur + 0.05);
  for (let i = 0; i < 16; i++) {
    const tt = t + 0.08 + i * 0.085 + Math.random() * 0.04;
    const fq = 450 + i * 55 + Math.random() * 180;
    tone(tt, fq, fq * 1.7, 0.05, 'sine', 0.1);
  }
}

function bark(t: number, p: number) {
  const o = ac!.createOscillator();
  const f = ac!.createBiquadFilter();
  const g = ac!.createGain();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(p, t);
  o.frequency.exponentialRampToValueAtTime(p * 1.3, t + 0.03);
  o.frequency.exponentialRampToValueAtTime(p * 0.55, t + 0.14);
  f.type = 'lowpass';
  f.frequency.value = 1800;
  f.Q.value = 4;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.32, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  o.connect(f);
  f.connect(g);
  g.connect(master!);
  o.start(t);
  o.stop(t + 0.2);
  noise(t, 0.06, 'bandpass', 1500, 900, 0.1, 2, 0.004);
}

/** 先在一次点击里调用，解锁浏览器的声音 */
export function unlockPropSound(): void {
  audio();
}


/** 小鸟：绕一圈时轻轻的“啾啾”加一阵风，停下叫一声“吱”，飞走时一阵风 */
function birdSound(t: number): void {
  whoosh(t, 3.3, 0.08);
  [0.35, 1.0, 1.65, 2.3].forEach((d) => {
    tone(t + d, 2300, 3300, 0.09, 'sine', 0.09);
    tone(t + d + 0.11, 2900, 2200, 0.08, 'sine', 0.07);
  });
  tone(t + 3.35, 3200, 2500, 0.2, 'sine', 0.26);
  tone(t + 3.45, 3600, 2900, 0.12, 'sine', 0.12);
  tone(t + 3.6, 2000, 2200, 0.05, 'sine', 0.05);
  whoosh(t + 4.0, 0.9, 0.12);
}

export function propSound(kind: string): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.06;
  if (kind === 'bird') {
    birdSound(t);
    return;
  }
  if (kind === 'coffee') {
    whoosh(t, 0.7, 0.22);
    tone(t + 0.55, 1900, 1900, 0.3, 'sine', 0.22);
    tone(t + 0.58, 2850, 2850, 0.22, 'sine', 0.1);
    pour(t + 1.05, 1.5);
    tone(t + 2.55, 1568, 1568, 0.5, 'triangle', 0.16);
    tone(t + 2.67, 2093, 2093, 0.6, 'triangle', 0.14);
    noise(t + 2.6, 1.2, 'highpass', 5000, 5000, 0.04, 0.7, 0.4);
    whoosh(t + 2.75, 0.45, 0.16);
  } else if (kind === 'rose') {
    whoosh(t, 0.75, 0.2);
    tone(t + 0.75, 300, 560, 0.2, 'sine', 0.3);
    [1047, 1175, 1319, 1568, 1760, 2093, 2349, 2637, 3136, 2637, 2093, 1568].forEach((n, i) => tone(t + 0.85 + i * 0.06, n, n, 0.4, 'triangle', 0.08));
    [784, 988, 1175].forEach((n, i) => tone(t + 1.0 + i * 0.2, n, n * 1.02, 0.6, 'sine', 0.12));
  } else if (kind === 'egg') {
    whoosh(t, 0.6, 0.32);
    tone(t + 0.6, 170, 55, 0.16, 'sine', 0.55);
    noise(t + 0.6, 0.06, 'highpass', 2600, 2600, 0.55, 1, 0.002);
    noise(t + 0.635, 0.05, 'highpass', 3800, 3800, 0.35, 1, 0.002);
    noise(t + 0.62, 0.32, 'lowpass', 1800, 260, 0.5, 3, 0.004);
    tone(t + 1.25, 3200, 3000, 0.03, 'sine', 0.07);
    tone(t + 1.42, 2900, 2700, 0.03, 'sine', 0.06);
    tone(t + 1.6, 650, 330, 0.09, 'sine', 0.08);
  } else if (kind === 'dog' || kind === 'peng') {
    whoosh(t, 0.7, 0.22);
    tone(t, 500, 1000, 0.65, 'sine', 0.05);
    tone(t + 0.7, 260, 540, 0.18, 'sine', 0.28);
    if (kind === 'dog') {
      noise(t + 1.1, 1.25, 'bandpass', 2600, 1800, 0.14, 2, 0.15);
      for (let i = 0; i < 6; i++) {
        const fq = 900 + Math.random() * 500;
        tone(t + 1.3 + i * 0.17, fq, fq * 0.6, 0.05, 'sine', 0.06);
      }
      [0, 0.12, 0.24].forEach((d, i) => tone(t + 2.2 + d, 700 + i * 120, 1000 + i * 120, 0.09, 'triangle', 0.12));
      bark(t + 2.6, 760);
      tone(t + 2.7, 420, 950, 0.2, 'sine', 0.14);
      whoosh(t + 2.7, 0.5, 0.1);
    } else {
      for (let i = 0; i < 4; i++) noise(t + 0.72 + i * 0.15, 0.07, 'bandpass', 1300, 800, 0.2, 1.5, 0.008);
      [1.05, 1.45, 1.85].forEach((d) => {
        tone(t + d + 0.12, 190, 65, 0.18, 'sine', 0.55);
        noise(t + d + 0.12, 0.12, 'lowpass', 1400, 300, 0.4, 3, 0.003);
        tone(t + d + 0.12, 640, 320, 0.12, 'triangle', 0.15);
      });
      for (let i = 0; i < 3; i++) noise(t + 2.2 + i * 0.15, 0.07, 'bandpass', 1300, 800, 0.2, 1.5, 0.008);
      tone(t + 2.6, 420, 950, 0.2, 'sine', 0.14);
      whoosh(t + 2.6, 0.5, 0.1);
    }
  } else if (kind === 'tomato') {
    whoosh(t, 0.6, 0.32);
    tone(t + 0.6, 230, 70, 0.26, 'sine', 0.5);
    noise(t + 0.6, 0.38, 'lowpass', 1300, 180, 0.65, 5, 0.003);
    for (let i = 0; i < 6; i++) {
      const fq = 850 + Math.random() * 600;
      tone(t + 0.66 + i * 0.04, fq, fq * 0.45, 0.06, 'sine', 0.07);
    }
    tone(t + 1.25, 700, 340, 0.09, 'sine', 0.09);
    tone(t + 1.7, 640, 310, 0.09, 'sine', 0.08);
  }
}
