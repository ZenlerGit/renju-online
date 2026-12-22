import { SeatAvatar, countdownStyle } from '../../components/room/RoomChrome.tsx';
import { fmt } from './helpers.tsx';
import { useRoom } from './context.ts';

/** 上方座位：完整模式两队一排，简易模式是对手那一排 */
export function TopSeats() {
  const { simple, me, room, setSheet, setBotTeam, setBotSeat, setBotAnchor, send, game, playing, turn, myTurn, turnAck, setTurnAck, sayOf, bankLeft, stepLeft, away, awayLeft, sideOf, teamName, canManage, tapSeat, seatNeed, oneRow, denseTeam, icon, IC, openingLayout, simpleRow, topTeam } = useRoom();
  return (
    <>
      {/* 座位永远单排固定高度（1v1～4v4 不跳动棋盘）；人多时紧凑显示。简易模式是上下两排四角 */}
      {simple ? simpleRow(topTeam, false) : <div class={`seat-strip one${denseTeam ? ' dense' : ''}`} data-guide="teams">
        {([0, 1] as const).map((t) => {
          const active = playing && turn?.team === t;
          const black = playing && game ? game.colors[t] === 'black' : null;
          // 队伍框按执子定深浅：执黑（先手，交换后随执子对调）深色、棋子黑；执白浅色、棋子白。等待阶段按先手定
          const dark = playing && game ? game.colors[t] === 'black' : room.config.firstTeam === t;
          const last10 = active && stepLeft <= 10_000;
          const labelName = teamName(t);
          const sideTitle = labelName && labelName !== sideOf(t) ? `${sideOf(t)}(${labelName})` : sideOf(t);
          return (
            <div
              key={`team${t}`}
              class={`tbox glass t${t} ${dark ? 'fr-dark' : 'fr-light'}${active ? ' active' : ''}${active && myTurn && !turnAck && (game?.roster[t].length ?? 0) > 1 ? ' turn-pulse' : ''}`}
              style={{ ['--pulse' as string]: dark ? '#3a4049' : '#c9b58c', ...(oneRow ? { flex: `${seatNeed(room.seats[t].length)} 1 0` } : null) }}
              onClick={active ? () => setTurnAck(true) : undefined}
            >
              <div class="tb-top">
                <span class="tb-n">
                  {black !== null ? <i class={`tb-dot ${black ? 'bk' : 'wh'}`} aria-hidden="true" /> : <i class={`tb-dot ${dark ? 'bk' : 'wh'}`} aria-hidden="true" />}
                  <b>{sideTitle}</b>
                </span>
                {playing && game ? (
                  <span class="tb-clock num" aria-label="剩余局时" style={bankLeft(t) < 30_000 ? { color: '#e03131' } : undefined}>{fmt(bankLeft(t))}</span>
                ) : (
                  <span class="tb-sub">{room.config.firstTeam === t ? '先手' : '后手'}</span>
                )}
              </div>
              <span class="tb-seats">
                {room.seats[t].map((st, i) => {
                  const seatActive = active && turn?.seat === i;
                  return (
                    <SeatAvatar
                      key={i}
                      seat={st}
                      team={t}
                      index={i}
                      stone={dark ? 'black' : 'white'}
                      mine={st?.userId === me}
                      host={!!st && st.userId === room.hostId}
                      captain={i === 0 && !!st && !st.bot}
                      playing={playing}
                      active={seatActive}
                      stepText={seatActive && game?.config.clock.moveSeconds ? fmt(stepLeft) : undefined}
                      last10={seatActive && last10}
                      say={st ? sayOf(st.userId) : undefined}
                      away={awayLeft(st, t)}
                      canRemove={!playing && !!st?.bot && canManage(t)}
                      onRemove={() => send({ t: 'removeBot', team: t, seat: i })}
                      onTap={() => tapSeat(t, i)}
                    />
                  );
                })}
              </span>
              {/* 最后 10 秒：大号红字读秒放在行动方队伍框上，不挡棋盘；位置/大小可在 /debug/room 调 */}
              {playing && active && stepLeft > 0 && last10 ? (
                <span key={Math.ceil(stepLeft / 1000)} class="tb-last10 num" aria-hidden="true" style={countdownStyle(openingLayout.countdown)}>
                  {Math.ceil(stepLeft / 1000)}
                </span>
              ) : null}
              {canManage(t) ? (
                <button
                  class="tb-ai"
                  style={openingLayout.aiBtn ? { top: `${openingLayout.aiBtn.y}%`, right: `${100 - openingLayout.aiBtn.x}%`, transform: `scale(${openingLayout.aiBtn.scale})`, transformOrigin: 'right top' } : undefined}
                  aria-label={`给${sideOf(t)}加机器人`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setBotTeam(t);
                    setBotSeat(null);
                    setBotAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                    setSheet('addBot');
                  }}
                >
                  {icon(IC.bot)}添加AI机器人
                </button>
              ) : null}
            </div>
          );
        })}
      </div>}
    </>
  );
}
