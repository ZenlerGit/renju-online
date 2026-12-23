import { badgeState, cancelGameAnalysis, dismissNotice, isStudyKey, jobProgress, useGameAnalysis } from '../engine/gameAnalysis.ts';
import { movesToString } from '@renju/core';
import { go } from '../nav.ts';

/** 房间页收到这个事件就直接打开那盘历史对局，不用整页跳转 */
export const OPEN_GAME_EVENT = 'renju:open-game';

/**
 * 右上角的小标：整盘分析在后台算的时候显示“分析中 40%”（点 × 取消本次分析，保留旧结果），
 * 算完显示“第 X 局分析好了”或“复盘推演的棋谱分析好了”，点了回到那盘。
 * 正在看那一盘时不显示。
 */
export function AnalysisBadge() {
  useGameAnalysis();
  const s = badgeState();
  if (!s) return null;
  const { job, done } = s;
  const study = isStudyKey(job.gameId);
  const open = () => {
    dismissNotice();
    if (study) {
      const code = movesToString(job.moves).replace(/[^a-o0-9]/gi, '');
      go(`/study?code=${encodeURIComponent(code)}&rule=${job.rule}&analyze=1`);
      return;
    }
    const here = new RegExp(`^/r/${job.roomId}/?$`).test(location.pathname);
    if (here) window.dispatchEvent(new CustomEvent(OPEN_GAME_EVENT, { detail: job.gameId }));
    else location.href = `/r/${job.roomId}?g=${encodeURIComponent(job.gameId)}`;
  };
  return (
    <div class="ab" role="status" aria-live="polite">
      <button class="ab-main" onClick={open}>
        {done ? (study ? '复盘推演的棋谱分析好了，点这里查看' : `第 ${job.number} 局分析好了，点这里查看`) : `分析中 ${Math.round(jobProgress(job) * 100)}%`}
      </button>
      {done ? (
        <button class="ab-x" aria-label="关掉提示" onClick={dismissNotice}>
          ✕
        </button>
      ) : (
        <button
          class="ab-x"
          aria-label="取消本次整盘分析（保留旧结果）"
          title="取消本次分析，保留上一次结果"
          onClick={() => cancelGameAnalysis(job.gameId)}
        >
          ✕
        </button>
      )}
    </div>
  );
}
