import { AvatarCircle } from '../../components/Profile.tsx';
import { ROOM_ACTIONS, itemLabelOf } from '../../components/room/roomLayout.ts';
import { actionIcon } from '../../components/room/RoomChrome.tsx';
import { useRoom } from './context.ts';

/** 观战条、底栏、简易模式「⋯」菜单、弹幕 */
export function RoomBar() {
  const { simple, me, s, room, chat, unread, guideOn, openChat, playing, isHost, mySeat, barPanel, setBarPanel, barRef, specOpen, specRef, toggleSpec, danmaku, openMember, closePanels, icon, IC, slots, actionAvail, resolveRuntime } = useRoom();
  return (
    <>
      {/* 观战条：悬浮在底栏上方，点开原地展开成观战席 */}
      {specOpen ? <div class="drawer-catch clear" onClick={() => toggleSpec(false)} /> : null}
      <div class={`spec-float glass${specOpen ? ' open' : ''}${specOpen ? '' : ' s-hide'}`} ref={specRef}>
        {specOpen ? (
          <div class="spec-float-body" role="region" aria-label="观战席">
            <div class="spec-grid">
              {room.spectators.length === 0 ? <span class="small muted">暂时没有观众</span> : null}
              {room.spectators.map((sp) => (
                <button
                  key={sp.userId}
                  class={`spec-card${sp.online ? '' : ' offline'}`}
                  aria-label={`${sp.nickname}${sp.userId === room.hostId ? '，房主' : ''}${sp.online ? '' : '，离线'}`}
                  onClick={() => {
                    toggleSpec(false);
                    openMember(sp);
                  }}
                >
                  <span class="spec-avatar">
                    <AvatarCircle avatar={sp.avatar} name={sp.nickname} size={36} color="#8a7f6c" />
                    {sp.userId === room.hostId ? <span class="spec-tag">主</span> : null}
                  </span>
                  <span class="spec-name">{sp.nickname}</span>
                  {room.muted.includes(sp.userId) || !sp.online ? <span class="spec-state">{!sp.online ? '离线' : '禁言'}</span> : null}
                </button>
              ))}
            </div>
            <span class="tiny muted">点观众可以扔道具、屏蔽{isHost ? '、转让房主、禁言、请出房间' : ''}</span>
          </div>
        ) : null}
        <button data-spec-btn class="watch-pill" onClick={() => toggleSpec(!specOpen)} aria-expanded={specOpen} aria-label={`观战 ${room.spectators.length} 人，点开查看`}>
          {icon(IC.eye)}观战 {room.spectators.length}
          {room.spectators.length ? (
            <span class="watch-avs" aria-hidden="true">
              {room.spectators.slice(0, 5).map((sp) => (
                <AvatarCircle key={sp.userId} avatar={sp.avatar} name={sp.nickname} size={18} color="#8a7f6c" />
              ))}
            </span>
          ) : null}
          {specOpen ? <span class="watch-x" aria-hidden="true">收起</span> : null}
        </button>
      </div>

      {/* 底栏：按布局顺序从左往右放，放不下的收进「更多」 */}
      {barPanel !== 'none' ? <div class="drawer-catch clear" onClick={closePanels} /> : null}
      {barPanel === 'more' && simple ? (
        <div class="pop s-more" role="menu" aria-label="更多">
          {(playing && mySeat ? (['undo', 'draw', 'resign', 'hist'] as const) : (['hist'] as const)).map((k) => {
            const rt = resolveRuntime(k);
            return (
              <button key={k} class={`pop-item${k === 'resign' ? ' danger' : ''}`} role="menuitem" disabled={rt.disabled} onClick={(e) => rt.onClick(e)}>
                {rt.label ?? { undo: '悔棋', draw: '求和', resign: '认输', hist: '历史对局' }[k]}
              </button>
            );
          })}
        </div>
      ) : null}
      {/* 底栏：几个悬浮按钮。简易模式是聊天、观战 N 和「⋯」；完整模式按后台布局（默认聊天、历史对局），最后是观战 N */}
      <div class="room-bar s-bar" ref={barRef}>
        {simple ? (
          <button class="s-pill" onClick={() => (closePanels(), openChat())} data-guide="chat">
            {icon(IC.chat)}聊天{unread ? <i class="s-dot" aria-label={`${unread} 条新消息`} /> : null}
          </button>
        ) : (
          slots.bar
            .filter((item) => item.id !== 'gap' && actionAvail(item.id))
            .map((item) => {
              const rt = resolveRuntime(item.id);
              return (
                <button key={item.id} class={`s-pill${rt.active ? ' on' : ''}`} disabled={rt.disabled} onClick={(e) => rt.onClick(e)} data-guide={ROOM_ACTIONS[item.id].guide ?? (item.id === 'hist' ? 'history' : item.id)}>
                  {actionIcon(item.id)}
                  {rt.label ?? itemLabelOf(item)}
                  {rt.unread ? <i class="s-dot" aria-label={`${rt.unread} 条新消息`} /> : null}
                </button>
              );
            })
        )}
        <button class={`s-pill${specOpen ? ' on' : ''}`} onClick={() => (closePanels(), toggleSpec(!specOpen))} aria-expanded={specOpen}>
          {icon(IC.eye)}观战 {room.spectators.length}
        </button>
        {simple ? (
          <>
            <span class="grow" />
            <button class={`s-pill s-dots${barPanel === 'more' ? ' on' : ''}`} aria-label="更多" aria-expanded={barPanel === 'more'} data-guide="more" onClick={() => setBarPanel(barPanel === 'more' ? 'none' : 'more')}>
              {icon(IC.more)}
            </button>
          </>
        ) : null}
      </div>

      {/* 弹幕：不在座位上的人（观众）说的话从右往左飘过 */}
      {danmaku.length ? (
        <div class="danmaku-layer" aria-hidden="true" style={guideOn ? { zIndex: 210 } : undefined}>
          {danmaku.map((m) => (
            <span key={m.id} class="danmaku" style={{ top: `${(m.id % 3) * 32}px` }}>
              <b>{m.userId === me ? `${m.nickname}（我）` : m.nickname}</b>：{m.text}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}
