import type { Order } from './store.ts';

/**
 * 支付渠道。接真支付（微信、支付宝）时写一个：start 去渠道下单，把付款要用的东西交给前端；
 * 渠道的回调接口验完签名、核对金额后调 EconomyService.paid(订单号, 渠道流水号, 元)，金币只在那里发。
 */
export interface PayProvider {
  id: string;
  /** 假支付：网页上点一下就算付了 */
  test: boolean;
  start(order: Order): Promise<Record<string, unknown>>;
}

const testPay: PayProvider = { id: 'test', test: true, start: async () => ({}) };

/** 服务器环境变量 ECONOMY_TEST_PAY=1 才有假支付；都没有就不能充值，网页不显示入口 */
export const payProvider = (): PayProvider | null => (process.env.ECONOMY_TEST_PAY === '1' ? testPay : null);
