"""群弈五子棋 Hz 标志（墨框胡桃盘）：生成网站、App、安卓和小程序用的图标文件。

用法：python3 scripts/brand-icons.py（需要 Pillow）。改颜色或摆子位置后重跑，再提交生成的文件。
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
INK, WALNUT, GOLD, CREAM, AMBER, RING = '#1C1B19', '#5C3A1E', '#C9A46A', '#FBF8F1', '#F2B84B', '#FF6B4F'

# 9 路棋盘，坐标是 100×100 画布里的位置；H 两竖各是一条五连，z 上下各四颗、斜笔两颗
O, S, R = 16, 8.5, 4.1
H = [(0, y) for y in range(2, 7)] + [(3, y) for y in range(2, 7)] + [(1, 4), (2, 4)]
Z = [(x, 3) for x in range(5, 9)] + [(7, 4), (6, 5)] + [(x, 6) for x in range(5, 9)]
STARS = [(2, 2), (6, 2), (2, 6), (4, 4)]
LAST = (8, 6)


def p(i):
    return O + S * i


def fmt(v):
    return f'{v:g}'


def svg(shape='square', corner=22, scale=1.0):
    """shape: square 圆角方块；circle 圆形头像。scale 把棋盘往中间缩，留出被裁切的余量。"""
    e = p(8)
    grid = ''.join(f'M{fmt(O)} {fmt(p(i))}H{fmt(e)}M{fmt(p(i))} {fmt(O)}V{fmt(e)}' for i in range(9))
    inner = (f'<rect x="8" y="8" width="84" height="84" rx="14" fill="{WALNUT}"/>' if shape == 'square'
             else f'<circle cx="50" cy="50" r="45" fill="{WALNUT}"/>')
    board = (f'<path d="{grid}" fill="none" stroke="{GOLD}" stroke-width=".8"/>'
             f'<rect x="{fmt(O)}" y="{fmt(O)}" width="{fmt(e - O)}" height="{fmt(e - O)}" fill="none" stroke="{GOLD}" stroke-width="1.6"/>'
             + ''.join(f'<circle cx="{fmt(p(x))}" cy="{fmt(p(y))}" r="1.5" fill="{GOLD}"/>' for x, y in STARS)
             + ''.join(f'<circle cx="{fmt(p(x))}" cy="{fmt(p(y))}" r="{R}" fill="{CREAM}"/>' for x, y in H)
             + ''.join(f'<circle cx="{fmt(p(x))}" cy="{fmt(p(y))}" r="{R}" fill="{AMBER}"/>' for x, y in Z)
             + f'<circle cx="{fmt(p(LAST[0]))}" cy="{fmt(p(LAST[1]))}" r="6.3" fill="none" stroke="{RING}" stroke-width="1.7"/>')
    if shape == 'square':
        bg = f'<rect width="100" height="100" rx="{corner}" fill="{INK}"/>'
    else:
        bg = f'<circle cx="50" cy="50" r="50" fill="{INK}"/>'
    if scale != 1.0:
        inner_all = f'<g transform="translate(50 50) scale({scale}) translate(-50 -50)">{inner}{board}</g>'
    else:
        inner_all = inner + board
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">{bg}{inner_all}</svg>\n'


def png(size, shape='square', corner=22, scale=1.0):
    k = 4
    W = size * k
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    u = W / 100

    def t(v):
        return (50 + (v - 50) * scale) * u

    if shape == 'square':
        d.rounded_rectangle([0, 0, W - 1, W - 1], radius=corner * u, fill=INK)
        d.rounded_rectangle([t(8), t(8), t(92), t(92)], radius=14 * u * scale, fill=WALNUT)
    else:
        d.ellipse([0, 0, W - 1, W - 1], fill=INK)
        d.ellipse([t(5), t(5), t(95), t(95)], fill=WALNUT)
    e = p(8)
    lw = max(1, round(.8 * u * scale))
    for i in range(9):
        d.line([t(O), t(p(i)), t(e), t(p(i))], fill=GOLD, width=lw)
        d.line([t(p(i)), t(O), t(p(i)), t(e)], fill=GOLD, width=lw)
    d.rectangle([t(O), t(O), t(e), t(e)], outline=GOLD, width=max(1, round(1.6 * u * scale)))

    def dot(x, y, r, **kw):
        cx, cy, rr = t(p(x)), t(p(y)), r * u * scale
        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], **kw)

    for x, y in STARS:
        dot(x, y, 1.5, fill=GOLD)
    for x, y in H:
        dot(x, y, R, fill=CREAM)
    for x, y in Z:
        dot(x, y, R, fill=AMBER)
    dot(*LAST, 6.3, outline=RING, width=max(1, round(1.7 * u * scale)))
    return img.resize((size, size), Image.LANCZOS)


def vector_drawable():
    """安卓启动图标：108dp，铺满整个画布。"""
    def circle(x, y, r):
        return f'M{x - r:g},{y:g} A{r:g},{r:g} 0 1,0 {x + r:g},{y:g} A{r:g},{r:g} 0 1,0 {x - r:g},{y:g} Z'

    def rr(x0, y0, x1, y1, r):
        return (f'M{x0 + r:g},{y0:g} L{x1 - r:g},{y0:g} A{r:g},{r:g} 0 0,1 {x1:g},{y0 + r:g} L{x1:g},{y1 - r:g} '
                f'A{r:g},{r:g} 0 0,1 {x1 - r:g},{y1:g} L{x0 + r:g},{y1:g} A{r:g},{r:g} 0 0,1 {x0:g},{y1 - r:g} '
                f'L{x0:g},{y0 + r:g} A{r:g},{r:g} 0 0,1 {x0 + r:g},{y0:g} Z')

    e = p(8)
    grid = ' '.join(f'M{O:g},{p(i):g} L{e:g},{p(i):g} M{p(i):g},{O:g} L{p(i):g},{e:g}' for i in range(9))
    edge = f'M{O:g},{O:g} L{e:g},{O:g} L{e:g},{e:g} L{O:g},{e:g} Z'

    def path(d, fill=None, stroke=None, w=None):
        a = f'        android:pathData="{d}"'
        if fill:
            a = f'        android:fillColor="{fill}"\n' + a
        if stroke:
            a = f'        android:strokeColor="{stroke}"\n        android:strokeWidth="{w}"\n' + a
        return f'    <path\n{a} />\n'

    body = (path(rr(0, 0, 100, 100, 22), INK) + path(rr(8, 8, 92, 92, 14), WALNUT)
            + path(grid, stroke=GOLD, w='0.8') + path(edge, stroke=GOLD, w='1.6')
            + path(' '.join(circle(p(x), p(y), 1.5) for x, y in STARS), GOLD)
            + path(' '.join(circle(p(x), p(y), R) for x, y in H), CREAM)
            + path(' '.join(circle(p(x), p(y), R) for x, y in Z), AMBER)
            + path(circle(p(LAST[0]), p(LAST[1]), 6.3), stroke=RING, w='1.7'))
    return ('<?xml version="1.0" encoding="utf-8"?>\n'
            '<!-- 群弈五子棋 Hz 标志（墨框胡桃盘），由 scripts/brand-icons.py 生成 -->\n'
            '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
            '    android:width="108dp"\n    android:height="108dp"\n'
            '    android:viewportWidth="100"\n    android:viewportHeight="100">\n'
            + body + '</vector>\n')


def main():
    web = ROOT / 'apps/web/public'
    brand = ROOT / 'design/brand'
    brand.mkdir(parents=True, exist_ok=True)
    (web / 'favicon.svg').write_text(svg(), encoding='utf-8')
    png(180, corner=0).convert('RGB').save(web / 'apple-touch-icon.png')
    png(192).save(web / 'icon-192.png')
    png(512, corner=0, scale=.82).convert('RGB').save(web / 'icon-512-maskable.png')
    (brand / 'hz-icon.svg').write_text(svg(), encoding='utf-8')
    (brand / 'hz-avatar.svg').write_text(svg('circle', scale=.8), encoding='utf-8')
    png(1024).save(brand / 'hz-icon-1024.png')
    # 小程序头像要正方形图，平台再裁成圆形，所以棋盘画成圆的、四角留墨色
    av = Image.new('RGB', (512, 512), INK)
    av.paste(png(512, 'circle', scale=.8), (0, 0), png(512, 'circle', scale=.8))
    av.save(brand / 'hz-avatar-512.png')
    (ROOT / 'android-shell/app/src/main/res/drawable/ic_launcher.xml').write_text(vector_drawable(), encoding='utf-8')


if __name__ == '__main__':
    main()
