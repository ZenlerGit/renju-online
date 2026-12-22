import { Presence } from '../../components/Presence.tsx';
import { PROP_KINDS } from '../../props/play.ts';
import { unlockPropSound } from '../../props/sound.ts';
import { popStyle } from './Sheets.tsx';
import { useRoom } from './context.ts';

/** 点别人头像弹出的成员菜单：扔道具、屏蔽、请下座位、转让房主 */
export function MemberMenu() {
  const { me, room, blockedIds, toggleBlock, sheet, setSheet, memberTarget, memberAnchor, propsOpen, setPropsOpen, send, playing, isHost, propsOn, away, secText, targetInGame, targetSeat, targetTeam, targetReplaceable, onlineSpectators, canManage, icon } = useRoom();
  return (
    <>
      <Presence show={!!(sheet === 'member' && memberTarget)}>{() => memberTarget && (
        <div class="overlay pop-catch" onClick={() => setSheet('none')}>
          <div class="pop" style={popStyle(memberAnchor)} onClick={(e) => e.stopPropagation()} role="menu" aria-label={memberTarget.nickname}>
            <span class="pop-title">{memberTarget.nickname}</span>
            {memberTarget.userId !== me && propsOn ? (
              <>
                <button class={`pop-item${propsOpen ? ' on' : ''}`} aria-expanded={propsOpen} onClick={() => setPropsOpen(!propsOpen)}>
                  <span>扔道具</span>
                  <span class="pop-peek" aria-hidden="true">{propsOpen ? '▴' : '🌹🥚🐧'}</span>
                </button>
                <div class={`pop-fold${propsOpen ? ' open' : ''}`}>
                  <div class="pop-fold-inner">
                    <div class="prop-grid" role="group" aria-label={`扔给 ${memberTarget.nickname}`}>
                      {PROP_KINDS.map((p) => (
                        <button
                          key={p.k}
                          class="prop-pick"
                          tabIndex={propsOpen ? 0 : -1}
                          aria-label={p.name}
                          onClick={() => {
                            unlockPropSound();
                            send({ t: 'prop', to: memberTarget.userId, kind: p.k });
                            setSheet('none');
                          }}
                        >
                          <span class="prop-icon" aria-hidden="true">{p.icon}</span>
                          <span class="prop-name">{p.name.replace(/^扔/, '')}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            ) : null}
            {memberTarget.userId !== me && !targetSeat?.bot ? (
              <button class="pop-item" onClick={() => (toggleBlock({ userId: memberTarget.userId, nickname: memberTarget.nickname }), setSheet('none'))}>
                {blockedIds.has(memberTarget.userId) ? '取消屏蔽' : '屏蔽 TA'}
              </button>
            ) : null}
            {isHost && !targetSeat?.bot ? (
              <button class="pop-item" onClick={() => (send({ t: 'transferHost', userId: memberTarget.userId }), setSheet('none'))}>
                转让房主
              </button>
            ) : null}
            {!targetSeat?.bot && targetSeat && !playing && targetTeam !== null && canManage(targetTeam) ? (
              <button class="pop-item" onClick={() => (send({ t: 'unseat', userId: memberTarget.userId }), setSheet('none'))}>
                请下座位
              </button>
            ) : null}
            {isHost && !targetSeat?.bot ? (
              <button class="pop-item" onClick={() => (send({ t: 'mute', userId: memberTarget.userId, muted: !room.muted.includes(memberTarget.userId) }), setSheet('none'))}>
                {room.muted.includes(memberTarget.userId) ? '解除禁言' : '禁言'}
              </button>
            ) : null}
            {targetSeat?.bot ? null : isHost && targetInGame ? (
              targetReplaceable ? (
                <>
                  <span class="pop-note">掉线超过 {secText(away.autoSeconds)}，选人接替：</span>
                  {onlineSpectators.length === 0 ? <span class="pop-note">现在没有在线的观众</span> : null}
                  {onlineSpectators.map((sp) => (
                    <button key={sp.userId} class="pop-item" onClick={() => (send({ t: 'substitute', userId: memberTarget.userId, by: sp.userId }), setSheet('none'))}>
                      由 {sp.userId === me ? '我' : sp.nickname} 接替
                    </button>
                  ))}
                </>
              ) : null
            ) : isHost ? (
              <button class="pop-item danger" onClick={() => (send({ t: 'kick', userId: memberTarget.userId }), setSheet('none'))}>
                请出房间
              </button>
            ) : null}
          </div>
        </div>
      )}</Presence>
    </>
  );
}
