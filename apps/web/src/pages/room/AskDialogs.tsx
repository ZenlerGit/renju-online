import { track } from '../../track.ts';
import { BOT_LEVEL_NAMES } from '@renju/core';
import { Presence } from '../../components/Presence.tsx';
import { useRoom } from './context.ts';

/** 离开 / 退出判负 / 托管 / 认输的确认框 */
export function AskDialogs() {
  const { sheet, setSheet, leaveAsk, setLeaveAsk, exitAsk, setExitAsk, send, away, resignMates, leaveRoom, soloInGame } = useRoom();
  return (
    <>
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
                  if (soloInGame) (track('resign'), send({ t: 'resign' }));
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
                  track('resign');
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
    </>
  );
}
