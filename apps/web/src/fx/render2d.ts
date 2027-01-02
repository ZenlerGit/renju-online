import { FLOATS } from './sim.ts';
import type { Layer, Renderer } from './render.ts';

/** 降级渲染：只画圆和花瓣椭圆，不用贴图 */
export function create2dRenderer(canvas: HTMLCanvasElement): Renderer | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return {
    kind: 'canvas2d',
    draw(layers: Layer[], w: number, h: number) {
      ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
      for (const l of layers) {
        ctx.globalCompositeOperation = l.blend === 'add' ? 'lighter' : 'source-over';
        const petal = l.texture === 'petal';
        const strip = l.texture === 'strip';
        for (let i = 0; i < l.count; i++) {
          const o = i * FLOATS;
          const d = l.data;
          ctx.globalAlpha = d[o + 7]!;
          ctx.fillStyle = `rgb(${(d[o + 4]! * 255) | 0},${(d[o + 5]! * 255) | 0},${(d[o + 6]! * 255) | 0})`;
          ctx.beginPath();
          const r = d[o + 2]! * 0.5;
          if (strip) {
            ctx.save();
            ctx.translate(d[o]!, d[o + 1]!);
            ctx.rotate(d[o + 3]!);
            ctx.fillRect(-r * 0.25, -r * 0.5, r * 0.5, r);
            ctx.restore();
            continue;
          }
          if (petal) ctx.ellipse(d[o]!, d[o + 1]!, r * 0.7, r, d[o + 3]!, 0, 6.2832);
          else ctx.arc(d[o]!, d[o + 1]!, r * 0.6, 0, 6.2832);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    },
    destroy() {},
  };
}
