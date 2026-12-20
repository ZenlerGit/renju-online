import { badgeState, dismissNotice, jobProgress, useGameAnalysis } from '../engine/gameAnalysis.ts';

/** 房间页收到这个事件就直接打开那盘历史对局，不用整页跳转 */
export const OPEN_GAME_EVENT = 'renju:open-game';

/**
 * 右上角的小标：整盘分析在后台算的时候显示“分析中 40%”，算完显示“第 X 局分析好了”，点了回到那盘。
 * 正在看那一盘时不显示。
 */
export function AnalysisBadge() {
  useGameAnalysis();
  const s = badgeState();
  if (!s) return null;
  const { job, done } = s;
  const open = () => {
    dismissNotice();
    const here = new RegExp(`^/r/${job.roomId}/?$`).test(location.pathname);
    if (here) window.dispatchEvent(new CustomEvent(OPEN_GAME_EVENT, { detail: job.gameId }));
    else location.href = `/r/${job.roomId}?g=${encodeURIComponent(job.gameId)}`;
  };
  return (
    <div class="ab" role="status" aria-live="polite">
      <button class="ab-main" onClick={open}>
        {done ? `第 ${job.number} 局分析好了，点这里查看` : `分析中 ${Math.round(jobProgress(job) * 100)}%`}
      </button>
      {done ? (
        <button class="ab-x" aria-label="关掉提示" onClick={dismissNotice}>
          ✕
        </button>
      ) : null}
    </div>
  );
}
