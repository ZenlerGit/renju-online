/**
 * 图片识谱的「识别不准」上报：玩家点一个原因就传原图和识别结果，后台看图、标对错、摆正确盘面，导出成训练集。
 * 格式前后端共用；服务端的校验在 apps/server/src/recognizeReports.ts。
 */

/** 玩家能点的三个原因；fail 是没认出棋盘时玩家点的「上报这张图」 */
export const RECOGNIZE_REASONS = {
  count: '黑白数量不对',
  order: '手数顺序不对',
  missing: '多认或漏认',
  fail: '没认出棋盘',
} as const;
export type RecognizeReason = keyof typeof RECOGNIZE_REASONS;
/** 识别完的确认页上给玩家点的，按这个顺序 */
export const PLAYER_REASONS: RecognizeReason[] = ['count', 'order', 'missing'];

/** 后台标的结论：new 没看过，adopted 采用（导出），misreport 误报（其实认对了），discard 丢弃 */
export const RECOGNIZE_STATUS = { new: '没看', adopted: '采用', misreport: '误报', discard: '丢弃' } as const;
export type RecognizeStatus = keyof typeof RECOGNIZE_STATUS;

/** 原图最大字节数；超过的浏览器先缩小再传 */
export const RECOGNIZE_IMAGE_MAX = 3 * 1024 * 1024;

export interface RecognizeStone {
  x: number;
  y: number;
  stone: 'black' | 'white';
  /** 手数；没读或没读出来是 null */
  n?: number | null;
}

/** 棋盘网格：左上角交叉点和格距（单位是 RecognizeRead.canvas 的像素，和原图成比例） */
export interface RecognizeGrid {
  originX: number;
  originY: number;
  spacingX: number;
  spacingY: number;
}

/** 后台标的正确答案：网格（认歪了就重新点两个角）和盘面 */
export interface RecognizeLabel {
  grid: RecognizeGrid | null;
  canvas: { width: number; height: number } | null;
  stones: RecognizeStone[];
}

/** 识别结果：子、网格、画布大小 */
export interface RecognizeRead {
  stones: RecognizeStone[];
  grid: RecognizeGrid | null;
  canvas: { width: number; height: number } | null;
  gridFallback: boolean;
  confidence: number;
  /** 读过手数没有 */
  numbered: boolean;
}

/** 上报时除了图以外的那份 */
export interface RecognizeReportInput {
  userId?: string;
  reason: RecognizeReason;
  /** 没认出来时是 null */
  read: RecognizeRead | null;
  /** 玩家改过子或号时，改后的盘面 */
  edited: RecognizeStone[] | null;
  /** 识谱模型版本、网页版本和提交号、哪个页面打开的、屏幕 */
  meta: { model: string; version: string; commit: string; page: string; screen: string };
}

/** 后台列表里的一条 */
export interface RecognizeReportRow extends Omit<RecognizeReportInput, 'userId'> {
  id: number;
  at: number;
  userId: string | null;
  /** 存在服务器上的原图文件名（哈希.扩展名） */
  image: string;
  status: RecognizeStatus;
  /** 后台摆的正确答案 */
  label: RecognizeLabel | null;
  ua: string | null;
}
