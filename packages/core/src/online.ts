/** 后台「在线玩家」页的一行：谁、在哪、在干什么。时间都是到现在的秒数 */
export interface OnlinePlayer {
  /** 账号编号的前 8 位，名字会重，靠它区分 */
  no: string;
  /** 自己起的名字；没起过是空的 */
  name: string;
  /** 正看着的页面（站内网址）；只有房间连着、页面没在看时是空的 */
  path: string;
  /** 页面自己报的细节，比如「第 3 级」 */
  doing: string;
  /** 在房间里时，服务器查到的情况 */
  room: OnlineRoom | null;
  /** 在这一页待了多久、这次来了多久、多久没操作；不知道是 null */
  hereSec: number | null;
  cameSec: number | null;
  idleSec: number | null;
  /** IP 查到的地区，比如「广东 深圳」；查不到是空的 */
  region: string;
  /** 比如「iPhone · 微信」 */
  device: string;
}

export interface OnlineRoom {
  id: string;
  playing: boolean;
  /** 坐在座位上；不是就是观战 */
  seated: boolean;
  rule: string;
  moves: number;
  /** 对面座位上的名字 */
  against: string[];
}
