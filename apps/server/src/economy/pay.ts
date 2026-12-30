import type { Order } from './store.ts';

/**
 * 一种付款方式。接真支付（微信支付、安卓渠道）时加一个：
 * start 去支付平台下单，返回网页调起付款要的参数；平台的到账通知自己开一个接口，验过签名后调 EconomyService.paid。
 */
export interface PayProvider {
  id: string;
  /** 配好了没有，没配好就不显示充值 */
  ready(): boolean;
  start(order: Order): Promise<Record<string, unknown>>;
}

/** 假支付：不收钱，网页上点一下就当付过了；后台「充值」里开了才能用 */
export const fakePay = (on: () => boolean): PayProvider => ({ id: 'fake', ready: on, start: async () => ({ fake: true }) });
