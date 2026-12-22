import { HistoryDialog } from '../components/HistoryDialog.tsx';
import { Presence } from '../components/Presence.tsx';
import { RoomHistory } from '../components/RoomHistory.tsx';
import { useRoomBase } from './room/useRoomBase.tsx';
import { RoomBody } from './room/RoomBody.tsx';

export function RoomPage({ roomId }: { roomId: string }) {
  const b = useRoomBase(roomId);
  const { room, conn, fatal, showHistory, historyOpen, setHistoryOpen, historyGame, openHistory } = b;
  if (fatal) {
    return (
      <div class="page" style={{ alignItems: 'center', padding: '0 24px 24px', gap: '16px', textAlign: 'center' }}>
        <div class="topbar" style={{ alignSelf: 'stretch' }}>
          <a class="btn btn-sm" href="/">‹ 首页</a>
        </div>
        <h1 style={{ margin: '24px 0 0', fontSize: '22px' }}>{fatal}</h1>
        <span class="muted">房间 {roomId}</span>
        {showHistory ? <RoomHistory roomId={roomId} onOpen={(id) => openHistory(id)} /> : null}
        <a class="btn btn-primary" href="/">
          回到首页，新开一局
        </a>
        <Presence show={historyOpen}>{() => <HistoryDialog roomId={roomId} gameId={historyGame} alive={false} onClose={() => setHistoryOpen(false)} />}</Presence>
      </div>
    );
  }

  if (!room) {
    return (
      <div class="page" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <span class="muted">{conn === 'reconnecting' ? '连接中断，正在重连…' : '正在进入房间…'}</span>
      </div>
    );
  }

  return <RoomBody b={b} />;
}
