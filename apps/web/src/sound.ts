/**
 * 音效：用 Web Audio 现场合成，不需要音频文件。
 * - 落子：短促的“嗒”（带一点噪声的低频衰减）
 * - 轮到你：两个上行的柔和音
 * 浏览器要求用户先有过一次点击才能出声，所以第一次点击时才创建 AudioContext。
 * 静音设置保存在浏览器里。
 */
import type { StartSfxSet } from '@renju/core';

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

/** 玩家自己设过声音开关没有；没设过就跟后台默认 */
export function hasMutePref(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) !== null;
  } catch {
    return false;
  }
}

/** 本机存的是不是静音（没存过返回 false） */
export function isMutedPref(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

/** 按当前模式算出的声音开关（prefs.ts 调），不写进本机 */
export function applySound(on: boolean): void {
  muted = !on;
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

export type TickSoundId = 'soft' | 'crisp' | 'wood' | 'beep' | 'off';

export const TICK_SOUND_OPTIONS: { id: TickSoundId; label: string }[] = [
  { id: 'crisp', label: '清脆滴答' },
  { id: 'wood', label: '木鱼轻敲' },
  { id: 'beep', label: '短促提示' },
  { id: 'soft', label: '低频沉闷' },
  { id: 'off', label: '关闭' },
];

const TICK_SOUND_KEY = 'renju.tickSound.v1';

export function getTickSound(): TickSoundId {
  try {
    const v = localStorage.getItem(TICK_SOUND_KEY) as TickSoundId | null;
    if (v && TICK_SOUND_OPTIONS.some((o) => o.id === v)) return v;
  } catch {
    /* ignore */
  }
  return 'crisp';
}

export function setTickSound(id: TickSoundId): void {
  try {
    localStorage.setItem(TICK_SOUND_KEY, id);
  } catch {
    /* ignore */
  }
}

/** 倒计时最后 10 秒读秒提示音：支持玩家/调试台自定义音色 */
export function playCountdownTick(urgent = false, override?: TickSoundId): void {
  const kind = override ?? getTickSound();
  if (kind === 'off') return;
  const a = audio();
  if (!a) return;
  const t = a.currentTime;
  const osc = a.createOscillator();
  const g = a.createGain();
  if (kind === 'crisp') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(urgent ? 1080 : 880, t);
    osc.frequency.exponentialRampToValueAtTime(urgent ? 720 : 580, t + 0.045);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(urgent ? 0.16 : 0.11, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
    osc.connect(g).connect(a.destination);
    osc.start(t);
    osc.stop(t + 0.075);
  } else if (kind === 'wood') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(urgent ? 520 : 420, t);
    osc.frequency.exponentialRampToValueAtTime(urgent ? 240 : 190, t + 0.055);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(urgent ? 0.22 : 0.16, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    osc.connect(g).connect(a.destination);
    osc.start(t);
    osc.stop(t + 0.09);
  } else if (kind === 'beep') {
    osc.type = 'square';
    const filter = a.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = urgent ? 1800 : 1400;
    osc.frequency.setValueAtTime(urgent ? 880 : 660, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(urgent ? 0.07 : 0.045, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
    osc.connect(filter).connect(g).connect(a.destination);
    osc.start(t);
    osc.stop(t + 0.085);
  } else {
    const filter = a.createBiquadFilter();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(urgent ? 235 : 195, t);
    osc.frequency.exponentialRampToValueAtTime(urgent ? 120 : 95, t + 0.08);
    filter.type = 'lowpass';
    filter.frequency.value = urgent ? 620 : 480;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(urgent ? 0.22 : 0.16, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    osc.connect(filter).connect(g).connect(a.destination);
    osc.start(t);
    osc.stop(t + 0.12);
  }
}

function tone(a: AudioContext, freq: number, at: number, dur: number, type: OscillatorType, vol: number): void {
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(a.destination);
  o.start(at);
  o.stop(at + dur + 0.05);
}

/** 这里不能下（禁手、不是冲四）：两声短促低音，手机再震一下 */
export function playBlocked(): void {
  try {
    navigator.vibrate?.(80);
  } catch {
    /* 不支持震动 */
  }
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.02;
  tone(a, 220, t, 0.12, 'square', 0.07);
  tone(a, 196, t + 0.13, 0.16, 'square', 0.07);
}

/** 结算：win 上行琶音，lose 下行两声，draw 平稳两声 */
export function playResult(kind: 'win' | 'lose' | 'draw'): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.02;
  if (kind === 'win') {
    [523, 659, 784, 1047].forEach((f, i) => tone(a, f, t + i * 0.11, 0.35, 'triangle', 0.16));
    tone(a, 1568, t + 0.44, 0.6, 'sine', 0.08);
  } else if (kind === 'lose') {
    tone(a, 392, t, 0.4, 'triangle', 0.14);
    tone(a, 311, t + 0.22, 0.7, 'triangle', 0.13);
  } else {
    tone(a, 523, t, 0.35, 'triangle', 0.13);
    tone(a, 523, t + 0.2, 0.5, 'triangle', 0.11);
  }
}

/** 烧心（扣命）音效：短促火焰呼呼声 + 低音坠落 */
export function playHeartBurn(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime;
  const len = Math.floor(a.sampleRate * 0.32);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const p = i / len;
    data[i] = (Math.random() * 2 - 1) * Math.sin(Math.min(1, p * 5) * Math.PI * 0.5) * (1 - p) ** 1.6;
  }
  const noise = a.createBufferSource();
  noise.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(900, t);
  filter.frequency.exponentialRampToValueAtTime(320, t + 0.3);
  filter.Q.value = 0.7;
  const ng = a.createGain();
  ng.gain.value = 0.38;
  noise.connect(filter).connect(ng).connect(a.destination);
  noise.start(t);
  const osc = a.createOscillator();
  const og = a.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(240, t);
  osc.frequency.exponentialRampToValueAtTime(85, t + 0.28);
  og.gain.setValueAtTime(0.09, t);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  osc.connect(og).connect(a.destination);
  osc.start(t);
  osc.stop(t + 0.32);
}

/**
 * 快捷语语音：后台给这句话传的语音文件（关了声音就不放）。
 * 防吵：同一时间只放一条，正在放时别人发的语音不放（文字照常显示）；
 * 同一个人在 gapSeconds（后台可配）内只放他的第一条。
 */
/** 一条语音最长按这么久算“正在放”（文件坏了或放不出来时不会一直占着） */
const VOICE_MAX_MS = 8_000;
let voice: HTMLAudioElement | null = null;
let voiceUntil = 0;
const lastVoiceBy = new Map<string, number>();
export function playVoice(url: string, from: string, gapSeconds: number): boolean {
  if (muted) return false;
  const now = Date.now();
  if (now < voiceUntil && voice && !voice.ended && !voice.paused) return false;
  if (now - (lastVoiceBy.get(from) ?? -Infinity) < gapSeconds * 1000) return false;
  try {
    lastVoiceBy.set(from, now);
    voiceUntil = now + VOICE_MAX_MS;
    voice = new Audio(url);
    void voice.play().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

/**
 * 开局音效：准备后的倒计时每秒一声（tick），开始一声（go）。四套音色都是现场合成，没有音频文件。
 * 跟随静音设置：静音或后台关掉时 audio() 返回 null，什么也不响。
 */
export function playStartCue(kind: 'tick' | 'go', set: StartSfxSet): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.02;
  const tone = (f: number, s: number, dur: number, type: OscillatorType, vol: number, f2?: number) => {
    const osc = a.createOscillator();
    const g = a.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f, s);
    if (f2) osc.frequency.exponentialRampToValueAtTime(f2, s + dur);
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(vol, s + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    osc.connect(g).connect(a.destination);
    osc.start(s);
    osc.stop(s + dur + 0.02);
  };
  const click = (s: number, freq: number, vol: number) => {
    const len = Math.floor(a.sampleRate * 0.04);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    const src = a.createBufferSource();
    src.buffer = buf;
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    const g = a.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(a.destination);
    src.start(s);
  };
  if (set === 'wood') {
    if (kind === 'tick') tone(420, t, 0.08, 'triangle', 0.16, 190);
    else {
      tone(520, t, 0.1, 'triangle', 0.22, 240);
      tone(520, t + 0.16, 0.14, 'triangle', 0.24, 200);
    }
  } else if (set === 'electronic') {
    if (kind === 'tick') tone(1000, t, 0.06, 'square', 0.05);
    else {
      tone(880, t, 0.12, 'square', 0.07);
      tone(1320, t + 0.14, 0.24, 'square', 0.08);
    }
  } else if (set === 'stone') {
    if (kind === 'tick') click(t, 1800, 0.5);
    else {
      click(t, 1800, 0.6);
      tone(110, t, 0.18, 'sine', 0.3, 60);
      click(t + 0.2, 2400, 0.35);
    }
  } else {
    // bell
    if (kind === 'tick') tone(1320, t, 0.5, 'sine', 0.1);
    else {
      tone(880, t, 1.1, 'sine', 0.16);
      tone(1760, t, 0.7, 'sine', 0.06);
      tone(1320, t + 0.12, 0.9, 'sine', 0.09);
    }
  }
}
