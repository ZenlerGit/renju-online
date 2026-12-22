import { toCoord } from '@renju/core';
import { FORBIDDEN_NAMES } from '@renju/core';
import { Board } from '../../components/Board.tsx';
import { OpeningBadge } from '../../components/OpeningBadge.tsx';
import { RoomActionButton } from '../../components/room/RoomChrome.tsx';
import { REQUEST_NAMES, winLineOf, resultText } from './helpers.tsx';
import { useRoom } from './context.ts';

/** 棋盘：规则卡、倒计时、投票、悔棋求和请求都叠在棋盘上；下面是水印 */
export function BoardStage() {
  const { site, simple, me, s, room, preview, setPreview, showNumbers, showCoords, hintsOn, oneTap, send, game, playing, turn, myTurn, isHost, request, opening, mySeat, setTurnAck, review, setReview, ruleDragX, setRuleDragX, ruleSwipe, stageRef, stones, openingLabel, blackForbidden, forced, previewForbidden, nameOf, away, iAnswer, requestLeft, sideOf, gameTeamName, free, canFree, freeLive, freeRule, freeMarks, freeAtEnd, endedHere, endMood, vote, voteLeft, iVote, where, ruleName, ruleKv, voteSummary, isAllBotSeated, isAllBotGame, cyberMode, startLeft, tip, ruleCard, simpleCard, openingLayout, reviewOpeningLabel, resolveRuntime, ruleLeftActions, ruleRightActions, cardActions } = useRoom();
  return (
    <>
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
    </>
  );
}
