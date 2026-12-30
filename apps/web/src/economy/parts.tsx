import { useEffect, useState } from 'preact/hooks';
import { useSite } from '../site.ts';
import { economyApi, itemOf } from './api.ts';
import './coin.css';

export function Coin({ size = 18 }: { size?: number }) {
  return (
    <svg class="coin" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
      <circle cx="10" cy="10" r="9" fill="#e8a91c" />
      <circle cx="10" cy="10" r="6.8" fill="#ffd45c" stroke="#c98a0c" stroke-width="1" />
      <circle cx="10" cy="10" r="3" fill="#c98a0c" />
    </svg>
  );
}

/** 头像框；放在头像的圆圈里面 */
export function Frame({ id, width = 3 }: { id?: string; width?: number }) {
  const { economy } = useSite();
  const it = economy.enabled ? itemOf(economy.items, id) : null;
  return it?.slot === 'frame' ? <i class="av-frame" aria-hidden="true" style={{ '--fa': it.look.a, '--fb': it.look.b, '--fw': `${width}px` }} /> : null;
}

/** 对局结束页：这一局拿了几个金币，没拿到就不显示 */
export function GameCoins({ gameId }: { gameId: string }) {
  const { enabled } = useSite().economy;
  const [coins, setCoins] = useState(0);
  useEffect(() => {
    if (enabled) void economyApi<{ coins: number }>(`/game/${gameId}`).then((d) => setCoins(d.coins), () => {});
  }, [enabled, gameId]);
  return coins ? <div class="coin-won"><Coin />+{coins}</div> : null;
}
