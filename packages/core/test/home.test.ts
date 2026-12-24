import { describe, expect, it } from 'vitest';
import { checkFunPosition, DEFAULT_HOME_CONFIG, fixLink, fixPicture, parseFunCode, homePagePath, homeVisible, normalizeHome, normalizeNewsInput, normalizeSiteConfig, parseNewsBody } from '../src/index.ts';

describe('首页设置', () => {
  it('没存过用出厂的，旧站点配置也补上', () => {
    expect(normalizeHome(undefined)).toEqual(DEFAULT_HOME_CONFIG);
    expect(normalizeSiteConfig({}).home).toEqual(DEFAULT_HOME_CONFIG);
  });

  it('丢掉认不出的跳转和不许的参数，站外链接只许 https', () => {
    const h = normalizeHome({
      carousel: {
        intervalSeconds: 99,
        items: [
          { id: 'a', title: '站外', link: { kind: 'url', url: 'http://x.com' } },
          { id: 'b', title: '建房', link: { kind: 'page', target: 'create', params: { rule: 'renju', evil: '1' } } },
          { id: 'b', title: '重复', link: { kind: 'page', target: 'battle' } },
          { id: 'c', title: '没这页', link: { kind: 'page', target: 'nope' } },
        ],
      },
      quick: [{ id: 'q', name: '一个很长的名字', link: { kind: 'news', id: 'n-0123456789ab' }, icon: { kind: 'builtin', name: 'bad' } }],
    });
    expect(h.carousel.intervalSeconds).toBe(30);
    expect(h.carousel.items.map((x) => x.id)).toEqual(['b']);
    expect(h.carousel.items[0]!.link).toEqual({ kind: 'page', target: 'create', params: { rule: 'renju' } });
    expect(h.quick[0]!.name).toBe('一个很长');
    expect(h.quick[0]!.icon).toEqual({ kind: 'builtin', name: 'grid' });
  });

  it('按时间和模式显示', () => {
    const base = { enabled: true, audience: { full: true, simple: false } };
    expect(homeVisible(base, 'full', 100)).toBe(true);
    expect(homeVisible(base, 'simple', 100)).toBe(false);
    expect(homeVisible({ ...base, startAt: 200 }, 'full', 100)).toBe(false);
    expect(homeVisible({ ...base, endAt: 100 }, 'full', 100)).toBe(false);
  });

  it('站内地址带上参数', () => {
    expect(homePagePath({ kind: 'page', target: 'create', params: { rule: 'renju' } })).toBe('/battle?create=1&rule=renju');
    expect(homePagePath({ kind: 'page', target: 'endgame' })).toBe('/endgame');
  });

  it('站内网址：收站内的页面，不收站外、后台和接口', () => {
    for (const path of ['/', '/learn/c/l-base-1', '/p/12345678', '/plaza?kind=vct&rule=renju', '/r/123456', '/me/games']) expect(fixLink({ kind: 'path', path })).toEqual({ kind: 'path', path });
    for (const path of ['', 'learn', '//evil.com', '/\\evil.com', '/manage', '/manage?p=home', '/debug/room', '/api/site', '/a b', 'https://x.com/', 'javascript:alert(1)']) expect(fixLink({ kind: 'path', path })).toBeNull();
    const code = 'h8i9'.repeat(40);
    expect(fixLink({ kind: 'page', target: 'study', params: { code } })).toEqual({ kind: 'page', target: 'study', params: { code } });
  });

  it('配图认站内插画；出厂那道 HZ 题是合格的趣味 VCF', () => {
    expect(fixPicture({ kind: 'art', name: 'master' })).toEqual({ kind: 'art', name: 'master' });
    expect(fixPicture({ kind: 'art', name: 'nope' })).toBeNull();
    const pic = DEFAULT_HOME_CONFIG.carousel.items.find((x) => x.id === 'c-custom')!.picture!;
    const pos = parseFunCode(pic.kind === 'board' ? pic.code : '')!;
    expect(checkFunPosition(pos, 'renju', 'black')).toBeNull();
  });

  it('资讯：没标题不收，看正文但没跳转就看正文', () => {
    expect(normalizeNewsInput({ title: ' ' })).toBeNull();
    const n = normalizeNewsInput({ title: '上线了', open: 'link', button: { text: '去试试', link: { kind: 'page', target: 'battle' } } })!;
    expect(n.open).toBe('body');
    expect(n.button).toEqual({ text: '去试试', link: { kind: 'page', target: 'battle' } });
  });

  it('正文拆成段落、小棋盘和图片', () => {
    expect(parseNewsBody('第一段 **加粗**\n第二行\n\n[棋盘 h8i9]\n后面\n\n[图片 0123456789abcdef.png]\n[图片 ../x.png]')).toEqual([
      { kind: 'p', text: '第一段 **加粗**\n第二行' },
      { kind: 'board', code: 'h8i9' },
      { kind: 'p', text: '后面' },
      { kind: 'image', file: '0123456789abcdef.png' },
      { kind: 'p', text: '[图片 ../x.png]' },
    ]);
  });
});
