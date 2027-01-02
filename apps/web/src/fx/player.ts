import { toRecipe, type Recipe } from './recipe.ts';
import { Sim, FLOATS } from './sim.ts';
import { createGlRenderer } from './renderGl.ts';
import { create2dRenderer } from './render2d.ts';
import type { Layer, Renderer } from './render.ts';

export interface FxOptions {
  renderer?: 'auto' | 'webgl2' | 'canvas2d';
}

const CAP = { webgl2: 2000, canvas2d: 400 };

export interface FxPlayer {
  readonly kind: 'webgl2' | 'canvas2d';
  readonly stats: { fps: number; quality: number; particles: number };
  /** 在 (x, y)（相对视口的像素）放一次特效，返回编号 */
  play(recipe: Recipe | unknown, x?: number, y?: number): number;
  /** 不给编号就全部停掉 */
  stop(id?: number): void;
  /** 渐隐后停掉 */
  fadeOut(ms?: number): void;
  destroy(): void;
}

/** 全屏覆盖层：pointer-events:none，不挡点击；没有粒子时不跑动画帧 */
export function createFxPlayer(host: HTMLElement, opts: FxOptions = {}): FxPlayer {
  const css = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:9000';
  const make = () => {
    const c = document.createElement('canvas');
    c.style.cssText = css;
    host.appendChild(c);
    return c;
  };
  let cv = make();
  let r: Renderer | null = null;
  if ((opts.renderer ?? 'auto') !== 'canvas2d') r = createGlRenderer(cv, CAP.webgl2);
  if (!r) {
    // 取过 webgl2 上下文的画布不能再取 2d，换一块新的
    cv.remove();
    cv = make();
    r = create2dRenderer(cv);
  }
  if (!r) throw new Error('无法创建渲染器');
  const renderer = r;
  const cap = CAP[renderer.kind];
  let quality = renderer.kind === 'webgl2' ? 1 : 0.4;
  const minQ = 0.15;
  const sims = new Map<number, Sim>();
  let nextId = 1;
  let w = 1, h = 1, raf = 0, last = 0, avg = 16.7, frames = 0, fadeTimer = 0;
  const bufs = new Map<number, Float32Array>();
  const stats = { fps: 0, quality, particles: 0 };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, renderer.kind === 'webgl2' ? 2 : 1);
    w = cv.clientWidth || window.innerWidth;
    h = cv.clientHeight || window.innerHeight;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  };
  resize();
  window.addEventListener('resize', resize);

  // 帧耗时平均偏高就降档，长期宽裕再慢慢升回去
  const adapt = (dt: number) => {
    if (dt > 100) return; // 页面被挂起后的长间隔不算
    avg = avg * 0.9 + dt * 0.1;
    if (++frames % 20 !== 0) return;
    if (avg > 24) quality = Math.max(minQ, quality * 0.75);
    else if (avg < 15 && quality < (renderer.kind === 'webgl2' ? 1 : 0.4)) quality = Math.min(1, quality * 1.15);
    stats.fps = Math.round(1000 / avg);
    stats.quality = Math.round(quality * 100) / 100;
  };

  const frame = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.05);
    const ms = now - last;
    last = now;
    adapt(ms);
    const layers: Layer[] = [];
    let total = 0;
    for (const [id, sim] of sims) {
      sim.limit = cap - total;
      sim.step(dt);
      if (sim.done) { sims.delete(id); bufs.delete(id); continue; }
      let b = bufs.get(id);
      if (!b) { b = new Float32Array(cap * FLOATS); bufs.set(id, b); }
      const count = sim.fill(b);
      total += count;
      layers.push({ texture: sim.recipe.texture, blend: sim.recipe.blend, data: b, count });
    }
    stats.particles = total;
    renderer.draw(layers, w, h);
    raf = sims.size ? requestAnimationFrame(frame) : 0;
  };
  const kick = () => {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };

  const api: FxPlayer = {
    kind: renderer.kind,
    stats,
    play(recipe, x, y) {
      const rec = toRecipe(recipe);
      const rect = cv.getBoundingClientRect();
      const id = nextId++;
      sims.set(id, new Sim(rec, (x ?? rect.width / 2) - rect.left, (y ?? rect.height / 2) - rect.top, w, h, quality, cap));
      clearTimeout(fadeTimer);
      cv.style.transition = 'none';
      cv.style.opacity = '1';
      kick();
      return id;
    },
    stop(id) {
      if (id === undefined) sims.clear(); else sims.delete(id);
      if (!sims.size) { bufs.clear(); renderer.draw([], w, h); }
    },
    fadeOut(ms = 600) {
      cv.style.transition = `opacity ${ms}ms`;
      cv.style.opacity = '0';
      clearTimeout(fadeTimer);
      fadeTimer = window.setTimeout(() => api.stop(), ms);
    },
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      renderer.destroy();
      cv.remove();
    },
  };
  return api;
}
