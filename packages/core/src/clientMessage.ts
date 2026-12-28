import { z } from 'zod';
import { isBotLevel, type BotLevel } from './bot.ts';
import type { ConfigPatch } from './config.ts';
import type { OpeningAction } from './opening.ts';
import { EMOTE_KINDS, PROP_KINDS, type FreeOp } from './protocol.ts';

/**
 * 客户端 → 服务端的 WebSocket 消息。`ClientMessage` 类型由这里的 schema 推出，protocol.ts 只转出类型，网页不会打包 zod。
 * 服务端收到后先过 parseClientMessage：字段缺了、类型不对、枚举值不认识都整条丢掉；多出来的字段删掉。
 * 这里只管形状，坐标在不在棋盘上、有没有权限仍由 Room 判断。
 */

const int = z.number().int();
const team = z.union([z.literal(0), z.literal(1)]);
const point = z.object({ x: int, y: int });
const stone = z.enum(['black', 'white']);
const botLevel = z.custom<BotLevel>(isBotLevel);
/** 房间设置补丁：applyConfigPatch 逐项检查、不认识的项不用，这里只要求是个对象 */
const configPatch = z.custom<ConfigPatch>((x) => typeof x === 'object' && x !== null && !Array.isArray(x));

const openingAction: z.ZodType<OpeningAction> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('place'), points: z.array(point), count: int.optional() }),
  z.object({ type: z.literal('color'), stone }),
  z.object({ type: z.literal('swap2'), choice: z.enum(['black', 'white', 'more']), points: z.array(point).optional() }),
  z.object({ type: z.literal('offer'), points: z.array(point) }),
  z.object({ type: z.literal('pick'), point }),
]);

const freeOp: z.ZodType<FreeOp> = z.discriminatedUnion('op', [
  z.object({ op: z.literal('play'), x: int, y: int }),
  z.object({ op: z.literal('back') }),
  z.object({ op: z.literal('reset') }),
]);

export const clientMessageSchema = z.discriminatedUnion('t', [
  /** avatar：头像（AVATARS 里的一个，空 = 默认的名字首字）；rapfi：这台设备能跑 Rapfi 网页版（能帮机器人算困难、大师）；key：设备钥匙 */
  z.object({ t: z.literal('hello'), v: z.number(), userId: z.string(), nickname: z.string(), avatar: z.string().optional(), rapfi: z.boolean().optional(), multi: z.boolean().optional(), key: z.string().optional() }),
  z.object({ t: z.literal('join'), roomId: z.string(), uiMode: z.enum(['simple', 'full']).optional() }),
  z.object({ t: z.literal('rename'), nickname: z.string(), avatar: z.string().optional() }),
  z.object({ t: z.literal('sit'), team, seat: int }),
  z.object({ t: z.literal('stand') }),
  z.object({ t: z.literal('ready'), ready: z.boolean() }),
  z.object({ t: z.literal('config'), patch: configPatch }),
  /** 座位上的非房主：提议改规则（不能改人数），发起投票 */
  z.object({ t: z.literal('propose'), patch: configPatch }),
  /** 回应改规则投票：座位上的真人投票；房主不论在不在座，同意直接通过、拒绝直接否决 */
  z.object({ t: z.literal('vote'), accept: z.boolean() }),
  z.object({ t: z.literal('start') }),
  z.object({ t: z.literal('move'), x: int, y: int }),
  /** 搅局：点一个位置（选好点、放干扰点、猜点，由现在的步骤决定）。key 是 DuoView.key */
  z.object({ t: z.literal('duoPoint'), key: z.string(), x: int, y: int }),
  /** 搅局：棋盘遮着时点了「放置」（开始想），或「不放置」（放弃这一步） */
  z.object({ t: z.literal('duoReady'), key: z.string(), place: z.boolean() }),
  /** 搅局：放干扰点时先点了哪里（还没确定），只给队友看 */
  z.object({ t: z.literal('duoAim'), key: z.string(), x: int, y: int }),
  /** 搅局：用 🛡️ 消除 (x, y) 的禁点 */
  z.object({ t: z.literal('duoPower'), key: z.string(), x: int.optional(), y: int.optional() }),
  /** 认输：单人队立即生效，多人队需要同队在线队员都同意 */
  z.object({ t: z.literal('resign') }),
  /** 托管：on 开 / 关；premium 用高级托管（后台开了才有） */
  z.object({ t: z.literal('auto'), on: z.boolean(), premium: z.boolean().optional() }),
  /** 请求悔棋 / 提和：任意回合都行（悔棋撤回到本队最近一手），对方任意一人同意即可 */
  z.object({ t: z.literal('undo') }),
  z.object({ t: z.literal('draw') }),
  /** 回应当前的请求 */
  z.object({ t: z.literal('answer'), accept: z.boolean() }),
  /** 开局阶段的操作（摆子、选颜色、Swap2 选择、打点、选点），由轮到的队员发出 */
  z.object({ t: z.literal('opening'), action: openingAction }),
  /**
   * 局后摆棋（只在没有对局时，只有座位上的人）：见 FreeOp。
   * rev 是自己看到的自由棋盘版本号；和服务器当前版本不一样说明别人先动了，这次操作丢掉（错误码 stale）。
   */
  z.object({ t: z.literal('free'), op: freeOp, rev: int }),
  /** 房主或该队队长（1 号位）：在空座位上添加机器人（只能在对局开始前） */
  z.object({ t: z.literal('addBot'), team, seat: int, level: botLevel }),
  /** 房主或该队队长：移除座位上的机器人 */
  z.object({ t: z.literal('removeBot'), team, seat: int }),
  z.object({ t: z.literal('kick'), userId: z.string() }),
  /** 房主或该队队长：把座位上的真人请回观战席（只在没有对局时） */
  z.object({ t: z.literal('unseat'), userId: z.string() }),
  /** 房主：对局中掉线超过 60 秒的队员由一位在线观众接替 */
  z.object({ t: z.literal('substitute'), userId: z.string(), by: z.string() }),
  z.object({ t: z.literal('chat'), channel: z.enum(['public', 'players', 'team0', 'team1']), text: z.string() }),
  /** 互动道具：扔给房间里的某个人（座位上的人、机器人或观众） */
  z.object({ t: z.literal('prop'), to: z.string(), kind: z.enum(PROP_KINDS) }),
  /** 发表情：自己的头像变成表情动画 */
  z.object({ t: z.literal('emote'), kind: z.enum(EMOTE_KINDS as [(typeof EMOTE_KINDS)[number], ...(typeof EMOTE_KINDS)[number][]]) }),
  /** 房主：禁言 / 解除禁言 */
  z.object({ t: z.literal('mute'), userId: z.string(), muted: z.boolean() }),
  z.object({ t: z.literal('transferHost'), userId: z.string() }),
  z.object({ t: z.literal('leave') }),
  /** 房主：纯 AI 对局（赛博斗蛐蛐）控制：暂停 / 继续 / 停止 / 后退 / 前进 / 暂停时摆子 */
  z.object({ t: z.literal('aiControl'), op: z.enum(['pause', 'resume', 'stop', 'back', 'forward', 'play', 'enterCyber', 'exitCyber']), x: int.optional(), y: int.optional() }),
  /** 点“我还在”：房间闲置解散预告时续期 */
  z.object({ t: z.literal('alive') }),
  /** 替机器人算好的一步（回应 botJob）；winrate 是机器人一方的胜率，speed 是这台设备每秒算多少步；ease 是拟人机器人这手有多显然（0–1），服务器按它定想多久 */
  z.object({ t: z.literal('botResult'), id: z.string(), x: int, y: int, winrate: z.number().optional(), speed: z.number().optional(), ease: z.number().optional() }),
  z.object({ t: z.literal('ping') }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;

/** 校验收到的消息：合格返回整理好的消息（多余的字段已删掉），不合格返回 null */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  const r = clientMessageSchema.safeParse(raw);
  return r.success ? r.data : null;
}
