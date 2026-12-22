import { track } from '../../track.ts';
import { BOT_LEVELS, BOT_LEVEL_NAMES, ROOM_NAME_MAX, botLevelsForRule } from '@renju/core';
import { getAvatar, getNickname } from '../../identity.ts';
import { HistoryDialog } from '../../components/HistoryDialog.tsx';
import { SimpleHistory } from '../../components/room/SimpleHistory.tsx';
import { NickDialog } from '../../components/NicknameGate.tsx';
import { Presence } from '../../components/Presence.tsx';
import { ChatPanel } from '../../components/Chat.tsx';
import { InviteDialog } from '../../components/Invite.tsx';
import { Guide } from '../../components/Guide.tsx';
import { SimpleRulesSheet } from '../../components/room/SimpleRules.tsx';
import { SettingsSheet, popStyle } from './Sheets.tsx';
import { useRoom } from './context.ts';

/** 历史对局、起昵称、聊天、新手引导、改规则、改房间名、邀请、加机器人、赛博斗蛐蛐确认 */
export function RoomDialogs() {
  const { roomId, site, simple, me, s, room, named, setNamed, sheet, setSheet, botTeam, botSeat, botAnchor, pendingCyberBot, setPendingCyberBot, confirmStopAi, setConfirmStopAi, historyOpen, setHistoryOpen, historyGame, chat, chatOpen, setChatOpen, guideOn, setGuideOn, send, closeChat, game, playing, isHost, renameText, setRenameText, visibleChat, emotesOn, chatMode, chatRole, teamName, canManage, hostName, guideSteps } = useRoom();
  return (
    <>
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
                      else (track('add_bot'), send({ t: 'addBot', team: botTeam, seat: empty, level: lv }));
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
                  track('add_bot');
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
    </>
  );
}
