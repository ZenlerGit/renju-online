import { botLevelOf } from '@renju/core';
import { Presence } from '../../components/Presence.tsx';
import { ResultFx } from '../../components/ResultFx.tsx';
import { GameEnd } from '../../components/room/GameEnd.tsx';
import { winLineOf, resultText } from './helpers.tsx';
import { useRoom } from './context.ts';

/** 对局结束：结算动画，播完弹结束页 */
export function GameEndLayer() {
  const { roomId, simple, me, room, openHistory, resultFor, setResultFor, fxFor, setFxFor, flash, send, game, mySeat, allSeats, myReady, nameOf, gameTeamName, endMood, ruleName } = useRoom();
  return (
    <>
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
    </>
  );
}
