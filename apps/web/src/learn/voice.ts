import { voiceKey } from '@renju/core';
import { hush as hushModel, offlineReady, speak as speakModel } from '../speech.ts';
import { siteNow } from '../site.ts';

/** 讲解的声音：先放服务器上的语音文件，没有或者放不了就用设备自带的朗读，都不行就只留够看字的时间 */

const KEY = 'renju.learn.voice';
const canSynth = typeof speechSynthesis !== 'undefined';
const el = typeof Audio === 'undefined' ? null : new Audio();
const canPlay = !!el?.canPlayType('audio/webm; codecs="opus"');

export const voiceOn = (): boolean => localStorage.getItem(KEY) !== '0';

export function setVoiceOn(on: boolean): void {
  localStorage.setItem(KEY, on ? '1' : '0');
  if (!on) hush();
}

let stop: (() => void) | null = null;

export function hush(): void {
  stop?.();
  hushModel();
}

export function voiceUrl(say: string, files: Record<string, string>): string | null {
  const key = voiceKey(say);
  return canPlay && files[key] ? `/learndata/v/${key}.webm?h=${files[key]}` : null;
}

/** 提前下好，下一句接得上 */
export function preload(url: string | null): void {
  if (url && voiceOn()) void fetch(url).catch(() => undefined);
}

/** 没有声音时一句话停多久 */
const readMs = (say: string) => 1100 + say.length * 130;

/** 念一句，念完或者被 hush() 打断时返回 */
export function speak(say: string, url: string | null): Promise<void> {
  hush();
  // App 里装了离线语音，并且后台开着讲解朗读：用离线语音念，不用录好的文件
  if (voiceOn() && siteNow().speech.lesson && offlineReady()) return speakModel(say).then(() => undefined);
  return new Promise((resolve) => {
    let timer = 0;
    const done = () => {
      clearTimeout(timer);
      if (el) {
        el.onended = el.onerror = null;
        el.pause();
      }
      if (canSynth) speechSynthesis.cancel();
      if (stop === done) stop = null;
      resolve();
    };
    stop = done;
    const silent = () => {
      timer = window.setTimeout(done, readMs(say));
    };
    const synth = () => {
      if (!canSynth) return silent();
      // 设备自带的朗读只有 J 念不对，换成「勾」
      const u = new SpeechSynthesisUtterance(say.replace(/J(?=\d)/g, '勾'));
      u.lang = 'zh-CN';
      u.onend = done;
      u.onerror = () => stop === done && silent();
      timer = window.setTimeout(done, 2000 + say.length * 400);
      speechSynthesis.speak(u);
    };
    if (!voiceOn()) return silent();
    if (!url || !el) return synth();
    el.src = url;
    el.onended = done;
    el.onerror = () => stop === done && synth();
    // 浏览器不让自动出声（还没点过屏幕）时照样往下讲
    el.play().catch((e: Error) => stop === done && e.name === 'NotAllowedError' && silent());
  });
}
