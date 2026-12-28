import { useEffect, useState } from 'preact/hooks';
import type { RoomView, TeamId } from '@renju/core';
import { Versus } from './parts.tsx';

/** 再匹配一局：条件和上次一样 */
export const AGAIN_URL = '/match?go=1';

/**
 * 匹配房间开局前盖住整个房间：对阵和倒计时；对手没来时让他再匹配。
 * skew 是本机时钟比服务器快多少毫秒。
 */
export function MatchCover({ room, me, skew, onLeave, onAgain }: { room: RoomView; me: string; skew: number; onLeave: () => void; onAgain: () => void }) {
  const [, tick] = useState(0);
  const [stay, setStay] = useState(false);
  const m = room.match;
  const on = m?.stage === 'gather' || (m?.stage === 'absent' && !stay);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [on]);
  const seated = room.seats.some((row) => row.some((s) => s?.userId === me));
  if (!m || !on || !seated) return null;
  if (m.stage === 'absent') {
    return (
      <div class="mt-tip" role="alert">
        <b>对手没来</b>
        <span>换一个人试试</span>
        <button class="mt-main" onClick={onAgain}>再匹配</button>
        <button class="mt-main ghost" onClick={() => setStay(true)}>留在房间</button>
      </div>
    );
  }
  const mine: TeamId = room.seats[1].some((s) => s?.userId === me) ? 1 : 0;
  const side = (t: TeamId) => room.seats[t].map((s) => s && { name: s.nickname, avatar: s.avatar, rank: m.ranks[s.userId], here: s.online });
  const secs = (at: number) => Math.max(0, Math.ceil((at - (Date.now() - skew)) / 1000));
  return (
    <div class="mt-cover mt-dark" role="dialog" aria-label="匹配成功">
      <Versus left={side(mine)} right={side(mine === 0 ? 1 : 0)}>
        <div class="mt-state" role="status">
          {room.startAt ? <><b>{secs(room.startAt)}</b><span>马上开始</span></> : <><b>{secs(m.until)}</b><span>等对手进来</span></>}
          {m.unrated ? <span>这局不算分</span> : null}
        </div>
        {room.startAt ? null : <button class="mt-main ghost" onClick={onLeave}>不下了</button>}
      </Versus>
    </div>
  );
}
