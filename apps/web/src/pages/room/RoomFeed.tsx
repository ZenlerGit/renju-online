import { useRoom } from './context.ts';

/** 最新几条消息；点开聊天 */
export function RoomFeed() {
  const { me, room, unread, openChat, chatSilenced, latest3, msgColor } = useRoom();
  return (
    <>
      {/* 最新几条消息（系统消息最多一行，最新的在上面）；点开聊天 */}
      <div class="room-feed">
        <button class="feed-lines" onClick={openChat} aria-label={unread ? `聊天，${unread} 条新消息，点开查看` : '打开聊天'}>
          {chatSilenced ? (
            <span class="feed-line sys">对局中房主关闭了棋手聊天，结束后可以看到</span>
          ) : latest3.length === 0 ? (
            <span class="feed-line sys">还没有消息，点这里打个招呼</span>
          ) : (
            latest3.map((m) => (
              <span key={m.id} class={`feed-line${m.userId === null ? ' sys' : ''}`}>
                {m.userId === null ? null : <b style={{ color: msgColor(m.userId) }}>{m.userId === me ? `${m.nickname}（我）` : m.nickname}：</b>}
                {m.text}
              </span>
            ))
          )}
        </button>
      </div>
    </>
  );
}
