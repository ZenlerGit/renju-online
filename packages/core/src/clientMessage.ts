import * as v from 'valibot';
import type { ConfigPatch } from './config.ts';
import { BOT_LEVELS } from './bot.ts';
import { EMOTE_KINDS, PROP_KINDS } from './protocol.ts';

/**
 * 客户端 → 服务端 WebSocket 消息的校验 schema（服务端入站用）。
 * `ClientMessage` 类型由它推出（见 protocol.ts 的再导出）。
 * 只校验“形状”（字段是否存在、类型是否对、枚举值是否合法）；
 * 数值范围、权限等业务校验仍由 index.ts / Room 里原有的逻辑负责。
 */

const team = v.picklist([0, 1]);
const point = v.object({ x: v.number(), y: v.number() });
const stone = v.picklist(['black', 'white']);

/** 房间设置补丁：applyConfigPatch 会逐项容错（非法值回退），这里只要求是个普通对象 */
const configPatch = v.custom<ConfigPatch>(
  (x) => typeof x === 'object' && x !== null && !Array.isArray(x),
  '设置补丁必须是对象',
);

const openingAction = v.variant('type', [
  v.object({ type: v.literal('place'), points: v.array(point), count: v.optional(v.number()) }),
  v.object({ type: v.literal('color'), stone }),
  v.object({ type: v.literal('swap2'), choice: v.picklist(['black', 'white', 'more']), points: v.optional(v.array(point)) }),
  v.object({ type: v.literal('offer'), points: v.array(point) }),
  v.object({ type: v.literal('pick'), point }),
]);

const freeOp = v.variant('op', [
  v.object({ op: v.literal('play'), x: v.number(), y: v.number() }),
  v.object({ op: v.literal('back') }),
  v.object({ op: v.literal('reset') }),
]);

export const ClientMessageSchema = v.variant('t', [
  v.object({
    t: v.literal('hello'),
    v: v.number(),
    userId: v.string(),
    nickname: v.string(),
    avatar: v.optional(v.string()),
    rapfi: v.optional(v.boolean()),
    multi: v.optional(v.boolean()),
    key: v.optional(v.string()),
  }),
  v.object({ t: v.literal('join'), roomId: v.string(), uiMode: v.optional(v.picklist(['simple', 'full'])) }),
  v.object({ t: v.literal('rename'), nickname: v.string(), avatar: v.optional(v.string()) }),
  v.object({ t: v.literal('sit'), team, seat: v.number() }),
  v.object({ t: v.literal('stand') }),
  v.object({ t: v.literal('ready'), ready: v.boolean() }),
  v.object({ t: v.literal('config'), patch: configPatch }),
  v.object({ t: v.literal('propose'), patch: configPatch }),
  v.object({ t: v.literal('vote'), accept: v.boolean() }),
  v.object({ t: v.literal('start') }),
  v.object({ t: v.literal('move'), x: v.number(), y: v.number() }),
  v.object({ t: v.literal('resign') }),
  v.object({ t: v.literal('auto'), on: v.boolean(), premium: v.optional(v.boolean()) }),
  v.object({ t: v.literal('undo') }),
  v.object({ t: v.literal('draw') }),
  v.object({ t: v.literal('answer'), accept: v.boolean() }),
  v.object({ t: v.literal('opening'), action: openingAction }),
  v.object({ t: v.literal('free'), op: freeOp, rev: v.number() }),
  v.object({ t: v.literal('addBot'), team, seat: v.number(), level: v.picklist(BOT_LEVELS) }),
  v.object({ t: v.literal('removeBot'), team, seat: v.number() }),
  v.object({ t: v.literal('kick'), userId: v.string() }),
  v.object({ t: v.literal('unseat'), userId: v.string() }),
  v.object({ t: v.literal('substitute'), userId: v.string(), by: v.string() }),
  v.object({ t: v.literal('chat'), channel: v.picklist(['public', 'players', 'team0', 'team1']), text: v.string() }),
  v.object({ t: v.literal('prop'), to: v.string(), kind: v.picklist(PROP_KINDS) }),
  v.object({ t: v.literal('emote'), kind: v.picklist(EMOTE_KINDS) }),
  v.object({ t: v.literal('mute'), userId: v.string(), muted: v.boolean() }),
  v.object({ t: v.literal('transferHost'), userId: v.string() }),
  v.object({ t: v.literal('leave') }),
  v.object({
    t: v.literal('aiControl'),
    op: v.picklist(['pause', 'resume', 'stop', 'back', 'forward', 'play', 'enterCyber', 'exitCyber']),
    x: v.optional(v.number()),
    y: v.optional(v.number()),
  }),
  v.object({ t: v.literal('alive') }),
  v.object({
    t: v.literal('botResult'),
    id: v.string(),
    x: v.number(),
    y: v.number(),
    winrate: v.optional(v.number()),
    speed: v.optional(v.number()),
  }),
  v.object({ t: v.literal('ping') }),
]);

export type ClientMessage = v.InferOutput<typeof ClientMessageSchema>;

/** 校验入站消息：合格返回消息，否则返回 null */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  const r = v.safeParse(ClientMessageSchema, raw);
  return r.success ? r.output : null;
}
