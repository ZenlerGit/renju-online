import type { OnlinePlayer } from '@renju/core';

/** 把一个人的位置写成人话：where 是分布里的哪一组，what 是具体在干什么 */
export interface Spot {
  where: string;
  what: string;
}

const ENDGAME: Record<string, string> = {
  vcf_practice: 'VCF 练习',
  challenge: 'VCF 限时挑战',
  result: 'VCF 挑战结算',
  sanshou: 'VCT',
  pk_lobby: '好友 PK 大厅',
  pk_room: '好友 PK 房间',
  pk_play: '好友 PK 对战',
  pk_result: '好友 PK 结算',
};

/** 从上往下，第一条对上的算；what 里有页面自己报的细节时接在后面 */
const PAGES: [RegExp, string, string | ((m: RegExpMatchArray, q: URLSearchParams) => string)][] = [
  [/^\/$/, '首页', '看首页'],
  [/^\/battle$/, '好友对战', '看房间列表'],
  [/^\/match$/, '匹配', (_, q) => (q.get('go') === '1' ? '等对手' : '选规则')],
  [/^\/shop$/, '商城', '逛商城'],
  [/^\/practice$/, '练习', '选练什么'],
  [/^\/(?:endgame|vcf)$/, '残局', (_, q) => ENDGAME[q.get('s') ?? (q.has('puzzle') ? 'vcf_practice' : q.has('pk') ? 'pk_room' : q.get('tab') === 'pk' ? 'pk_lobby' : '')] ?? '残局主页'],
  [/^\/study$/, '复盘推演', (_, q) => (q.has('my') ? '看存的棋谱' : q.has('code') ? '看一局棋' : '自己摆棋')],
  [/^\/learn$/, '学习', '选学什么'],
  [/^\/learn\/basics$/, '学习', '基础知识目录'],
  [/^\/learn\/c\//, '学习', '上课'],
  [/^\/learn\/t$/, '学习', '看名词'],
  [/^\/learn\/starter$/, '学习', '新手必学目录'],
  [/^\/learn\/starter\//, '学习', '新手必学'],
  [/^\/learn\/kifu$/, '学习', '自己的谱'],
  [/^\/learn\/kifu\//, '学习', '看自己的谱'],
  [/^\/learn\/(?:o\/|book\/[^/]+\/[^/]+\/)/, '学习', '练开局'],
  [/^\/learn\/book/, '学习', '开局目录'],
  [/^\/plaza$/, '玩家出题', '逛题目广场'],
  [/^\/p\/new$/, '玩家出题', '出题'],
  [/^\/p\/(\d{8})\/answers$/, '玩家出题', (m) => `看题 ${m[1]} 收到的答案`],
  [/^\/p\/(\d{8})\/review\//, '玩家出题', (m) => `批改题 ${m[1]}`],
  [/^\/p\/(\d{8})\/result\//, '玩家出题', (m) => `看题 ${m[1]} 的结果`],
  [/^\/p\/(\d{8})$/, '玩家出题', (m) => `做题 ${m[1]}`],
  [/^\/news/, '资讯', '看资讯'],
  [/^\/me$/, '我的', '看「我的」'],
  [/^\/me\/records$/, '我的', '看战绩'],
  [/^\/me\/games$/, '我的', '看我的棋谱'],
  [/^\/me\/favorites$/, '我的', '看收藏'],
  [/^\/me\/puzzles$/, '我的', '看残局、错题本'],
  [/^\/me\/account$/, '我的', '账号'],
  [/^\/r\/\d{6}$/, '房间', '看历史对局'],
];

export function spotOf(p: Pick<OnlinePlayer, 'path' | 'doing' | 'room'>): Spot {
  const r = p.room;
  if (r) {
    const moves = r.playing ? ` · 第 ${r.moves} 手` : '';
    if (!r.seated) return { where: '观战', what: r.playing ? `看${r.rule}${moves}` : `等开局 · ${r.rule}` };
    const vs = r.against.length ? ` · 对 ${r.against.join('、')}` : '';
    return r.playing ? { where: '对局中', what: `${r.rule}${moves}${vs}` } : { where: '房间等人', what: `${r.rule}${vs}` };
  }
  const u = new URL(p.path, 'http://local');
  const path = u.pathname.replace(/\/+$/, '') || '/';
  for (const [re, where, what] of PAGES) {
    const m = path.match(re);
    if (m) return { where, what: [typeof what === 'string' ? what : what(m, u.searchParams), p.doing].filter(Boolean).join(' · ') };
  }
  return { where: '其他', what: path };
}

/** 秒数写成「刚刚、3 分钟、1 小时 5 分」 */
export function span(sec: number): string {
  const m = Math.floor(sec / 60);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟`;
  return `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}`;
}
