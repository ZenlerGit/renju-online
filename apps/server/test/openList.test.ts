import { describe, expect, it } from 'vitest';
import { decodeBoard, encodeBoard, type ServerMessage } from '@renju/core';
import { Store } from '../src/db.ts';
import { RoomManager } from '../src/rooms.ts';

const conn = () => ({ send: (_m: ServerMessage) => {}, close: () => {} });

describe('首页房间列表', () => {
  it('棋盘编码来回不变', () => {
    const moves = [
      { x: 7, y: 7, stone: 'black' as const },
      { x: 0, y: 14, stone: 'white' as const },
      { x: 14, y: 0, stone: 'black' as const },
    ];
    expect(encodeBoard(moves)).toBe('hhAooa');
    expect(decodeBoard(encodeBoard(moves))).toEqual(moves);
  });

  it('带座位上的人和手数；前 boards 个房间才带棋盘', async () => {
    const rooms = new RoomManager(await Store.open(':memory:'));
    const a = rooms.create('host-aaaa', { teamSizes: [1, 1] })!;
    a.join('host-aaaa', '甲', conn(), '🐱');
    a.sit('host-aaaa', 0, 0);
    const b = rooms.create('host-bbbb', { teamSizes: [1, 1] })!;
    b.join('host-bbbb', '乙', conn());
    const list = rooms.openList(50, 1);
    expect(list).toHaveLength(2);
    const ra = list.find((r) => r.id === a.id)!;
    expect(ra.players).toEqual([{ nickname: '甲', avatar: '🐱' }]);
    expect(ra.moveCount).toBe(0);
    expect(list.filter((r) => r.board !== undefined)).toHaveLength(1);
    rooms.stop();
  });
});
