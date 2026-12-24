/**
 * 拟人机器人的「性格」：一份纯数据，选点多强、多随意、想多久都由它定。
 * 房间用后台配的一份；换一份就是另一个人，可以跟着账号或匹配档位走。算法在 packages/engine/src/human.ts。
 */
export interface HumanProfile {
  /** 每步算多少（节点数），越大越强 */
  nodes: number;
  /** 引擎每步最多算几秒 */
  maxSeconds: number;
  /** 从引擎的前几个候选里挑 */
  nbest: number;
  /** 随意程度：胜率每亏这么多（0–1），选它的机会约降到三分之一。0 是只走最好的点 */
  looseness: number;
  /** 胜率比最好的点低这么多（0–1）以上就不走 */
  maxLoss: number;
  /** 思考快慢（秒）：越显然的手越快，越难选的越慢，整体按它放大 */
  paceSeconds: number;
  /** 最多想几秒才落子 */
  paceMaxSeconds: number;
}

export const DEFAULT_HUMAN_PROFILE: HumanProfile = { nodes: 8_000, maxSeconds: 6, nbest: 6, looseness: 0.12, maxLoss: 0.2, paceSeconds: 4, paceMaxSeconds: 20 };
