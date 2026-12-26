"""从 TrueType 字体（.ttf / .ttc）里取几个字的轮廓，存成 slogan-glyphs.json，开屏动画里的标语用它画成矢量，不依赖手机上的字体。

用法：python3 design/brand/splash/glyphs.py 字体文件 [文字]
"""
import json, struct, sys
from pathlib import Path

OUT = Path(__file__).resolve().parent / 'slogan-glyphs.json'
TEXT = '赫兹出品必属精品'


class Font:
    def __init__(self, path):
        b = Path(path).read_bytes()
        self.b = b
        off = 0
        if b[:4] == b'ttcf':
            off = struct.unpack('>I', b[12:16])[0]
        n = struct.unpack('>H', b[off + 4:off + 6])[0]
        self.t = {}
        for i in range(n):
            tag, _, o, ln = struct.unpack('>4sIII', b[off + 12 + 16 * i:off + 28 + 16 * i])
            self.t[tag.decode()] = (o, ln)
        h = self.t['head'][0]
        self.upem = struct.unpack('>H', b[h + 18:h + 20])[0]
        self.locfmt = struct.unpack('>h', b[h + 50:h + 52])[0]
        self.cmap = self._cmap()

    def u16(self, o): return struct.unpack('>H', self.b[o:o + 2])[0]
    def i16(self, o): return struct.unpack('>h', self.b[o:o + 2])[0]
    def u32(self, o): return struct.unpack('>I', self.b[o:o + 4])[0]

    def _cmap(self):
        c = self.t['cmap'][0]
        for i in range(self.u16(c + 2)):
            pid, eid, so = struct.unpack('>HHI', self.b[c + 4 + 8 * i:c + 12 + 8 * i])
            if pid == 3 and eid == 1 and self.u16(c + so) == 4:
                return c + so
        raise SystemExit('字体里没有 Unicode cmap')

    def gid(self, ch):
        s, code = self.cmap, ord(ch)
        seg = self.u16(s + 6) // 2
        ends, starts = s + 14, s + 16 + 2 * seg
        deltas, ranges = starts + 2 * seg, starts + 4 * seg
        for i in range(seg):
            if self.u16(ends + 2 * i) >= code:
                if self.u16(starts + 2 * i) > code:
                    return 0
                ro = self.u16(ranges + 2 * i)
                if ro == 0:
                    return (code + self.i16(deltas + 2 * i)) & 0xFFFF
                g = self.u16(ranges + 2 * i + ro + 2 * (code - self.u16(starts + 2 * i)))
                return (g + self.i16(deltas + 2 * i)) & 0xFFFF if g else 0
        return 0

    def loc(self, g):
        l = self.t['loca'][0]
        if self.locfmt == 0:
            return self.u16(l + 2 * g) * 2, self.u16(l + 2 * g + 2) * 2
        return self.u32(l + 4 * g), self.u32(l + 4 * g + 4)

    def contours(self, g, dx=0, dy=0):
        a, z = self.loc(g)
        if a == z:
            return []
        o = self.t['glyf'][0] + a
        nc = self.i16(o)
        if nc < 0:
            out, p = [], o + 10
            while True:
                fl, cg = self.u16(p), self.u16(p + 2)
                p += 4
                if fl & 1:
                    x, y = self.i16(p), self.i16(p + 2); p += 4
                else:
                    x, y = struct.unpack('>bb', self.b[p:p + 2]); p += 2
                if fl & 8: p += 2
                elif fl & 0x40: p += 4
                elif fl & 0x80: p += 8
                out += self.contours(cg, dx + x, dy + y)
                if not fl & 0x20:
                    return out
        ends = [self.u16(o + 10 + 2 * i) for i in range(nc)]
        npts = ends[-1] + 1
        p = o + 10 + 2 * nc
        p += 2 + self.u16(p)
        flags = []
        while len(flags) < npts:
            f = self.b[p]; p += 1
            flags.append(f)
            if f & 8:
                r = self.b[p]; p += 1
                flags += [f] * r
        def coords(short, same):
            nonlocal p
            v, out = 0, []
            for f in flags:
                if f & short:
                    d = self.b[p]; p += 1
                    v += d if f & same else -d
                elif not f & same:
                    v += self.i16(p); p += 2
                out.append(v)
            return out
        xs, ys = coords(2, 16), coords(4, 32)
        res, s = [], 0
        for e in ends:
            res.append([(xs[i] + dx, ys[i] + dy, bool(flags[i] & 1)) for i in range(s, e + 1)])
            s = e + 1
        return res


def to_cubic(pts):
    """TrueType 二次轮廓 → [[起点, 控制点1, 控制点2, 终点], ...]"""
    n = len(pts)
    start = next((i for i, p in enumerate(pts) if p[2]), None)
    if start is None:
        a, b = pts[0], pts[1]
        pts = [((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, True)] + pts
        start, n = 0, len(pts)
    seq = pts[start:] + pts[:start]
    on = [seq[0][:2]]
    segs, ctrl = [], None
    cur = seq[0][:2]
    for p in seq[1:] + [seq[0]]:
        xy = p[:2]
        if p[2]:
            if ctrl is None:
                segs.append([cur, cur, xy, xy])
            else:
                segs.append([cur, (cur[0] + 2 / 3 * (ctrl[0] - cur[0]), cur[1] + 2 / 3 * (ctrl[1] - cur[1])),
                             (xy[0] + 2 / 3 * (ctrl[0] - xy[0]), xy[1] + 2 / 3 * (ctrl[1] - xy[1])), xy])
            cur, ctrl = xy, None
        else:
            if ctrl is not None:
                mid = ((ctrl[0] + xy[0]) / 2, (ctrl[1] + xy[1]) / 2)
                segs.append([cur, (cur[0] + 2 / 3 * (ctrl[0] - cur[0]), cur[1] + 2 / 3 * (ctrl[1] - cur[1])),
                             (mid[0] + 2 / 3 * (ctrl[0] - mid[0]), mid[1] + 2 / 3 * (ctrl[1] - mid[1])), mid])
                cur = mid
            ctrl = xy
    return segs


def main():
    font = Font(sys.argv[1])
    text = sys.argv[2] if len(sys.argv) > 2 else TEXT
    out = {'unitsPerEm': font.upem, 'glyphs': {}}
    for ch in dict.fromkeys(text):
        g = font.gid(ch)
        if not g:
            raise SystemExit(f'字体里没有「{ch}」')
        out['glyphs'][ch] = [[[[round(v, 1) for v in pt] for pt in seg] for seg in to_cubic(c)] for c in font.contours(g)]
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(OUT, {k: len(v) for k, v in out['glyphs'].items()})


if __name__ == '__main__':
    main()
