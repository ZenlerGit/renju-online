import { homePagePath, type HomeLink } from '@renju/core';
import { go } from './nav.ts';
import { markHomeSeen } from './homeSeen.ts';
import { track } from './track.ts';

/** 点了首页的一条（轮播、快捷入口、资讯）：记下点过、记日志，再按后台配的去处跳 */
export function openHomeLink(link: HomeLink, from: { slot: 'carousel' | 'quick' | 'news'; id: string }): void {
  markHomeSeen(from.id);
  track('home_click', from);
  if (link.kind === 'url') {
    window.open(link.url, '_blank', 'noopener');
    return;
  }
  const to = link.kind === 'news' ? `/news/${link.id}` : link.kind === 'path' ? link.path : homePagePath(link);
  // 进房间用整页打开
  if (to.startsWith('/r/')) location.href = to;
  else go(to);
}
