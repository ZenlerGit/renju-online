import { describe, expect, it } from 'vitest';
import { parseClientMessage } from '../src/clientMessage.ts';
import { PROTOCOL_VERSION, type ClientMessage } from '../src/index.ts';

describe('客户端消息校验', () => {
  it('合格的消息原样通过', () => {
    const good: ClientMessage[] = [
      { t: 'hello', v: PROTOCOL_VERSION, userId: 'user-12345678', nickname: '甲', key: 'k' },
      { t: 'join', roomId: '123456', uiMode: 'simple' },
      { t: 'sit', team: 1, seat: 0 },
      { t: 'config', patch: { name: '房间', clock: { gameSeconds: 600 } } },
      { t: 'move', x: 7, y: 7 },
      { t: 'duoPower', key: 'k1' },
      { t: 'duoPower', key: 'k1', x: 3, y: 4 },
      { t: 'opening', action: { type: 'place', points: [{ x: 7, y: 7 }], count: 2 } },
      { t: 'opening', action: { type: 'swap2', choice: 'more', points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] } },
      { t: 'free', op: { op: 'play', x: 1, y: 2 }, rev: 3 },
      { t: 'addBot', team: 0, seat: 1, level: 5 },
      { t: 'chat', channel: 'team0', text: '你好' },
      { t: 'prop', to: 'user-12345678', kind: 'egg' },
      { t: 'emote', kind: 'cry' },
      { t: 'aiControl', op: 'play', x: 1, y: 1 },
      { t: 'botResult', id: 'job-1', x: 7, y: 8, winrate: 0.6, speed: 1e6, ease: 0.2 },
      { t: 'ping' },
    ];
    for (const m of good) expect(parseClientMessage(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });

  it('多出来的字段删掉，下面一层也删', () => {
    expect(parseClientMessage({ t: 'move', x: 1, y: 2, admin: true })).toEqual({ t: 'move', x: 1, y: 2 });
    expect(parseClientMessage({ t: 'opening', action: { type: 'pick', point: { x: 1, y: 1, z: 9 }, junk: 1 } })).toEqual({ t: 'opening', action: { type: 'pick', point: { x: 1, y: 1 } } });
  });

  it('素材包里的表情能过，认不认识、买没买过由房间查', () => {
    expect(parseClientMessage({ t: 'emote', kind: 'wink-1' })).toEqual({ t: 'emote', kind: 'wink-1' });
  });

  it('格式不对的整条丢掉', () => {
    const bad: unknown[] = [
      null,
      7,
      'move',
      [],
      {},
      { t: 'nope' },
      { t: 'move', x: '1', y: 2 },
      { t: 'move', x: 1.5, y: 2 },
      { t: 'move', x: 1 },
      { t: 'sit', team: 2, seat: 0 },
      { t: 'ready' },
      { t: 'config', patch: null },
      { t: 'config', patch: [] },
      { t: 'opening', action: { type: 'pick' } },
      { t: 'opening', action: { type: 'fly', point: { x: 1, y: 1 } } },
      { t: 'free', op: { op: 'play' }, rev: 0 },
      { t: 'free', op: { op: 'back' }, rev: 1.5 },
      { t: 'addBot', team: 0, seat: 0, level: 6 },
      { t: 'addBot', team: 0, seat: 0, level: '5' },
      { t: 'chat', channel: 'all', text: 'hi' },
      { t: 'prop', to: 'x', kind: 'bomb' },
      { t: 'emote', kind: 1 },
      { t: 'aiControl', op: 'explode' },
      { t: 'botResult', id: 1, x: 1, y: 1 },
      { t: 'hello', v: PROTOCOL_VERSION, userId: 123, nickname: '甲' },
    ];
    for (const m of bad) expect(parseClientMessage(m), JSON.stringify(m)).toBeNull();
  });
});
