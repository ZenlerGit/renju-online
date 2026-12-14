import { copyText, inWeChat } from './components/Invite.tsx';

/**
 * 分享一盘棋：链接是只读的棋谱页 /g/<对局id>，不进房间。
 *
 * 微信里网页调不起分享，只能点右上角 ···，而 iPhone 微信转发的是“最初打开的网址”，
 * 所以在微信里点“分享这盘”要整页跳到 /g/<id>?from=<房间号>，到了再提示点 ···。
 * 微信外：系统分享面板，不支持就复制链接。
 */
export const gameShareUrl = (gameId: string) => `${location.origin}/g/${gameId}`;

const FROM_KEY = 'renju.share.from';

/** 本标签页是从哪个房间点“分享这盘”过来的（收到链接的人没有这个记录，不显示“返回房间”和引导） */
export function sharedFrom(gameId: string): { roomId: string; guide: boolean } | null {
  try {
    const raw = sessionStorage.getItem(FROM_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { gameId?: string; roomId?: string; guide?: boolean };
    return v.gameId === gameId && v.roomId ? { roomId: v.roomId, guide: !!v.guide } : null;
  } catch {
    return null;
  }
}

/** 引导看过了：刷新页面不再弹 */
export function markShareGuideShown(gameId: string): void {
  const f = sharedFrom(gameId);
  if (!f) return;
  try {
    sessionStorage.setItem(FROM_KEY, JSON.stringify({ gameId, roomId: f.roomId, guide: false }));
  } catch {
    /* 忽略 */
  }
}

export type ShareOutcome = 'navigated' | 'shared' | 'copied' | 'failed';

/**
 * 点“分享这盘”。roomId 为当前所在房间（在棋谱页上再分享时为 null）。
 * 返回结果，调用方据此提示“已复制”等。
 */
export async function shareGame(gameId: string, roomId: string | null, title: string): Promise<ShareOutcome> {
  if (inWeChat() && roomId) {
    try {
      sessionStorage.setItem(FROM_KEY, JSON.stringify({ gameId, roomId, guide: true }));
    } catch {
      /* 存不了也照样跳，只是没有“返回房间” */
    }
    location.href = `/g/${gameId}?from=${roomId}`;
    return 'navigated';
  }
  const url = gameShareUrl(gameId);
  if (!inWeChat() && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text: title, url });
      return 'shared';
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return 'shared'; // 用户自己取消
    }
  }
  return (await copyText(`${title}\n${url}`)) ? 'copied' : 'failed';
}

export const shareToast: Record<ShareOutcome, string> = {
  navigated: '',
  shared: '',
  copied: '链接已复制，去粘贴给朋友吧',
  failed: '复制失败，请长按地址栏复制链接',
};
