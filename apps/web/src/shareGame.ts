import { copyText, inWeChat } from './components/Invite.tsx';
import { track } from './track.ts';

/**
 * 分享一盘棋：链接是 /r/<房间号>?g=<对局id>，打开就是那个房间、直接弹出这局的历史对局。
 * 点链接进来的人按观众进，不自动入座。
 *
 * 微信里网页调不起分享，只能点右上角 ···，而 iPhone 微信转发的是“最初打开的网址”，
 * 所以在微信里点“分享”要整页打开这个链接，到了再提示点 ···。
 */
export const gamePath = (roomId: string, gameId: string) => `/r/${roomId}?g=${gameId}`;

const GUIDE_KEY = 'renju.share.guide';
const firstUrl = location.pathname + location.search;

/** 微信里点了分享、整页打开后：这一局要不要弹“点右上角 ···”的提示（取一次就清掉） */
export function takeShareGuide(gameId: string): boolean {
  try {
    if (sessionStorage.getItem(GUIDE_KEY) !== gameId) return false;
    sessionStorage.removeItem(GUIDE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** navigated：整页跳走了；guide：已经是这个网址，提示点 ··· 就行 */
export type ShareOutcome = 'navigated' | 'guide' | 'shared' | 'copied' | 'failed';

export async function shareGame(roomId: string, gameId: string, title: string): Promise<ShareOutcome> {
  track('share');
  const path = gamePath(roomId, gameId);
  if (inWeChat()) {
    try {
      sessionStorage.setItem(GUIDE_KEY, gameId);
    } catch {
      /* 存不了也照样跳，只是没有提示 */
    }
    if (path === firstUrl) return 'guide';
    location.href = path;
    return 'navigated';
  }
  const url = location.origin + path;
  if (typeof navigator.share === 'function') {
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
  guide: '',
  shared: '',
  copied: '链接已复制，去粘贴给朋友吧',
  failed: '复制失败，请长按地址栏复制链接',
};
