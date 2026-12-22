import { useEffect, useState } from 'preact/hooks';
import { type GameView, type TeamId } from '@renju/core';
import { Board } from '../Board.tsx';
import { AvatarCircle } from '../Profile.tsx';
import { inWeChat } from '../Invite.tsx';
import { shareGame, shareToast } from '../../shareGame.ts';
import { drawGameCard, type CardPlayer } from './gameImage.ts';
import './gameEnd.css';

export interface GameEndProps {
  game: GameView;
  roomId: string;
  teams: [CardPlayer[], CardPlayer[]];
  /** 「黑方胜」「我方获胜」「和棋」 */
  title: string;
  /** 「2v2 · 无禁手 · 共 33 手 · 黑方连五 · 12月22日 21:41」 */
  info: string;
  winLine?: readonly { x: number; y: number }[];
  /** 坐在座位上才有「再来一局」 */
  onAgain?: () => void;
  /** 完整模式才有「复盘」 */
  onReview?: () => void;
  onClose: () => void;
  flash: (text: string) => void;
}

function TeamLine({ game, t, players, win }: { game: GameView; t: TeamId; players: CardPlayer[]; win: boolean }) {
  return (
    <div class={`ge-team${win ? ' win' : ''}`}>
      <i class={`ge-stone ${game.colors[t]}`} aria-label={game.colors[t] === 'black' ? '执黑' : '执白'} />
      {players.map((p, i) => (
        <span key={i} class="ge-p">
          <AvatarCircle avatar={p.bot ? undefined : p.avatar} name={p.bot ? '机' : p.name} size={34} color={p.bot ? '#6a6156' : '#8a6a3c'} />
          <span class="ge-name">
            {p.name}
            {p.me ? <em>我</em> : null}
          </span>
        </span>
      ))}
    </div>
  );
}

/** 对局结束页：胜负、两队、整盘棋（带手数，连五描出来）、再来一局 / 分享 / 复盘 */
export function GameEnd(p: GameEndProps) {
  const [image, setImage] = useState<string | null>(null);
  const r = p.game.result;
  const winner: TeamId | null = r && r.kind === 'win' ? r.winner : null;
  const order: TeamId[] = winner === 1 ? [1, 0] : [0, 1];
  return (
    <div class="overlay ge-overlay" onClick={p.onClose}>
      <div class="ge" role="dialog" aria-modal="true" aria-label={p.title} onClick={(e) => e.stopPropagation()}>
        <div class="ge-head">
          <button class="ge-x" aria-label="关闭" onClick={p.onClose}>×</button>
          <b class="ge-title">{p.title}</b>
          {order.map((t) => (
            <TeamLine key={t} game={p.game} t={t} players={p.teams[t]} win={winner === t} />
          ))}
          <span class="ge-info">{p.info}</span>
        </div>
        <div class="ge-board">
          <Board stones={p.game.moves} showNumbers showCoords={false} winLine={p.winLine} hideLastMark />
        </div>
        <div class="ge-btns">
          {p.onAgain ? (
            <button class="ge-go" onClick={p.onAgain}>再来一局</button>
          ) : null}
          <button class="ge-sub" onClick={() => void drawGameCard({ game: p.game, roomId: p.roomId, teams: p.teams, title: p.title, info: p.info, winLine: p.winLine }).then(setImage)}>
            分享
          </button>
          {p.onReview ? (
            <button class="ge-sub" onClick={p.onReview}>复盘</button>
          ) : null}
        </div>
      </div>
      {image ? <ShareImage image={image} game={p.game} roomId={p.roomId} title={p.title} onClose={() => setImage(null)} flash={p.flash} /> : null}
    </div>
  );
}

/** 生成好的对局图：保存到手机、分享给好友（发看这盘棋的链接） */
function ShareImage({ image, game, roomId, title, onClose, flash }: { image: string; game: GameView; roomId: string; title: string; onClose: () => void; flash: (t: string) => void }) {
  const wechat = inWeChat();
  const [tip, setTip] = useState('');
  useEffect(() => setTip(wechat ? '长按图片，选「保存图片」或「发送给朋友」' : ''), [wechat]);
  const save = () => {
    if (wechat) return setTip('微信里请长按上面的图片保存');
    const a = document.createElement('a');
    a.href = image;
    a.download = `五子棋-${roomId}-第${game.number}局.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  return (
    <div class="overlay ge-share" onClick={(e) => (e.stopPropagation(), onClose())}>
      <div class="ge-share-box" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="分享对局图">
        <img src={image} alt={`对局图：${title}`} />
        {tip ? <span class="ge-tip">{tip}</span> : null}
        <div class="ge-btns">
          <button class="ge-sub" onClick={save}>保存到手机</button>
          <button
            class="ge-go"
            onClick={async () => {
              const out = await shareGame(roomId, game.id, `五子棋对局 · ${title} · 共 ${game.moves.length} 手`);
              if (shareToast[out]) flash(shareToast[out]);
            }}
          >
            分享给好友
          </button>
        </div>
      </div>
    </div>
  );
}
