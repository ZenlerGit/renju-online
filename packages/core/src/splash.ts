/**
 * 安卓 App 的开屏：后台「内容 → 开屏」里传文件、排顺序、定时上下架，存在站点配置 `splash` 里。
 * App 每次打开在后台拉 SPLASH_URL，把文件下到手机上，下次打开放排在最前面、正在上架的那一条；一条都没有就放 App 自带的。
 * 规格见 docs/规划-安卓开屏.md，放的那一头在 android-shell 的 Splash.java、SplashStore.java。
 */

/** 文件扩展名就是类型 */
export const SPLASH_KINDS = {
  png: { name: '图片', mime: 'image/png' },
  jpg: { name: '图片', mime: 'image/jpeg' },
  webp: { name: '图片 / 动图', mime: 'image/webp' },
  gif: { name: '动图', mime: 'image/gif' },
  mp4: { name: '视频', mime: 'video/mp4' },
  json: { name: 'Lottie 动画', mime: 'application/json' },
  lottie: { name: 'Lottie 动画', mime: 'application/zip' },
} as const;
export type SplashExt = keyof typeof SPLASH_KINDS;

/** 铺满屏幕（多出来的裁掉）、完整显示（空出来的用底色） */
export const SPLASH_FITS = { cover: '铺满屏幕，边上会裁掉', contain: '完整显示，空的地方用底色' } as const;
export type SplashFit = keyof typeof SPLASH_FITS;

/** App 放一条要知道的 */
export interface SplashPlay {
  /** 服务端文件名：内容 SHA-256 的前 16 位 + 扩展名，App 下完按它核对 */
  file: string;
  /** 图片放这么久；动画和视频放完就结束，最多放这么久 */
  seconds: number;
  skippable: boolean;
  fit: SplashFit;
  /** #RRGGBB */
  color: string;
  /** 毫秒时间戳；null = 马上上架 / 一直放着 */
  startAt: number | null;
  endAt: number | null;
}

export interface SplashItem extends SplashPlay {
  id: string;
  /** 只在后台看 */
  name: string;
  enabled: boolean;
}

export interface SplashConfig {
  items: SplashItem[];
}

export const SPLASH_LIMITS = { items: 10, name: 20, minSeconds: 1, maxSeconds: 10, bytes: 2 * 1024 * 1024 } as const;
export const SPLASH_FILE = /^[0-9a-f]{16}\.(png|jpg|webp|gif|mp4|json|lottie)$/;
export const SPLASH_URL = '/api/home/splash';

export const splashFileUrl = (file: string): string => `${SPLASH_URL}/${file}`;
export const splashExt = (file: string): SplashExt => file.slice(file.indexOf('.') + 1) as SplashExt;

const time = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? Math.round(x) : null);

function fixItem(x: unknown): SplashItem | null {
  if (typeof x !== 'object' || x === null) return null;
  const r = x as Record<string, unknown>;
  if (typeof r.id !== 'string' || !/^[\w-]{1,40}$/.test(r.id) || typeof r.file !== 'string' || !SPLASH_FILE.test(r.file)) return null;
  const s = typeof r.seconds === 'number' && Number.isFinite(r.seconds) ? r.seconds : 3;
  return {
    id: r.id,
    name: typeof r.name === 'string' ? r.name.trim().slice(0, SPLASH_LIMITS.name) : '',
    enabled: r.enabled === true,
    file: r.file,
    seconds: Math.min(SPLASH_LIMITS.maxSeconds, Math.max(SPLASH_LIMITS.minSeconds, Math.round(s * 2) / 2)),
    skippable: r.skippable !== false,
    fit: r.fit === 'contain' ? 'contain' : 'cover',
    color: typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color : '#1C1B19',
    startAt: time(r.startAt),
    endAt: time(r.endAt),
  };
}

/** 补齐、截断、丢掉认不出的；没存过就是空的 */
export function normalizeSplash(raw: unknown): SplashConfig {
  const items = (raw as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(items)) return { items: [] };
  const good = items.map(fixItem).filter((x): x is SplashItem => !!x);
  return { items: good.filter((x, i) => good.findIndex((y) => y.id === x.id) === i).slice(0, SPLASH_LIMITS.items) };
}

/** 给 App 的：按顺序，去掉没上架和已经下架的；还没到上架时间的也给，App 提前下好、到点自己换 */
export function splashForApp(c: SplashConfig, now: number): { items: SplashPlay[] } {
  return {
    items: c.items
      .filter((x) => x.enabled && !(x.endAt && x.endAt <= now))
      .map(({ file, seconds, skippable, fit, color, startAt, endAt }) => ({ file, seconds, skippable, fit, color, startAt, endAt })),
  };
}

/** 按文件内容认类型；认不出或 App 放不了的返回原因 */
export function splashKind(b: Uint8Array): { ext: SplashExt } | { error: string } {
  const at = (from: number, s: string) => b.length >= from + s.length && [...s].every((ch, i) => b[from + i] === ch.charCodeAt(0));
  if (at(1, 'PNG') && b[0] === 0x89) return { ext: 'png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg' };
  if (at(0, 'RIFF') && at(8, 'WEBP')) return { ext: 'webp' };
  if (at(0, 'GIF8')) return { ext: 'gif' };
  if (at(4, 'ftyp')) return at(8, 'qt') ? { error: '这是苹果的 MOV 视频，先转成 MP4' } : { ext: 'mp4' };
  if (at(0, 'PK\x03\x04')) return { ext: 'lottie' };
  try {
    const j = JSON.parse(new TextDecoder().decode(b)) as { v?: unknown; w?: unknown; h?: unknown; op?: unknown; layers?: unknown; assets?: { p?: unknown; e?: unknown }[] };
    if (typeof j.w === 'number' && typeof j.h === 'number' && typeof j.op === 'number' && Array.isArray(j.layers)) {
      const outside = (j.assets ?? []).some((a) => typeof a.p === 'string' && !a.p.startsWith('data:'));
      return outside ? { error: '这个 Lottie 用到了单独的图片文件，导出时选「图片打包进 JSON」，或者导出 .lottie' } : { ext: 'json' };
    }
  } catch {
    // 不是 JSON，下面一起报
  }
  return { error: '只支持 PNG、JPG、WebP、GIF、MP4、Lottie（.json / .lottie）' };
}
