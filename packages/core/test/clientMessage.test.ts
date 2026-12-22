import { describe, expect, it } from 'vitest';
import { parseClientMessage } from '../src/index.ts';

const valid: unknown[] = [
  { t: 'hello', v: 16, userId: 'abcdefgh', nickname: 'a', avatar: 'x', rapfi: true, multi: false, key: 'k' },
  { t: 'hello', v: 16, userId: 'abcdefgh', nickname: 'a' },
  { t: 'join', roomId: 'r1' },
  { t: 'join', roomId: 'r1', uiMode: 'simple' },
  { t: 'join', roomId: 'r1', uiMode: 'full' },
  { t: 'rename', nickname: 'b' },
  { t: 'sit', team: 0, seat: 1 },
  { t: 'stand' },
  { t: 'ready', ready: true },
  { t: 'config', patch: { rule: 'renju', clock: { base: 10 } } },
  { t: 'propose', patch: {} },
  { t: 'vote', accept: false },
  { t: 'start' },
  { t: 'move', x: 7, y: 7 },
  { t: 'resign' },
  { t: 'auto', on: true, premium: true },
  { t: 'undo' },
  { t: 'draw' },
  { t: 'answer', accept: true },
  { t: 'opening', action: { type: 'place', points: [{ x: 7, y: 7 }], count: 2 } },
  { t: 'opening', action: { type: 'color', stone: 'white' } },
  { t: 'opening', action: { type: 'swap2', choice: 'more', points: [{ x: 1, y: 1 }] } },
  { t: 'opening', action: { type: 'offer', points: [] } },
  { t: 'opening', action: { type: 'pick', point: { x: 1, y: 2 } } },
  { t: 'free', op: { op: 'play', x: 1, y: 1 }, rev: 3 },
  { t: 'free', op: { op: 'back' }, rev: 0 },
  { t: 'addBot', team: 1, seat: 0, level: 5 },
  { t: 'removeBot', team: 1, seat: 0 },
  { t: 'kick', userId: 'u' },
  { t: 'unseat', userId: 'u' },
  { t: 'substitute', userId: 'u', by: 'w' },
  { t: 'chat', channel: 'team0', text: 'hi' },
  { t: 'prop', to: 'u', kind: 'rose' },
  { t: 'emote', kind: 'peng' as never },
  { t: 'mute', userId: 'u', muted: true },
  { t: 'transferHost', userId: 'u' },
  { t: 'leave' },
  { t: 'aiControl', op: 'play', x: 1, y: 2 },
  { t: 'alive' },
  { t: 'botResult', id: 'j', x: 1, y: 2, winrate: 0.5, speed: 100 },
  { t: 'ping' },
];

describe('parseClientMessage', () => {
  it.each(valid.map((m) => [(m as { t: string }).t, m]))('合法消息通过：%s', (_n, m) => {
    // emote 的 kind 取决于 EMOTES 表，这里单独处理
    if ((m as { t: string }).t === 'emote') return;
    expect(parseClientMessage(m)).toEqual(m);
  });

  it('合法的 emote 通过', async () => {
    const { EMOTE_KINDS } = await import('../src/index.ts');
    const m = { t: 'emote', kind: EMOTE_KINDS[0] };
    expect(parseClientMessage(m)).toEqual(m);
  });

  it.each([
    ['非对象', 'hello'],
    ['null', null],
    ['数组', []],
    ['未知类型', { t: 'hack' }],
    ['缺 t', { x: 1 }],
    ['hello 缺 userId', { t: 'hello', v: 16, nickname: 'a' }],
    ['hello v 类型错', { t: 'hello', v: '16', userId: 'u', nickname: 'a' }],
    ['join uiMode 非法', { t: 'join', roomId: 'r1', uiMode: 'mini' }],
    ['join uiMode 类型错', { t: 'join', roomId: 'r1', uiMode: 1 }],
    ['move 缺 y', { t: 'move', x: 1 }],
    ['move 类型错', { t: 'move', x: '1', y: 2 }],
    ['sit team 越界', { t: 'sit', team: 2, seat: 0 }],
    ['ready 类型错', { t: 'ready', ready: 'yes' }],
    ['config patch 不是对象', { t: 'config', patch: 'x' }],
    ['config patch 缺失', { t: 'config' }],
    ['chat 频道非法', { t: 'chat', channel: 'all', text: 'x' }],
    ['addBot 难度非法', { t: 'addBot', team: 0, seat: 0, level: 9 }],
    ['opening 动作未知', { t: 'opening', action: { type: 'zzz' } }],
    ['opening 点缺字段', { t: 'opening', action: { type: 'place', points: [{ x: 1 }] } }],
    ['free 缺 rev', { t: 'free', op: { op: 'reset' } }],
    ['aiControl op 非法', { t: 'aiControl', op: 'explode' }],
    ['prop 种类非法', { t: 'prop', to: 'u', kind: 'bomb' }],
    ['botResult 缺 id', { t: 'botResult', x: 1, y: 2 }],
  ])('非法消息被拒：%s', (_n, m) => {
    expect(parseClientMessage(m)).toBeNull();
  });
});
