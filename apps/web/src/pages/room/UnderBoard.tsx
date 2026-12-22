import { FORCED_TEXT, FORCED_TEXT_OTHER } from '@renju/core';
import { markGuideSeen } from '../../components/Guide.tsx';
import { RoomActionButton } from '../../components/room/RoomChrome.tsx';
import { useRoom } from './context.ts';

/** 棋盘下：操作栏、开局操作、强制着法、托管提示、第一次落子提示 */
export function UnderBoard() {
  const { room, preview, oneTap, setConfirmStopAi, tapTip, setTapTip, send, game, playing, turn, myTurn, isHost, opening, mySeat, review, forced, myAuto, free, freeLive, nextFree, isAllBotGame, tip, resolveRuntime, underActions } = useRoom();
  return (
    <>
      {/* 棋盘下：操作栏、开局操作、强制着法、托管提示、第一次落子提示 */}
      <div class="under-board">
        {playing && isAllBotGame ? (
          isHost ? (
            <div class="ai-ctrl-row" role="group" aria-label="赛博斗蛐蛐控制">
              <button
                type="button"
                class="ai-ctrl-btn"
                disabled={!room.aiPaused || !game?.moves.length}
                onClick={() => send({ t: 'aiControl', op: 'back' })}
              >
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M9.5 1.5L2.5 6l7 4.5z" /></svg>
                <span>后退</span>
              </button>
              <button
                type="button"
                class="ai-ctrl-btn primary"
                onClick={() => send({ t: 'aiControl', op: room.aiPaused ? 'resume' : 'pause' })}
              >
                {room.aiPaused ? '继续' : '暂停'}
              </button>
              <button
                type="button"
                class="ai-ctrl-btn danger"
                onClick={() => setConfirmStopAi(true)}
              >
                停止
              </button>
              <button
                type="button"
                class="ai-ctrl-btn"
                disabled={!room.aiPaused || !room.aiCanForward}
                onClick={() => send({ t: 'aiControl', op: 'forward' })}
              >
                <span>前进</span>
                <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 1.5L9.5 6l-7 4.5z" /></svg>
              </button>
            </div>
          ) : (
            <div class="ai-ctrl-tip">
              {room.aiPaused ? '赛博斗蛐蛐已暂停 · 仅房主可操作' : '赛博斗蛐蛐进行中 · 仅房主可操作'}
            </div>
          )
        ) : !playing && review ? (
          <div class="review-nav-row">
            <button
              type="button"
              class="review-arrow-btn"
              aria-label="后退一手"
              disabled={!mySeat || !free?.moves.length}
              onClick={() => mySeat && free && freeLive && free.moves.length > 0 && send({ t: 'free', op: { op: 'back' }, rev: free.rev })}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
            </button>
            <span class="grow" />
            <button
              type="button"
              class="review-arrow-btn"
              aria-label="前进一手"
              disabled={!mySeat || !nextFree}
              onClick={() => mySeat && free && freeLive && nextFree && send({ t: 'free', op: { op: 'play', x: nextFree.x, y: nextFree.y }, rev: free.rev })}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        ) : underActions.length ? (
          <div class="under-actions">
            {underActions.map((item, i) => (
              <RoomActionButton key={`${item.id}${i}`} item={item} slot="under" rt={resolveRuntime(item.id)} />
            ))}
          </div>
        ) : null}
        {playing && forced && !preview ? (
          <div class="small" style={{ color: '#1f7a45', fontWeight: 700 }}>
            {myTurn ? FORCED_TEXT[forced.reason] : `强制着法：${turn!.stone === 'black' ? '黑' : '白'}方${FORCED_TEXT_OTHER[forced.reason]}`}（绿圈是能下的点）
          </div>
        ) : null}
        {null}
        {myAuto ? (
          <div class="card row auto-bar" role="status">
            <span class="grow">
              <b>托管中</b> · 机器人正在替你下棋
              <span class="small muted" style={{ display: 'block' }}>悔棋、和棋还是由你和队友决定</span>
            </span>
            <button class="btn btn-primary btn-sm" style={{ minHeight: '40px' }} onClick={() => send({ t: 'auto', on: false })}>
              取消托管
            </button>
          </div>
        ) : null}
        {myTurn && tapTip && !opening && !oneTap ? (
          <div class="tap-tip" role="note">
            点一下出现圆圈，<b>再点同一处</b>才落子；点别处可以换位置。设置里开「单机落子」可以点一下直接下。
            <div class="row" style={{ justifyContent: 'flex-end', marginTop: '6px' }}>
              <button
                onClick={() => {
                  markGuideSeen('tap');
                  setTapTip(false);
                }}
              >
                知道了
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
