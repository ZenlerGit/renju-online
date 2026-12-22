import { RoomCtx } from './context.ts';
import { useRoomView } from './useRoomView.tsx';
import type { RoomBase } from './useRoomBase.tsx';
import { RoomTop } from './RoomTop.tsx';
import { TopSeats } from './TopSeats.tsx';
import { BoardStage } from './BoardStage.tsx';
import { UnderBoard } from './UnderBoard.tsx';
import { RoomFeed } from './RoomFeed.tsx';
import { RoomBar } from './RoomBar.tsx';
import { RoomDialogs } from './RoomDialogs.tsx';
import { MemberMenu } from './MemberMenu.tsx';
import { AskDialogs } from './AskDialogs.tsx';
import { GameEndLayer } from './GameEndLayer.tsx';

/** 房间页（房间已经到了）：算好的东西放进 RoomCtx，各块自己取 */
export function RoomBody({ b }: { b: RoomBase }) {
  const m = useRoomView(b);
  const { simple, toast, playing, pageRef, endRef, where, cyberMode, tip, simpleRow, bottomTeam } = m;
  return (
    <RoomCtx.Provider value={m}>
    <div class={`page room-page${cyberMode ? ' cyber-mode' : ''}${simple ? ' simple-mode' : ''}`} ref={pageRef}>
      <RoomTop />
      <TopSeats />
      <BoardStage />
      <UnderBoard />
      {simple ? simpleRow(bottomTeam, true) : null}
      {tip && (where === 'top' || playing) && !simple ? <p class="room-tip small muted">{tip}</p> : null}
      <RoomFeed />
      <div ref={endRef} />
      <RoomBar />
      <RoomDialogs />
      <MemberMenu />
      <AskDialogs />
      <GameEndLayer />
      {toast ? <div class="toast">{toast}</div> : null}
    </div>
    </RoomCtx.Provider>
  );
}
