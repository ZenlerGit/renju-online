import type { OrderRow } from '@renju/core';

/**
 * 支付渠道的接口。现在只有假支付（点了直接到账）；以后接微信支付、小游戏虚拟支付时，各写一个实现：
 * start 返回给前端拉起支付要的参数，渠道回调到 /api/econ/pay/notify/<id> 时用 verify 验签，
 * 验过的交给 EconomyService.completeOrder，同一张单只到账一次。
 */
export interface PayProvider {
  readonly id: string;
  /** 下单后给前端的东西；done 为真表示已经付完（假支付） */
  start(order: OrderRow): Promise<{ done: boolean; params?: Record<string, unknown> }>;
  /** 渠道回调：验签，返回是哪张单、付没付成、渠道那边的单号；验不过返回 null */
  verify(body: string, headers: Record<string, string | undefined>): Promise<{ orderId: string; ok: boolean; ref: string } | null>;
}

export const fakePay: PayProvider = {
  id: 'fake',
  async start() {
    return { done: true };
  },
  async verify() {
    return null;
  },
};
