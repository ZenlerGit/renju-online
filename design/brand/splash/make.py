"""群弈五子棋开屏动画：生成三版 Lottie JSON（v1-gather / v2-moves / v3-four）。
标语「赫兹出品 · 必属精品」画成矢量（字形来自 slogan-glyphs.json，见 glyphs.py），不依赖手机字体。

用法：python3 design/brand/splash/make.py。改时间、颜色或终点位置后重跑。
画面 390×844（网页的 CSS 像素，和 App 里 WebView 内容区一样大，不含状态栏），60 帧/秒。
最后一帧：背景变成首页底色，图标缩成 30px，停在首页顶栏图标的位置（TARGET）。
"""
import json, math
from pathlib import Path

OUT = Path(__file__).resolve().parent
W, H, FR = 390, 844, 60
CENTER = (195, 400)          # 图标在画面里的位置（大图标阶段）
BIG = 200                    # 大图标边长 px
TARGET = (31, 34)            # 首页顶栏图标中心：左边距 16 + 半个图标 15；上边距 12 + 半个顶栏 22
SMALL = 30                   # 首页顶栏图标边长 px

INK, WALNUT, GOLD, CREAM, AMBER, RING = '#1C1B19', '#5C3A1E', '#C9A46A', '#FBF8F1', '#F2B84B', '#FF6B4F'
PAPER = '#F5F2EB'
BLUE, ORANGE = '#74AAFF', '#FFB76B'

# 和 scripts/brand-icons.py 同一套棋盘：100×100，这里换成以中心为原点
O, S, R = 16, 8.5, 4.1
HS = [(0, y) for y in range(2, 7)] + [(3, y) for y in range(2, 7)] + [(1, 4), (2, 4)]
ZS = [(x, 3) for x in range(5, 9)] + [(7, 4), (6, 5)] + [(x, 6) for x in range(5, 9)]
LAST = (8, 6)


def gp(i):
    return O + S * i - 50


def rgb(h, a=1):
    h = h.lstrip('#')
    return [round(int(h[i:i + 2], 16) / 255, 4) for i in (0, 2, 4)] + [a]


EASE = {'i': {'x': .3, 'y': 1}, 'o': {'x': .5, 'y': 0}}       # 先快后慢
INOUT = {'i': {'x': .6, 'y': 1}, 'o': {'x': .4, 'y': 0}}       # 两头慢
LIN = {'i': {'x': 1, 'y': 1}, 'o': {'x': 0, 'y': 0}}


def st(v):
    return {'a': 0, 'k': v}


def anim(keys, ease=EASE):
    """keys: [(帧, 值), ...]，值是数或列表"""
    out = []
    for n, (t, v) in enumerate(keys):
        k = {'t': t, 's': v if isinstance(v, list) else [v]}
        if n < len(keys) - 1:
            k.update(ease)
        out.append(k)
    return {'a': 1, 'k': out}


def tr(p=None, s=None, o=None, r=None):
    return {'ty': 'tr', 'p': p or st([0, 0]), 'a': st([0, 0]), 's': s or st([100, 100]), 'r': r or st(0), 'o': o or st(100), 'sk': st(0), 'sa': st(0)}


def fill(c):
    return {'ty': 'fl', 'c': c if isinstance(c, dict) else st(rgb(c)), 'o': st(100), 'r': 1}


def stroke(c, w):
    return {'ty': 'st', 'c': st(rgb(c)), 'o': st(100), 'w': st(w), 'lc': 2, 'lj': 2}


def ellipse(d):
    return {'ty': 'el', 'p': st([0, 0]), 's': st([d, d]), 'd': 1}


def rect(w, h, r=0, p=(0, 0)):
    return {'ty': 'rc', 'p': st(list(p)), 's': st([w, h]), 'r': st(r), 'd': 1}


def line(a, b):
    return {'ty': 'sh', 'ks': st({'c': False, 'v': [list(a), list(b)], 'i': [[0, 0], [0, 0]], 'o': [[0, 0], [0, 0]]})}


def group(items, t=None):
    return {'ty': 'gr', 'it': items + [t or tr()]}


def ks(p=None, s=None, o=None, r=None):
    return {'o': o or st(100), 'r': r or st(0), 'p': p or st([0, 0, 0]), 'a': st([0, 0, 0]), 's': s or st([100, 100, 100])}


def layer(ind, name, shapes, op, ks_=None, parent=None):
    L = {'ddd': 0, 'ind': ind, 'ty': 4, 'nm': name, 'sr': 1, 'ks': ks_ or ks(), 'ao': 0, 'shapes': shapes, 'ip': 0, 'op': op, 'st': 0, 'bm': 0}
    if parent:
        L['parent'] = parent
    return L


def null(ind, op, p, s):
    return {'ddd': 0, 'ind': ind, 'ty': 3, 'nm': 'icon', 'sr': 1, 'ks': ks(p=p, s=s), 'ao': 0, 'ip': 0, 'op': op, 'st': 0, 'bm': 0}


def board_shapes(trim=None):
    e = gp(8)
    lines = [line((gp(0), gp(i)), (e, gp(i))) for i in range(9)] + [line((gp(i), gp(0)), (gp(i), e)) for i in range(9)]
    grid = lines + ([{'ty': 'tm', 's': st(0), 'e': trim, 'o': st(0), 'm': 1}] if trim else []) + [stroke(GOLD, .8)]
    edge = [rect(e - gp(0), e - gp(0))] + ([{'ty': 'tm', 's': st(0), 'e': trim, 'o': st(0), 'm': 1}] if trim else []) + [stroke(GOLD, 1.6)]
    stars = [group([ellipse(3), fill(GOLD)], tr(p=st([gp(x), gp(y)]))) for x, y in ((2, 2), (6, 2), (2, 6), (4, 4))]
    return [group(stars), group(edge), group(grid),
            group([rect(84, 84, 14), fill(WALNUT)]), group([rect(100, 100, 22), fill(INK)])]


def stones_final():
    return [((x, y), CREAM) for x, y in HS] + [((x, y), AMBER) for x, y in ZS]


def bg(op, t0, t1):
    return layer(99, 'bg', [group([rect(W, H, 0, (W / 2, H / 2)), fill(anim([(t0, rgb(INK)), (t1, rgb(PAPER))], INOUT))])], op)


def move_up(t0, t1):
    p = anim([(0, [*CENTER, 0]), (t0, [*CENTER, 0]), (t1, [*TARGET, 0])], INOUT)
    s = anim([(0, [BIG, BIG, 100]), (t0, [BIG, BIG, 100]), (t1, [SMALL, SMALL, 100])], INOUT)
    return p, s


def ring_layer(op, t0, parent):
    g = group([ellipse(12.6), stroke(RING, 1.7)],
              tr(p=st([gp(LAST[0]), gp(LAST[1])]), s=anim([(0, [0, 0]), (t0, [0, 0]), (t0 + 8, [125, 125]), (t0 + 14, [100, 100])])))
    return layer(2, 'ring', [g], op, parent=parent)


GLYPHS = json.loads((OUT / 'slogan-glyphs.json').read_text(encoding='utf-8'))
SLOGAN = '赫兹出品必属精品'
SLOGAN_Y, SLOGAN_SIZE, SLOGAN_GAP = 572, 20, 8


def glyph_shapes(ch):
    """一个字的轮廓，原点在字的中心"""
    u = GLYPHS['unitsPerEm']
    k = SLOGAN_SIZE / u

    def pt(x, y):
        return [round((x - u / 2) * k, 2), round(-(y - u * .38) * k, 2)]

    out = []
    for c in GLYPHS['glyphs'][ch]:
        v = [pt(*seg[0]) for seg in c]
        o = [[round(a - b, 2) for a, b in zip(pt(*seg[1]), v[j])] for j, seg in enumerate(c)]
        i = [[round(a - b, 2) for a, b in zip(pt(*c[j - 1][2]), v[j])] for j in range(len(c))]
        out.append({'ty': 'sh', 'ks': st({'c': True, 'v': v, 'i': i, 'o': o})})
    return out


def slogan_x():
    left = 4 * SLOGAN_SIZE + 3 * SLOGAN_GAP
    dot = 28
    x0 = W / 2 - (2 * left + dot) / 2
    xs = [x0 + SLOGAN_SIZE / 2 + (SLOGAN_SIZE + SLOGAN_GAP) * k for k in range(4)]
    xs += [x0 + left + dot + SLOGAN_SIZE / 2 + (SLOGAN_SIZE + SLOGAN_GAP) * k for k in range(4)]
    return xs, x0 + left + dot / 2


def slogan_layer(op, mode, t0, fade):
    """mode: drop 一个个弹出；meet 左右两半从两边合拢。fade：(开始, 结束) 淡出"""
    xs, dotx = slogan_x()
    items = []
    for k, (ch, x) in enumerate(zip(SLOGAN, xs)):
        if mode == 'meet':
            dx = -110 if k < 4 else 110
            p = anim([(0, [x + dx, SLOGAN_Y]), (t0, [x + dx, SLOGAN_Y]), (t0 + 24, [x, SLOGAN_Y])])
            o = anim([(0, 0), (t0, 0), (t0 + 14, 100)])
            sc = st([100, 100])
        else:
            t = t0 + 4 * k
            p = st([x, SLOGAN_Y])
            o = anim([(0, 0), (t, 0), (t + 4, 100)])
            sc = anim([(0, [0, 0]), (t, [0, 0]), (t + 6, [118, 118]), (t + 10, [100, 100])])
        items.append(group(glyph_shapes(ch) + [fill(GOLD)], tr(p=p, s=sc, o=o)))
    dt = t0 + (24 if mode == 'meet' else 16)
    items.append(group([ellipse(4), fill(GOLD)], tr(p=st([dotx, SLOGAN_Y]), s=anim([(0, [0, 0]), (dt, [0, 0]), (dt + 8, [100, 100])]))))
    return layer(98, 'slogan', items, op, ks(o=anim([(0, 100), (fade[0], 100), (fade[1], 0)], INOUT)))


def comp(name, op, layers):
    return {'v': '5.7.4', 'fr': FR, 'ip': 0, 'op': op, 'w': W, 'h': H, 'nm': name, 'ddd': 0, 'assets': [], 'layers': layers}


def v1():
    """多人汇聚：四路棋子从四边进来，绕中心转一圈，落进棋盘拼成 Hz，再上移到顶栏"""
    op = 156
    p, s = move_up(118, 150)
    team = [BLUE, ORANGE, CREAM, AMBER]
    dirs = [(0, -260), (260, 0), (0, 260), (-260, 0)]
    items = []
    stones = stones_final()
    n = len(stones)
    for k, ((x, y), col) in enumerate(stones):
        a = 2 * math.pi * k / n - math.pi / 2
        ring = [round(60 * math.cos(a), 2), round(60 * math.sin(a), 2)]
        dx, dy = dirs[k % 4]
        start = [ring[0] + dx, ring[1] + dy]
        pos = anim([(0, start), (26, ring), (50, ring), (86, [gp(x), gp(y)])], INOUT)
        c = anim([(0, rgb(team[k % 4])), (50, rgb(team[k % 4])), (86, rgb(col))], LIN)
        items.append(group([ellipse(2 * R), fill(c)], tr(p=pos)))
    stones_l = layer(3, 'stones', items, op, ks(r=anim([(0, 0), (10, 0), (86, 360)], INOUT)), parent=1)
    board_l = layer(4, 'board', [group(board_shapes(anim([(84, 0), (104, 100)])))], op,
                    ks(s=anim([(0, [0, 0, 100]), (78, [0, 0, 100]), (90, [108, 108, 100]), (98, [100, 100, 100])]), o=anim([(0, 0), (78, 0), (86, 100)])), parent=1)
    return comp('v1-gather', op, [null(1, op, p, s), ring_layer(op, 104, 1), stones_l, board_l, slogan_layer(op, 'drop', 30, (110, 124)), bg(op, 118, 150)])


def v2():
    """轮流落子：棋盘先出来，几方轮流一颗颗落子摆出 Hz，最后一手亮红圈，再上移"""
    op = 156
    p, s = move_up(122, 152)
    hs = [((x, y), CREAM) for x, y in HS]
    zs = [((x, y), AMBER) for x, y in ZS if (x, y) != LAST]
    order = []
    for k in range(max(len(hs), len(zs))):
        if k < len(hs):
            order.append(hs[k])
        if k < len(zs):
            order.append(zs[k])
    order.append((LAST, AMBER))
    items = []
    for k, ((x, y), col) in enumerate(order):
        t = round(30 + 3.2 * k)
        sc = anim([(0, [0, 0]), (t, [0, 0]), (t + 5, [125, 125]), (t + 9, [100, 100])])
        pos = anim([(0, [gp(x), gp(y) - 5]), (t, [gp(x), gp(y) - 5]), (t + 6, [gp(x), gp(y)])])
        items.append(group([ellipse(2 * R), fill(col)], tr(p=pos, s=sc)))
    stones_l = layer(3, 'stones', items, op, parent=1)
    board_l = layer(4, 'board', [group(board_shapes(anim([(6, 0), (30, 100)])))], op,
                    ks(s=anim([(0, [60, 60, 100]), (18, [100, 100, 100])]), o=anim([(0, 0), (12, 100)])), parent=1)
    return comp('v2-moves', op, [null(1, op, p, s), ring_layer(op, 110, 1), stones_l, board_l, slogan_layer(op, 'drop', 66, (116, 130)), bg(op, 122, 152)])


def v3():
    """四方来客：四颗大棋子从四边撞到中心，炸开成 Hz 图标，再上移（2 秒）"""
    op = 120
    p, s = move_up(84, 116)
    big = []
    for col, (dx, dy) in zip([BLUE, ORANGE, CREAM, AMBER], [(0, -230), (230, 0), (0, 230), (-230, 0)]):
        end = [dx * .08, dy * .08]
        pos = anim([(0, [dx, dy]), (34, end)], EASE)
        sc = anim([(0, [100, 100]), (34, [100, 100]), (44, [0, 0])], INOUT)
        big.append(group([ellipse(26), fill(col)], tr(p=pos, s=sc)))
    big_l = layer(5, 'players', big, op, ks(r=anim([(0, -40), (44, 0)], EASE)), parent=1)
    items = []
    for k, ((x, y), col) in enumerate(stones_final()):
        t = 40 + (k % 6)
        pos = anim([(0, [0, 0]), (t, [0, 0]), (t + 18, [gp(x), gp(y)])], EASE)
        sc = anim([(0, [0, 0]), (t, [0, 0]), (t + 6, [100, 100])])
        items.append(group([ellipse(2 * R), fill(col)], tr(p=pos, s=sc)))
    stones_l = layer(3, 'stones', items, op, parent=1)
    board_l = layer(4, 'board', [group(board_shapes())], op,
                    ks(s=anim([(0, [0, 0, 100]), (40, [0, 0, 100]), (50, [110, 110, 100]), (58, [100, 100, 100])])), parent=1)
    return comp('v3-four', op, [null(1, op, p, s), ring_layer(op, 66, 1), stones_l, board_l, big_l, slogan_layer(op, 'meet', 44, (80, 94)), bg(op, 84, 116)])


if __name__ == '__main__':
    for f in (v1, v2, v3):
        c = f()
        (OUT / f'{c["nm"]}.json').write_text(json.dumps(c, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
