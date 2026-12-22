import { GearIcon, SettingsMenu } from '../../components/Settings.tsx';
import { RuleHelpButton } from '../../components/RuleHelp.tsx';
import { CloseWarning } from './Sheets.tsx';
import { useRoom } from './context.ts';

/** 顶栏：返回、房间名、规则胶囊、分享、设置；赛博斗蛐蛐条、规则详情、房主投票横幅、关房提醒、断线提示 */
export function RoomTop() {
  const { simple, me, s, room, conn, blocked, toggleBlock, setSheet, setLeaveAsk, setExitAsk, prefsAnchor, setPrefsAnchor, send, playing, isHost, opening, mySeat, review, ruleTip, setRuleTip, setBannerOff, ruleEl, setRenameText, shownConfig, nameOf, vote, voteKey, hostBanner, where, ruleName, ruleKv, voteSummary, leaveRoom, roomTitle, cyberMode, tip, icon, IC } = useRoom();
  return (
    <>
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
    </>
  );
}
