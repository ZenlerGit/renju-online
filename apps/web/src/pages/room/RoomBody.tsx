import { toCoord, BOT_LEVELS, BOT_LEVEL_NAMES, ROOM_NAME_MAX, botLevelsForRule } from '@renju/core';
import { getAvatar, getNickname } from '../../identity.ts';
import { FORBIDDEN_NAMES, FORCED_TEXT, FORCED_TEXT_OTHER } from '@renju/core';
import { Board } from '../../components/Board.tsx';
import { OpeningBadge } from '../../components/OpeningBadge.tsx';
import { botLevelOf } from '@renju/core';
import { HistoryDialog } from '../../components/HistoryDialog.tsx';
import { SimpleHistory } from '../../components/room/SimpleHistory.tsx';
import { NickDialog } from '../../components/NicknameGate.tsx';
import { Presence } from '../../components/Presence.tsx';
import { AvatarCircle } from '../../components/Profile.tsx';
import { PROP_KINDS } from '../../props/play.ts';
import { unlockPropSound } from '../../props/sound.ts';
import { ResultFx } from '../../components/ResultFx.tsx';
import { GameEnd } from '../../components/room/GameEnd.tsx';
import { GearIcon, SettingsMenu } from '../../components/Settings.tsx';
import { ChatPanel } from '../../components/Chat.tsx';
import { InviteDialog } from '../../components/Invite.tsx';
import { Guide, markGuideSeen } from '../../components/Guide.tsx';
import { RuleHelpButton } from '../../components/RuleHelp.tsx';
import { ROOM_ACTIONS, itemLabelOf } from '../../components/room/roomLayout.ts';
import { SimpleRulesSheet } from '../../components/room/SimpleRules.tsx';
import { RoomActionButton, SeatAvatar, actionIcon, countdownStyle } from '../../components/room/RoomChrome.tsx';
import { REQUEST_NAMES, fmt, winLineOf, resultText } from './helpers.tsx';
import { SettingsSheet, CloseWarning, popStyle } from './Sheets.tsx';
import { useRoomView } from './useRoomView.tsx';
import type { RoomBase } from './useRoomBase.tsx';

/** 房间页（房间已经到了） */
export function RoomBody({ b }: { b: RoomBase }) {
  const { roomId, site, simple, me, s, room, conn, named, setNamed, toast, preview, setPreview, showNumbers, showCoords, hintsOn, oneTap, blocked, blockedIds, toggleBlock, sheet, setSheet, botTeam, setBotTeam, botSeat, setBotSeat, botAnchor, setBotAnchor, pendingCyberBot, setPendingCyberBot, confirmStopAi, setConfirmStopAi, historyOpen, setHistoryOpen, historyGame, openHistory, memberTarget, memberAnchor, propsOpen, setPropsOpen, chat, chatOpen, setChatOpen, unread, guideOn, setGuideOn, tapTip, setTapTip, leaveAsk, setLeaveAsk, exitAsk, setExitAsk, prefsAnchor, setPrefsAnchor, resultFor, setResultFor, fxFor, setFxFor, flash, send, openChat, closeChat, game, playing, turn, myTurn, isHost, request, opening, mySeat, turnAck, setTurnAck, review, setReview, ruleDragX, setRuleDragX, ruleSwipe, ruleTip, setRuleTip, barPanel, setBarPanel, setBannerOff, ruleEl, barRef, pageRef, stageRef, endRef, specOpen, specRef, toggleSpec, renameText, setRenameText, stones, openingLabel, blackForbidden, forced, previewForbidden, allSeats, myReady, shownConfig, nameOf, visibleChat, sayOf, danmaku, propsOn, emotesOn, bankLeft, stepLeft, away, secText, awayLeft, myAuto, chatMode, chatRole, targetInGame, targetSeat, targetTeam, targetReplaceable, onlineSpectators, iAnswer, requestLeft, resignMates, sideOf, teamName, gameTeamName, free, canFree, freeLive, freeRule, freeMarks, freeAtEnd, endedHere, endMood, canManage, hostName, chatSilenced, latest3, msgColor, openMember, tapSeat, vote, voteLeft, voteKey, iVote, hostBanner, where, ruleName, ruleKv, voteSummary, nextFree, closePanels, seatNeed, oneRow, denseTeam, leaveRoom, soloInGame, roomTitle, isAllBotSeated, isAllBotGame, cyberMode, guideSteps, startLeft, tip, icon, IC, ruleCard, simpleCard, openingLayout, slots, reviewOpeningLabel, actionAvail, resolveRuntime, ruleLeftActions, ruleRightActions, cardActions, underActions, simpleRow, bottomTeam, topTeam } = useRoomView(b);
  return (
    <div class={`page room-page${cyberMode ? ' cyber-mode' : ''}${simple ? ' simple-mode' : ''}`} ref={pageRef}>
      {/* 顶部悬浮信息栏：返回、房间名、房间号、（收起时的）规则胶囊、分享、设置。设置全房间只有这一处 */}
      <header class="room-island glass">
        <a
          class="ri-icon plain"
          href="/?lobby=1"
          aria-label="返回房间列表"
          onClick={(e) => {
            // 返回就是离开房间
            e.preventDefault();
            if (playing && mySeat) setExitAsk(true);
            else if (isHost && [...room.seats.flat(), ...room.spectators].some((p) => p && !('bot' in p && p.bot) && p.userId !== me)) setLeaveAsk(true);
            else leaveRoom();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </a>
        <span class="ri-title">
          {isHost ? (
            <button class="ri-name" aria-label={`房间名：${roomTitle}，点一下改名`} onClick={() => (setRenameText(room.config.name ?? ''), setSheet('rename'))}>
              <b>{roomTitle}</b>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>
            </button>
          ) : (
            <b>{roomTitle}</b>
          )}
          <span class="num">房间号 {room.id}{conn !== 'open' ? ' · 重连中…' : ''}</span>
        </span>
        <span class="grow" />
        {where === 'top' ? (
          <button
            class={`ri-chip${review ? '' : ' q'}`}
            ref={(el) => void (el && (ruleEl.current = el))}
            aria-label={review ? `规则：${ruleName(shownConfig)}` : `本局规则：${ruleName(shownConfig)}，点开看详情`}
            aria-expanded={review ? undefined : ruleTip}
            onClick={() => !review && setRuleTip(!ruleTip)}
            data-guide="status"
          >
            <span class="ri-chip-t">{ruleName(shownConfig)}</span>
            {review ? null : <i aria-hidden="true">?</i>}
          </button>
        ) : null}
        {simple ? (
          <button class="s-invite" onClick={() => setSheet('invite')} data-guide="share">
            邀请好友
          </button>
        ) : (
          <button class="ri-icon" aria-label="分享" onClick={() => setSheet('invite')} data-guide="share">
            {icon(IC.share)}
          </button>
        )}
        <button
          class={`ri-icon${prefsAnchor ? ' on' : ''}`}
          aria-label="设置"
          aria-haspopup="menu"
          aria-expanded={!!prefsAnchor}
          data-guide="settings"
          onClick={(e) => setPrefsAnchor(prefsAnchor ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())}
        >
          <GearIcon />
        </button>
      </header>

      {cyberMode ? (
        <div class="cyber-mode-banner" role="status" aria-label="赛博斗蛐蛐模式">
          <span class="cyber-dot" aria-hidden="true" />
          <span>赛博斗蛐蛐模式</span>
          <span class="cyber-tag">AI vs AI</span>
        </div>
      ) : null}

      <SettingsMenu
        anchor={prefsAnchor}
        onClose={() => setPrefsAnchor(null)}
        blocked={blocked}
        onUnblock={toggleBlock}
        room={{ config: room.config, isHost, onRoomSwitch: (k, on) => send({ t: 'config', patch: { [k]: on } }) }}
      />
      {/* 顶栏规则胶囊的详情（对局中、看结果时） */}
      {ruleTip && where === 'top' && !review ? (
        <>
          <div class="drawer-catch clear" onClick={() => setRuleTip(false)} />
          <div class="rule-tip" role="dialog" aria-label="本局规则">
            <span class="rc-lb">本局规则</span>
            <b class="rc-nm">{ruleName(shownConfig)}</b>
            {ruleKv(shownConfig)}
            <RuleHelpButton rule={shownConfig.rule} opening={shownConfig.opening} class="rule-tip-help">看规则图解</RuleHelpButton>
          </div>
        </>
      ) : null}
      {/* 房主不在座：有人提议改规则，顶部横幅，可以直接通过或否决；不理也不算拒绝 */}
      {hostBanner && vote ? (
        <div class="vote-banner" role="alert">
          <button class="vb-x" aria-label="先不管" onClick={() => setBannerOff(voteKey)}>×</button>
          <p>
            <b>{nameOf(vote.by)}</b> 提议改为 {ruleName(vote.config)}
            <span>{voteSummary(vote.config)}</span>
          </p>
          <div class="row">
            <button class="btn grow" onClick={() => send({ t: 'vote', accept: false })}>否决</button>
            <button class="btn btn-primary grow" onClick={() => send({ t: 'vote', accept: true })}>直接通过</button>
          </div>
          <s style={{ animationDuration: `${Math.max(0, vote.expiresAt - room.now)}ms` }} />
        </div>
      ) : null}
      <CloseWarning at={room.closeAt ?? null} onAlive={() => send({ t: 'alive' })} />
      {conn !== 'open' ? <div class="banner">连接中断，正在重连。你的座位会保留。</div> : null}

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

      {/* 棋盘：规则卡、倒计时、投票、悔棋求和请求都叠在棋盘上 */}
      <div
        class="board-stage"
        ref={stageRef}
        onPointerDown={(e) => {
          if (playing || where === 'top' || simple) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          const el = e.target as HTMLElement | null;
          if (el?.closest('.rc-btns, .rc-corner, button, a, input, .b-edge-pull')) return;
          ruleSwipe.current = { x: e.clientX, y: e.clientY, active: false, fromReview: review, id: e.pointerId };
        }}
        onPointerMove={(e) => {
          const st = ruleSwipe.current;
          if (!st || st.id !== e.pointerId) return;
          const dx = e.clientX - st.x;
          const dy = e.clientY - st.y;
          if (!st.active) {
            if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
            if (Math.abs(dy) > Math.abs(dx)) {
              ruleSwipe.current = null;
              return;
            }
            if (!st.fromReview && dx < 0) return;
            if (st.fromReview && dx > 0) return;
            st.active = true;
          }
          setRuleDragX(st.fromReview ? Math.min(0, dx) : Math.max(0, dx));
        }}
        onPointerUp={(e) => {
          const st = ruleSwipe.current;
          if (!st || st.id !== e.pointerId) return;
          ruleSwipe.current = null;
          if (!st.active) {
            setRuleDragX(null);
            return;
          }
          const dx = e.clientX - st.x;
          const threshold = Math.max(56, (stageRef.current?.clientWidth ?? 320) * 0.2);
          if (!st.fromReview && dx > threshold) setReview(true);
          else if (st.fromReview && -dx > threshold) setReview(false);
          setRuleDragX(null);
        }}
        onPointerCancel={() => {
          ruleSwipe.current = null;
          setRuleDragX(null);
        }}
      >
        {/* 局后摆棋：「返回准备」放在棋盘上方坐标那一行中间 */}
        {!playing && review ? (
          <button type="button" class="review-return-top" onClick={() => setReview(false)}>
            返回准备
          </button>
        ) : null}
        {playing ? (
          <div class="board-wrap" onPointerDown={() => setTurnAck(true)}>
            {game ? (
              <span class="board-state live">
                <i />
                {opening
                  ? `开局 · ${opening.hint}`
                  : isAllBotGame && room.aiPaused
                    ? `赛博斗蛐蛐 · 已暂停（第 ${game.moves.length} 手）`
                    : `对局中 · 第 ${game.moves.length + 1} 手${turn ? ` · ${myTurn ? '轮到你' : `轮到 ${nameOf(turn.userId)}`}` : ''}`}
              </span>
            ) : null}
            {playing && opening ? opening.panel : null}
            <OpeningBadge
              label={openingLabel}
              moves={stones}
              rule={game?.config.rule}
              layout={openingLayout}
              animate={
                (!!openingLabel && (
                  game?.moves.length === Math.max(openingLabel.pattern.length, 1)
                  || game?.moves.length === 4
                  || game?.moves.length === 5
                ))
                || (!!game?.config.balancedOpening && game.moves.length === game.openingMoves)
              }
            />
            <Board
              stones={stones}
              showNumbers={showNumbers}
              showCoords={showCoords}
              marks={hintsOn && myTurn && !opening ? blackForbidden : undefined}
              allowed={forced?.points}
              ghosts={opening?.ghosts}
              preview={preview && turn && !opening ? { ...preview, stone: turn.stone } : null}
              onPick={
                opening
                  ? opening.onPick
                  : isAllBotGame && room.aiPaused && isHost
                    ? (p) => {
                        if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
                        send({ t: 'aiControl', op: 'play', x: p.x, y: p.y });
                      }
                    : myTurn
                      ? (p) => {
                          if (stones.some((s) => s.x === p.x && s.y === p.y)) return;
                          // 强制着法以外的点不能下
                          if (forced && !forced.points.some((f) => f.x === p.x && f.y === p.y)) return;
                          // 点一下出圈，再点同一个点落子，点别处圈挪过去；开了「单机落子」点一下直接落子。禁手点总要点两下
                          const same = preview && preview.x === p.x && preview.y === p.y;
                          const forbidden = blackForbidden.some((f) => f.x === p.x && f.y === p.y);
                          if ((same || (oneTap && !forbidden)) && !(request && request.kind !== 'resign')) {
                            send({ t: 'move', x: p.x, y: p.y });
                            setPreview(null);
                          } else setPreview(p);
                        }
                      : undefined
              }
            />
          </div>
        ) : free ? (
          <div class={`board-wrap${review && free.gameId && !freeAtEnd ? ' sandbox' : endedHere ? ' ended' : ''}`}>
            {review ? (
              <span class="board-state sandbox">{mySeat ? '摆棋 · 不计入对局' : '看棋盘 · 只能看'}</span>
            ) : endedHere && game && where !== 'card' ? (
              <span class={`board-state ${endMood === 'lose' ? 'lost' : game.result?.kind === 'draw' ? 'drawn' : 'ended'}`}>
                已终局 · {endMood === 'win' ? '我方胜' : endMood === 'lose' ? '我方负' : resultText(game, gameTeamName).title}
              </span>
            ) : null}
            {review ? (
              <OpeningBadge label={reviewOpeningLabel} moves={free.moves} rule={freeRule} layout={openingLayout} />
            ) : null}
            <Board
              winLine={endedHere && game ? winLineOf(game) : undefined}
              badMove={endedHere && game?.result?.kind === 'win' && game.result.reason === 'forbidden' ? game.moves[game.moves.length - 1] : undefined}
              stones={free.moves}
              showNumbers={showNumbers || review}
              showCoords={showCoords}
              altFrom={review && free.kept < free.moves.length ? free.kept : undefined}
              marks={review ? freeMarks : undefined}
              onPick={
                review && canFree
                  ? (p) => {
                      if (!freeLive) return;
                      if (free.moves.some((m) => m.x === p.x && m.y === p.y)) return;
                      send({ t: 'free', op: { op: 'play', x: p.x, y: p.y }, rev: free.rev });
                    }
                  : undefined
              }
            />
          </div>
        ) : null}

        {/* 落子提示：叠在棋盘最下面一行坐标上，不挡棋子，也不让棋盘挪动 */}
        {playing && myTurn && preview && !opening ? (
          <span class={`b-hint${previewForbidden ? ' bad' : ''}`} role="status">
            {previewForbidden ? `${toCoord(preview)} 是禁手（${FORBIDDEN_NAMES[previewForbidden.kind]}），再点一次落下即判负` : request && request.kind !== 'resign' ? '等对方回应请求后才能落子' : `再点一次 ${toCoord(preview)} 落子`}
          </span>
        ) : null}

        {/* 棋盘中间：倒计时、规则卡（左右槽位）、开局前按钮与等待准备提示；支持右滑整体挪动渐隐查看复盘 */}
        {!playing && (where !== 'top' || startLeft !== null) ? (
          <>
            <div
              class={`b-mid${where !== 'top' ? ' swipeable' : ''}${ruleDragX !== null ? ' dragging' : ''}${where === 'under' && ruleDragX === null ? ' swiped-away' : ''}`}
              style={
                ruleDragX !== null
                  ? review
                    ? {
                        transform: `translateX(${Math.max(0, (stageRef.current?.clientWidth ?? 320) * 0.85 + ruleDragX)}px)`,
                        opacity: Math.min(1, Math.max(0, -ruleDragX / ((stageRef.current?.clientWidth ?? 320) * 0.7))),
                      }
                    : {
                        transform: `translateX(${Math.max(0, ruleDragX)}px)`,
                        opacity: Math.max(0, 1 - ruleDragX / ((stageRef.current?.clientWidth ?? 320) * 0.75)),
                      }
                  : undefined
              }
            >
              {startLeft !== null ? (
                <div class="b-count" role="status" aria-live="polite">
                  <b class="num">{startLeft}</b>
                  <span>秒后开局 · 取消准备可打断</span>
                </div>
              ) : null}
              {where !== 'top' ? (
                <>
                  <div
                    class={simple ? 'b-swipe-hint s-hide' : 'b-swipe-hint'}
                    aria-hidden="true"
                    style={(() => {
                      try {
                        const raw = JSON.parse(localStorage.getItem('renju_swipe_hint_style') ?? 'null') as { x?: number; y?: number; scale?: number } | null;
                        if (!raw) return undefined;
                        return {
                          ['--swipe-hint-x' as string]: `${Number.isFinite(raw.x) ? raw.x : 0}px`,
                          ['--swipe-hint-y' as string]: `${Number.isFinite(raw.y) ? raw.y : 0}px`,
                          ['--swipe-hint-scale' as string]: String(Number.isFinite(raw.scale) ? raw.scale : 1),
                        };
                      } catch {
                        return undefined;
                      }
                    })()}
                  >
                    <svg class="swipe-hand-arrow" viewBox="0 0 88 24" fill="none">
                      <path d="M8 17C26 9 50 7 71 9.5L65 3.5L83 11.5L64.5 19L69 13.2C50 11.8 29 13.5 8 17Z" fill="#ffd84d" stroke="#3b2614" stroke-width="2.1" stroke-linejoin="round" />
                      <path d="M22 12.6C35 9.8 49 9.5 63 10.6" stroke="#fff7c2" stroke-width="1.6" stroke-linecap="round" />
                      <path d="M77 3.5l3-2.2M82 6.5l3.5-.5" stroke="#fff" stroke-width="1.7" stroke-linecap="round" />
                    </svg>
                    <span class="swipe-txt">
                      <span class="swipe-go">右滑</span>
                      <span class="swipe-mid">查看棋盘/</span>
                      <em class="swipe-em">摆棋</em>
                    </span>
                  </div>
                  <div class="rcard-wrap">
                    {simple ? simpleCard : ruleCard}
                    {ruleLeftActions.length ? (
                      <div class="rc-corner rc-corner-l">
                        {ruleLeftActions.map((item, i) => (
                          <RoomActionButton key={`${item.id}${i}`} item={item} slot="ruleLeft" rt={resolveRuntime(item.id)} />
                        ))}
                      </div>
                    ) : null}
                    {ruleRightActions.length ? (
                      <div class="rc-corner rc-corner-r">
                        {ruleRightActions.map((item, i) => (
                          <RoomActionButton key={`${item.id}${i}`} item={item} slot="ruleRight" rt={resolveRuntime(item.id)} />
                        ))}
                      </div>
                    ) : null}
                  </div>
                  {!playing && cyberMode ? (
                    isHost ? (
                      <div class="rc-btns">
                        <button
                          class="rc-btn cyber-exit"
                          type="button"
                          onClick={() => send({ t: 'aiControl', op: 'exitCyber' })}
                        >
                          退出赛博斗蛐蛐
                        </button>
                        <button
                          class="rc-btn cyber-start"
                          type="button"
                          disabled={!isAllBotSeated}
                          onClick={() => send({ t: 'start' })}
                        >
                          开始
                        </button>
                      </div>
                    ) : (
                      <p class="rc-status-note" role="status">赛博斗蛐蛐模式 · 等待房主开始</p>
                    )
                  ) : cardActions.length ? (
                    <div class="rc-btns">
                      {cardActions.map((item, i) => (
                        <RoomActionButton key={`${item.id}${i}`} item={item} slot="card" rt={resolveRuntime(item.id)} />
                      ))}
                    </div>
                  ) : null}
                  {!cyberMode && tip ? <p class="rc-status-note" role="status">{tip}</p> : null}
                </>
              ) : null}
            </div>
            {where === 'under' ? (
              <button type="button" class="b-edge-pull" aria-label="左滑或点击返回规则" onClick={() => setReview(false)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                <span>规<br />则</span>
              </button>
            ) : null}
          </>
        ) : null}

        {/* 棋盘中间最上层：轮到我投票 / 回应悔棋求和 */}
        {iVote && vote ? (
          <div class="b-top">
            <div class="bo-box" role="alertdialog" aria-label="改规则投票">
              <p class="rc-lb">
                <b>{nameOf(vote.by)}</b> 发起，想改为
              </p>
              <p class="rc-nm">{ruleName(vote.config)}</p>
              <p class="rc-hint">{voteSummary(vote.config)}</p>
              {ruleKv(vote.config, room.config)}
              <p class="rc-hint">{isHost ? '你是房主：同意直接生效，拒绝直接否决' : `${Math.ceil(voteLeft / 1000)} 秒内不表态算拒绝`}</p>
              <div class="rc-btns">
                <button class="rc-btn" onClick={() => send({ t: 'vote', accept: false })}>
                  拒绝
                </button>
                <button class="rc-btn dark" onClick={() => send({ t: 'vote', accept: true })}>
                  同意 <span class="num">{Math.ceil(voteLeft / 1000)}</span>
                </button>
              </div>
            </div>
          </div>
        ) : request && iAnswer && playing ? (
          <div class="b-top">
            <div class="bo-box num" role="alertdialog" aria-label={REQUEST_NAMES[request.kind]}>
              <p class="rc-nm sm">
                {nameOf(request.by)} {request.kind === 'resign' ? '提议认输' : `请求${REQUEST_NAMES[request.kind]}`}
              </p>
              <p class="rc-hint">
                {request.kind === 'undo' ? '同意后撤回双方各最近一手，由原来的人重新下。' : request.kind === 'draw' ? '同意后本局以和棋结束。' : '需要队友全部同意，本局判负。'}
                计时不暂停，{Math.ceil(requestLeft / 1000)} 秒内不回应视为拒绝。
              </p>
              <div class="rc-btns">
                <button class="rc-btn" onClick={() => send({ t: 'answer', accept: false })}>
                  拒绝
                </button>
                <button class="rc-btn dark" onClick={() => send({ t: 'answer', accept: true })}>
                  同意
                </button>
              </div>
            </div>
          </div>
        ) : playing && request && (request.kind !== 'resign' || mySeat?.team === request.team) ? (
          <span class="b-pending num">
            {request.by === me ? '你' : nameOf(request.by)} {request.kind === 'resign' ? '提议认输，等待队友同意' : `请求${REQUEST_NAMES[request.kind]}，等${sideOf(request.team === 0 ? 1 : 0)}回应`} · {Math.ceil(requestLeft / 1000)} 秒
          </span>
        ) : null}
      </div>
      <div class="board-mark">{site.texts.watermark}</div>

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

      {simple ? simpleRow(bottomTeam, true) : null}
      {tip && (where === 'top' || playing) && !simple ? <p class="room-tip small muted">{tip}</p> : null}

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
      <div ref={endRef} />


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

      <Presence show={historyOpen}>{() => (simple ? <SimpleHistory roomId={roomId} gameId={historyGame} onClose={() => setHistoryOpen(false)} /> : <HistoryDialog roomId={roomId} gameId={historyGame} alive onClose={() => setHistoryOpen(false)} />)}</Presence>
      {!named && !historyOpen ? (
        <NickDialog
          inRoom={roomId}
          onDone={() => {
            send({ t: 'rename', nickname: getNickname(), avatar: getAvatar() });
            setNamed(true);
          }}
        />
      ) : null}

      <Presence show={!!(chatOpen)}>{() => (
        <div class="overlay" onClick={closeChat}>
          <div class="sheet" style={{ gap: '10px' }} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="聊天">
            <div class="row">
              <span class="bold grow" style={{ fontSize: '17px' }}>
                聊天
              </span>
              <button class="btn btn-sm" onClick={closeChat}>
                收起
              </button>
            </div>
            <ChatPanel
              bare
              messages={visibleChat}
              mode={chatMode}
              role={chatRole}
              playing={playing}
              me={me}
              muted={room.muted.includes(me)}
              silenced={playing && chatRole !== 'spectator' && !!room.config.silencePlayers}
              gameId={playing ? game?.id ?? null : null}
              onSend={(channel, text) => send({ t: 'chat', channel, text })}
              onEmote={emotesOn ? (kind) => {
                send({ t: 'emote', kind });
                // 发完关掉聊天，好看到自己的头像变脸
                setChatOpen(false);
              } : undefined}
            />
          </div>
        </div>
      )}</Presence>

      {guideOn ? <Guide name="room" steps={guideSteps} chapters={['分享', '座位', '规则', '复盘', '聊天']} finishLabel="开始下棋" onClose={() => (setGuideOn(false), setSheet('none'))} /> : null}

      <Presence show={!!(sheet === 'settings')}>{() =>
        simple ? (
          <SimpleRulesSheet
            config={room.config}
            host={isHost}
            hostTeam={room.seats[1].some((st) => st?.userId === room.hostId) ? 1 : 0}
            onClose={() => setSheet('none')}
            onSave={(patch) => send(isHost ? { t: 'config', patch } : { t: 'propose', patch })}
          />
        ) : (
          <SettingsSheet
            config={room.config}
            host={isHost}
            onClose={() => setSheet('none')}
            onSave={(patch) => send(isHost ? { t: 'config', patch } : { t: 'propose', patch })}
          />
        )
      }</Presence>

      {/* 房主改房间名 */}
      <Presence show={sheet === 'rename' && isHost}>{() => (
        <div class="overlay" onClick={() => setSheet('none')}>
          <form
            class="dialog"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="改房间名"
            onSubmit={(e) => {
              e.preventDefault();
              send({ t: 'config', patch: { name: renameText.trim() } });
              setSheet('none');
            }}
          >
            <span class="bold" style={{ fontSize: '18px' }}>改房间名</span>
            <input class="input" maxLength={ROOM_NAME_MAX} placeholder={`最多 ${ROOM_NAME_MAX} 字，空着就叫「${hostName}的房间」`} value={renameText} onInput={(e) => setRenameText((e.currentTarget as HTMLInputElement).value)} />
            <div class="row">
              <button type="button" class="btn grow" onClick={() => setSheet('none')}>
                取消
              </button>
              <button type="submit" class="btn btn-primary grow">
                保存
              </button>
            </div>
          </form>
        </div>
      )}</Presence>

      <Presence show={!!(sheet === 'invite')}>{() => (
        <InviteDialog roomId={room.id} config={room.config} onClose={() => setSheet('none')} />
      )}</Presence>

      {/* 队伍框右上角 AI：队长管本队，房主两队都能管。在按钮下面弹出难度菜单，加在第一个空位上；移除点头像上的 × */}
      <Presence show={sheet === 'addBot' && canManage(botTeam)}>{() => {
        const row = room.seats[botTeam];
        const empty = botSeat !== null && !row[botSeat] ? botSeat : row.findIndex((x) => !x);
        const willBeAllBotsFull = empty >= 0 && ([0, 1] as const).every((t) =>
          room.seats[t].every((s, idx) => (t === botTeam && idx === empty) || (!!s && s.bot !== undefined)),
        );
        // 在点的「AI」按钮下面弹出难度菜单，点一下就加；删机器人用头像上的 ×
        return (
          <div class="overlay pop-catch" onClick={() => setSheet('none')}>
            <div class="pop" style={popStyle(botAnchor)} onClick={(e) => e.stopPropagation()} role="menu" aria-label={`${teamName(botTeam)}加机器人`}>
              <span class="pop-title">{empty >= 0 ? `加机器人到 ${empty + 1} 号位` : `${teamName(botTeam)}坐满了`}</span>
              {empty >= 0 ? (
                BOT_LEVELS.filter((lv) => site.bots.levels.includes(lv) && botLevelsForRule(room.config.rule).includes(lv)).map((lv) => (
                  <button
                    key={lv}
                    class="pop-item"
                    role="menuitem"
                    onClick={() => {
                      setSheet('none');
                      if (willBeAllBotsFull && !room.cyberMode) setPendingCyberBot({ team: botTeam, seat: empty, level: lv });
                      else send({ t: 'addBot', team: botTeam, seat: empty, level: lv });
                    }}
                  >
                    AI · {BOT_LEVEL_NAMES[lv]}
                  </button>
                ))
              ) : (
                <span class="pop-note">点机器人头像上的 × 可以移除</span>
              )}
            </div>
          </div>
        );
      }}</Presence>

      {pendingCyberBot ? (
        <div class="cyber-backdrop" onClick={() => setPendingCyberBot(null)}>
          <div class="cyber-dialog" role="alertdialog" aria-modal="true" aria-labelledby="cyber-title" onClick={(e) => e.stopPropagation()}>
            <span class="cyber-badge">AI vs AI</span>
            <h3 id="cyber-title" class="cyber-title">开启赛博斗蛐蛐？</h3>
            <p class="cyber-sub">两边已全部是电脑，开局后可随时暂停、前进/后退摆棋或停止本局</p>
            <div class="cyber-actions">
              <button type="button" class="cyber-btn-no" onClick={() => setPendingCyberBot(null)}>
                算了
              </button>
              <button
                type="button"
                class="cyber-btn-go"
                onClick={() => {
                  send({ t: 'addBot', team: pendingCyberBot.team, seat: pendingCyberBot.seat, level: pendingCyberBot.level });
                  send({ t: 'aiControl', op: 'enterCyber' });
                  setPendingCyberBot(null);
                }}
              >
                斗！
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmStopAi ? (
        <div class="cyber-backdrop" onClick={() => setConfirmStopAi(false)}>
          <div class="cyber-dialog" role="alertdialog" aria-modal="true" aria-labelledby="cyber-stop-title" onClick={(e) => e.stopPropagation()}>
            <h3 id="cyber-stop-title" class="cyber-title">确定结束对局吗？</h3>
            <p class="cyber-sub">结束后将保留机器人座位，可随时重新点「开始」</p>
            <div class="cyber-actions">
              <button type="button" class="cyber-btn-no" onClick={() => setConfirmStopAi(false)}>
                继续看
              </button>
              <button
                type="button"
                class="cyber-btn-go"
                onClick={() => {
                  send({ t: 'aiControl', op: 'stop' });
                  setConfirmStopAi(false);
                }}
              >
                结束对局
              </button>
            </div>
          </div>
        </div>
      ) : null}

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

      <Presence show={leaveAsk}>{() => (
        <div class="overlay" onClick={() => setLeaveAsk(false)}>
          <div class="dialog" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-label="离开房间">
            <span class="bold" style={{ fontSize: '18px' }}>离开房间？</span>
            <span class="small muted">你是房主，离开后房主会自动转给房间里的其他人。</span>
            <div class="row">
              <button class="btn grow" onClick={() => setLeaveAsk(false)}>
                留下
              </button>
              <button
                class="btn btn-primary grow"
                onClick={() => {
                  setLeaveAsk(false);
                  leaveRoom();
                }}
              >
                离开
              </button>
            </div>
          </div>
        </div>
      )}</Presence>

      <Presence show={exitAsk}>{() => (
        <div class="overlay" onClick={() => setExitAsk(false)}>
          <div class="dialog" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-label="退出房间">
            <span class="bold" style={{ fontSize: '18px' }}>退出房间？</span>
            <span class="small muted">{soloInGame ? '正在对局，退出就算认输，本局判负。' : '正在对局，退出后由机器人替你下完这一局。'}</span>
            <div class="row">
              <button class="btn grow" onClick={() => setExitAsk(false)}>
                接着下
              </button>
              <button
                class="btn btn-primary grow"
                onClick={() => {
                  setExitAsk(false);
                  if (soloInGame) send({ t: 'resign' });
                  leaveRoom();
                }}
              >
                {soloInGame ? '认输退出' : '退出'}
              </button>
            </div>
          </div>
        </div>
      )}</Presence>

      <Presence show={!!(sheet === 'auto')}>{() => (
        <div class="overlay" onClick={() => setSheet('none')}>
          <div class="dialog" onClick={(e) => e.stopPropagation()}>
            <span class="bold" style={{ fontSize: '18px' }}>让机器人替你下</span>
            <span class="small muted">托管期间你随时可以取消，自己接着下。</span>
            {away.manual ? (
              <button class="btn" onClick={() => { send({ t: 'auto', on: true }); setSheet('none'); }}>
                托管（{BOT_LEVEL_NAMES[away.manualLevel]}）
              </button>
            ) : null}
            <button class="btn btn-primary" onClick={() => { send({ t: 'auto', on: true, premium: true }); setSheet('none'); }}>
              高级托管（{BOT_LEVEL_NAMES[away.premiumLevel]}）
            </button>
          </div>
        </div>
      )}</Presence>
      <Presence show={!!(sheet === 'resign')}>{() => (
        <div class="overlay" onClick={() => setSheet('none')}>
          <div class="dialog" onClick={(e) => e.stopPropagation()}>
            <span class="bold" style={{ fontSize: '18px' }}>
              确定认输吗？
            </span>
            <span class="small muted">
              {resignMates > 0 ? `需要在线的 ${resignMates} 位队友都同意，` : ''}认输后本局结束，我方判负。
            </span>
            <div class="row">
              <button class="btn grow" onClick={() => setSheet('none')}>
                再想想
              </button>
              <button
                class="btn btn-primary grow"
                onClick={() => {
                  send({ t: 'resign' });
                  setSheet('none');
                }}
              >
                认输
              </button>
            </div>
          </div>
        </div>
      )}</Presence>

      {fxFor && game?.id === fxFor && game.result ? (
        <ResultFx
          key={fxFor}
          mood={endMood}
          title={endMood === 'win' ? '胜利' : endMood === 'lose' ? '惜败' : game.result.kind === 'draw' ? '和棋' : `${gameTeamName(game.result.winner)}胜`}
          sub={resultText(game).sub}
          color={game.result.kind === 'win' ? (game.result.winner === 0 ? '#2f6fdb' : '#d92d20') : '#8a7f6c'}
          onDone={() => setFxFor(null)}
        />
      ) : null}

      <Presence show={!!(resultFor && !fxFor && game?.id === resultFor && game.result)}>{() => {
        if (!game?.result) return null;
        const r = game.result;
        const at = new Date(game.startedAt);
        const player = (id: string) => {
          const st = allSeats.find((x) => x?.userId === id);
          const bot = botLevelOf(id) !== null;
          return { name: bot ? (game.nicknames[id] ?? st?.nickname ?? '机器人').replace(/^机器人[·・]?/, '') : nameOf(id), avatar: st?.avatar ?? room.spectators.find((m) => m.userId === id)?.avatar, bot, me: id === me };
        };
        return (
          <GameEnd
            game={game}
            roomId={roomId}
            teams={[game.roster[0].map(player), game.roster[1].map(player)]}
            title={r.kind === 'win' ? `${game.colors[r.winner] === 'black' ? '黑方' : '白方'}胜` : '和棋'}
            info={`${ruleName(game.config)} · ${resultText(game).sub} · ${at.getMonth() + 1}月${at.getDate()}日 ${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`}
            winLine={winLineOf(game)}
            onAgain={
              mySeat
                ? () => {
                    if (!myReady) send({ t: 'ready', ready: true });
                    setResultFor(null);
                  }
                : undefined
            }
            onReview={simple ? undefined : () => (setResultFor(null), openHistory(game.id))}
            onClose={() => {
              // 关掉就是留在座位上、不准备
              if (mySeat && myReady) send({ t: 'ready', ready: false });
              setResultFor(null);
            }}
            flash={flash}
          />
        );
      }}</Presence>

      {toast ? <div class="toast">{toast}</div> : null}
    </div>
  );
}
