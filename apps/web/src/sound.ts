/**
 * 音效：用 Web Audio 现场合成，不需要音频文件。
 * - 落子：短促的“嗒”（带一点噪声的低频衰减）
 * - 轮到你：两个上行的柔和音
 * 浏览器要求用户先有过一次点击才能出声，所以第一次点击时才创建 AudioContext。
 * 静音设置保存在浏览器里。
 */
const MUTE_KEY = 'renju.muted';

let ctx: AudioContext | null = null;
let muted = (() => {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
})();

function audio(): AudioContext | null {
  if (muted) return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** 在第一次用户操作时解锁音频（iOS / 微信需要） */
export function unlockAudio(): void {
  const once = () => {
    audio();
    window.removeEventListener('pointerdown', once);
    window.removeEventListener('keydown', once);
  };
  window.addEventListener('pointerdown', once);
  window.addEventListener('keydown', once);
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(on: boolean): void {
  muted = on;
  try {
    localStorage.setItem(MUTE_KEY, on ? '1' : '0');
  } catch {
    /* 隐私模式下存不了，只在本页生效 */
  }
}

export function playStone(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime;
  // 噪声“嗒”
  const len = Math.floor(a.sampleRate * 0.05);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const noise = a.createBufferSource();
  noise.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1800;
  filter.Q.value = 0.8;
  const ng = a.createGain();
  ng.gain.value = 0.5;
  noise.connect(filter).connect(ng).connect(a.destination);
  noise.start(t);
  // 低频“咚”
  const osc = a.createOscillator();
  const og = a.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(220, t);
  osc.frequency.exponentialRampToValueAtTime(90, t + 0.08);
  og.gain.setValueAtTime(0.35, t);
  og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  osc.connect(og).connect(a.destination);
  osc.start(t);
  osc.stop(t + 0.13);
}

export function playTurn(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.12; // 让在落子声之后
  [660, 880].forEach((f, i) => {
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = 'triangle';
    osc.frequency.value = f;
    const s = t + i * 0.13;
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(0.18, s + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, s + 0.25);
    osc.connect(g).connect(a.destination);
    osc.start(s);
    osc.stop(s + 0.26);
  });
}
