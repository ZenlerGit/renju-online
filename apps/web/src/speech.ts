/**
 * 念一段中文。安卓 App 里用 App 自带的离线语音（android-shell 的 SpeechBridge.java，sherpa-onnx），
 * 第一次念时 App 从网站下载语音模型（public/tts/<MODEL>.zip）；普通浏览器、下载失败时用系统自带的朗读。
 */

/** 网站上 public/tts/ 里的模型，打包见 scripts/tts-model/pack.mjs */
export const MODEL = 'zh-aishell3';

interface SpeechBridge {
  has(name: string): boolean;
  download(id: number, name: string): void;
  speak(id: number, name: string, text: string, speed: number): void;
  stop(): void;
}

type Listener = (type: 'progress' | 'done' | 'exit', text: string) => void;

const win = () => globalThis as unknown as { RenjuSpeech?: SpeechBridge; __renjuSpeech?: (id: number, ...args: Parameters<Listener>) => void };

const listeners = new Map<number, Listener>();

function listen(f: Listener): number {
  win().__renjuSpeech = (id, type, text) => {
    const g = listeners.get(id);
    if (type === 'done' || type === 'exit') listeners.delete(id);
    g?.(type, text);
  };
  const id = Math.floor(Math.random() * 2 ** 31);
  listeners.set(id, f);
  return id;
}

/** 离线模型认不得字母：列号按字母的中文念法写出来，J 念「勾」（扑克牌的念法） */
const LETTERS: Record<string, string> = { A: '诶', B: '必', C: '西', D: '迪', E: '伊', F: '艾弗', G: '吉', H: '艾尺', I: '艾', J: '勾', K: '开', L: '艾欧', M: '艾姆', N: '恩', O: '欧' };

export function spokenOffline(text: string): string {
  return text.replace(/\b([A-O])(\d+)\b/g, (_, col: string, row: string) => `${LETTERS[col]}${row}`);
}

/** 系统语音会念字母，只把 J 换成「勾」，和 G 分开 */
export function spokenSystem(text: string): string {
  return text.replace(/\b([A-O])(\d+)\b/g, (_, col: string, row: string) => `${col === 'J' ? '勾' : col}${row}`);
}

/** 这次打开网页里 App 的模型下载失败过，就一直用系统朗读 */
let offlineBroken = false;

/** 让 App 把模型下好；下过的马上返回 */
function prepare(onBytes?: (loaded: number) => void): Promise<boolean> {
  const bridge = win().RenjuSpeech;
  if (!bridge || offlineBroken) return Promise.resolve(false);
  if (bridge.has(MODEL)) return Promise.resolve(true);
  return new Promise((ok) => {
    const id = listen((type, text) => {
      if (type === 'progress') onBytes?.(Number(text));
      else if (type === 'done') ok(true);
      else {
        offlineBroken = true;
        ok(false);
      }
    });
    bridge.download(id, MODEL);
  });
}

/**
 * 念一句，念完或者被打断时返回。rate 1 是正常语速。
 * 第一次在 App 里念要先下载模型，onDownload 收到已经下了多少字节。
 */
export async function speak(text: string, rate = 1, onDownload?: (loaded: number) => void): Promise<void> {
  if (await prepare(onDownload)) {
    const ok = await new Promise<boolean>((done) => {
      const id = listen((type, msg) => {
        if (type === 'done') done(true);
        // 被 hush 打断也是 exit，打断不算失败
        else if (type === 'exit') done(msg === '打断了' || msg === '');
      });
      win().RenjuSpeech!.speak(id, MODEL, spokenOffline(text), rate);
    });
    if (ok) return;
  }
  return systemSpeak(text, rate);
}

/** App 里有离线语音，并且模型已经装好（不用等下载） */
export function offlineReady(): boolean {
  const bridge = win().RenjuSpeech;
  return !!bridge && !offlineBroken && bridge.has(MODEL);
}

/** 房间聊天排队念：一条念完再念下一条，积压太多就丢掉最早的，免得越念越晚 */
let queued = 0;
let tail: Promise<void> = Promise.resolve();
export function readQueued(text: string): void {
  if (queued >= 3) return;
  queued++;
  tail = tail.then(() => speak(text)).catch(() => undefined).finally(() => queued--);
}

export function hush(): void {
  win().RenjuSpeech?.stop();
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

function systemSpeak(text: string, rate: number): Promise<void> {
  const voice = typeof speechSynthesis === 'undefined' ? undefined : speechSynthesis.getVoices().find((v) => v.lang === 'zh-CN');
  const guess = (600 + text.length * 260) / rate;
  if (!voice) return new Promise((done) => setTimeout(done, guess));
  return new Promise((done) => {
    const u = new SpeechSynthesisUtterance(spokenSystem(text));
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = rate;
    // 个别系统念完不发事件，最多等预计时长的两倍
    const timer = setTimeout(done, guess * 2);
    u.onend = u.onerror = () => {
      clearTimeout(timer);
      done();
    };
    speechSynthesis.speak(u);
  });
}
