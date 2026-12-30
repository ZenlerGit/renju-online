import { describe, expect, it } from 'vitest';
import { span, spotOf } from '../src/pages/admin/onlineText.ts';

const on = (path: string, doing = '') => spotOf({ path, doing, room: null });
const room = { id: '123456', playing: true, seated: true, rule: '有禁手', moves: 23, against: ['困难机器人'] };

describe('在线玩家的位置写成人话', () => {
  it('各页', () => {
    expect(on('/')).toEqual({ where: '首页', what: '看首页' });
    expect(on('/match?go=1')).toEqual({ where: '匹配', what: '等对手' });
    expect(on('/endgame')).toEqual({ where: '残局', what: '残局主页' });
    expect(on('/endgame?s=vcf_practice&lv=3&p=17', '第 3 级')).toEqual({ where: '残局', what: 'VCF 练习 · 第 3 级' });
    expect(on('/endgame?puzzle=gq-1').what).toBe('VCF 练习');
    expect(on('/endgame?pk=123456').what).toBe('好友 PK 房间');
    expect(on('/study?code=h8')).toEqual({ where: '复盘推演', what: '看一局棋' });
    expect(on('/learn/book/D1/-/h8', '花月').what).toBe('练开局 · 花月');
    expect(on('/learn/book/D1').what).toBe('开局目录');
    expect(on('/p/12345678/answers').what).toBe('看题 12345678 收到的答案');
    expect(on('/没见过').where).toBe('其他');
  });
  it('房间里', () => {
    expect(spotOf({ path: '/r/123456', doing: '', room })).toEqual({ where: '对局中', what: '有禁手 · 第 23 手 · 对 困难机器人' });
    expect(spotOf({ path: '', doing: '', room: { ...room, seated: false, against: [] } })).toEqual({ where: '观战', what: '看有禁手 · 第 23 手' });
    expect(spotOf({ path: '/r/123456', doing: '', room: { ...room, playing: false, against: [] } })).toEqual({ where: '房间等人', what: '有禁手' });
    expect(on('/r/123456?g=1')).toEqual({ where: '房间', what: '看历史对局' });
  });
  it('时间', () => {
    expect([span(20), span(200), span(3900), span(7200)]).toEqual(['刚刚', '3 分钟', '1 小时 5 分', '2 小时']);
  });
});
