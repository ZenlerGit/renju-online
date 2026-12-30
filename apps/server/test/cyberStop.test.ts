import { afterEach, expect, it, vi } from 'vitest';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';

/** 赛博斗蛐蛐点「停止」：这局按和棋存下来，服务重启后不会又变成对局中 */

afterEach(() => vi.useRealTimers());

it('停止后重启，房间还是等待中，上一局是和棋', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const store = await Store.open(':memory:');
  const rooms = new RoomManager(store);
  const room = rooms.create('host-aaaa', { teamSizes: [1, 1] })!;
  room.join('host-aaaa', '房主', { send: () => {}, close: () => {} });
  room.aiControl('host-aaaa', 'enterCyber');
  room.addBot('host-aaaa', 0, 0, 1);
  room.addBot('host-aaaa', 1, 0, 1);
  room.start('host-aaaa');
  room.broadcast();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(room.status).toBe('playing');
  expect(room.aiControl('host-aaaa', 'stop')).toBeUndefined();
  expect(store.listGames(room.id, 1)[0]!.result).toEqual({ kind: 'draw', reason: 'agreed' });
  rooms.stop();

  const again = new RoomManager(store);
  const back = again.get(room.id)!;
  expect(back.status).toBe('waiting');
  expect(back.view().game!.result).toEqual({ kind: 'draw', reason: 'agreed' });
  again.stop();
});
