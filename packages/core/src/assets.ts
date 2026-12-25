/**
 * App 用到的文件：开屏、引擎权重，以后的皮肤、音效包也加在这里。规格见 docs/规划-资源管理.md。
 * 服务器在 ASSETS_URL 给一份清单，App（android-shell 的 AssetStore.java）照着把文件下到手机、对校验值、删掉清单里没有的；
 * 安装包里先带一份（android-shell/app/build.gradle 的 bundledAssets），没网、没下过也能用。
 */
import { splashFileUrl, type SplashPlay } from './splash.ts';

export const ASSETS_URL = '/api/assets';

/** 引擎版本，也是网站 public/rapfi/ 下的目录名；App 带的原生引擎报的版本对不上，网页就不用它 */
export const ENGINE_VERSION = '250615';
export const ENGINE_DIR = `/rapfi/${ENGINE_VERSION}/`;

/** App 里引擎在安装包里，只要经典模型和权重；按这个顺序下，无禁手的先好 */
export const APP_ENGINE_FILES = ['model210901.bin', 'mix9svqfreestyle_bsmix.bin.lz4', 'mix9svqrenju_bs15_black.bin.lz4', 'mix9svqrenju_bs15_white.bin.lz4'] as const;

export interface AssetFile {
  /** 网站上的地址，也是 App 里找文件用的名字 */
  path: string;
  /** 内容的 SHA-256（64 位小写十六进制） */
  sha256: string;
  size: number;
}

export interface AppAssets {
  /** App 按顺序在后台下 */
  files: AssetFile[];
  splash: { items: SplashPlay[] };
}

/** 读 sha256sum 的输出：每行「校验值  文件名」 */
export function parseSums(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)$/.exec(line.trim());
    if (m) out.set(m[2]!, m[1]!);
  }
  return out;
}

/**
 * 拼 App 的清单：开屏列表里的文件在前（下次打开就要放），引擎权重在后。
 * look 给出文件的校验值和大小，服务器上没有的文件返回 null，不进清单。
 */
export function appAssets(splash: { items: SplashPlay[] }, look: (path: string) => { sha256: string; size: number } | null): AppAssets {
  const paths = [...new Set([...splash.items.map((x) => splashFileUrl(x.file)), ...APP_ENGINE_FILES.map((f) => ENGINE_DIR + f)])];
  const files: AssetFile[] = [];
  for (const path of paths) {
    const got = look(path);
    if (got) files.push({ path, ...got });
  }
  return { files, splash };
}
