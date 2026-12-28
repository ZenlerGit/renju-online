/**
 * App 用到的文件：开屏、引擎权重、离线朗读的语音模型，以后的皮肤、音效包也加在这里。规格见 docs/规划-资源管理.md。
 * 服务器在 ASSETS_URL 给一份清单，App（android-shell 的 AssetStore.java）照着把文件下到手机、对校验值、删掉清单里没有的；
 * 安装包里先带一份（android-shell/app/build.gradle 的 bundledAssets），没网、没下过也能用。
 */
import { splashFileUrl, type SplashPlay } from './splash.ts';

export const ASSETS_URL = '/api/assets';

/** 引擎版本，也是网站 public/rapfi/ 下的目录名；App 带的原生引擎报的版本对不上，网页就不用它 */
export const ENGINE_VERSION = '250615';
export const ENGINE_DIR = `/rapfi/${ENGINE_VERSION}/`;
/** 离线朗读的语音模型包：网站上 tts/<名字>.zip，校验表 tts/SHA256SUMS */
export const SPEECH_DIR = '/tts/';

/** App 里引擎在安装包里，只要经典模型和权重；按这个顺序下，无禁手的先好 */
export const APP_ENGINE_FILES = ['model210901.bin', 'mix9svqfreestyle_bsmix.bin.lz4', 'mix9svqrenju_bs15_black.bin.lz4', 'mix9svqrenju_bs15_white.bin.lz4'] as const;

export interface AssetFile {
  /** 文件的名字：App 和网页都按它找文件，也是网站上原来的地址 */
  path: string;
  /** 从哪下；不写就是网站上的 path。文件挪到别处（私有的存储、带签名的临时地址）时写在这里，App 不用改 */
  url?: string;
  /** 内容的 SHA-256（64 位小写十六进制） */
  sha256: string;
  size: number;
  /** 用到时才下（语音模型这类大、不是人人都用的）；不写的 App 打开后在后台按顺序先下好 */
  lazy?: true;
}

export interface AppAssets {
  files: AssetFile[];
  /** App 的开屏列表，和按两次返回退出后下次放不放开屏 */
  splash: { items: SplashPlay[]; backExit: boolean };
}

/** 服务器上一个文件的校验值、大小，和要不要换下载地址 */
export type AssetLook = (path: string) => { sha256: string; size: number; url?: string } | null;

/**
 * 每个资源目录里的文件表（scripts/asset-index.mjs 按目录里的 SHA256SUMS 和文件生成）：文件名 → 校验值和大小。
 * 服务器只读它拼清单，所以文件本身挪到私有存储、不放在网站目录里也行。
 */
export const ASSET_INDEX = 'assets.json';

/** 读文件表，认不出的项跳过 */
export function parseAssetIndex(text: string): Map<string, { sha256: string; size: number }> {
  const out = new Map<string, { sha256: string; size: number }>();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return out;
  }
  if (!raw || typeof raw !== 'object') return out;
  for (const [name, v] of Object.entries(raw as Record<string, { sha256?: unknown; size?: unknown }>)) {
    if (/^[\w.-]+$/.test(name) && typeof v?.sha256 === 'string' && /^[0-9a-f]{64}$/.test(v.sha256) && Number.isSafeInteger(v.size) && (v.size as number) > 0) out.set(name, { sha256: v.sha256, size: v.size as number });
  }
  return out;
}

/**
 * 拼 App 的清单：开屏列表里的文件在前（下次打开就要放），引擎权重其次，语音模型最后（用到才下）。
 * look 给出文件的校验值和大小，服务器上没有的文件返回 null，不进清单。speech 是网站上有的语音模型包的地址。
 */
export function appAssets(splash: AppAssets['splash'], speech: readonly string[], look: AssetLook): AppAssets {
  const eager = [...new Set([...splash.items.map((x) => splashFileUrl(x.file)), ...APP_ENGINE_FILES.map((f) => ENGINE_DIR + f)])];
  const files: AssetFile[] = [];
  for (const [path, lazy] of [...eager.map((p) => [p, false] as const), ...speech.map((p) => [p, true] as const)]) {
    const got = look(path);
    if (!got) continue;
    files.push({ path, ...(got.url && got.url !== path ? { url: got.url } : {}), sha256: got.sha256, size: got.size, ...(lazy ? { lazy: true as const } : {}) });
  }
  return { files, splash };
}
