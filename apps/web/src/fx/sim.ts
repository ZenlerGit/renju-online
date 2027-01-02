import type { Recipe } from './recipe.ts';

export const FLOATS = 8; // 每个粒子输出 x y 大小 旋转 r g b a

/** 分段曲线：在 0..1 上按等距节点线性插值 */
export function sample(c: number[], u: number): number {
  if (c.length === 1) return c[0]!;
  const f = Math.min(Math.max(u, 0), 1) * (c.length - 1);
  const i = Math.min(Math.floor(f), c.length - 2);
  return c[i]! + (c[i + 1]! - c[i]!) * (f - i);
}

/** 一次特效的粒子模拟。结构数组，固定容量，死亡粒子与末位交换 */
export class Sim {
  n = 0;
  t = 0;
  private cap: number;
  /** 本帧还允许存在的粒子上限（多个特效共用总量） */
  limit: number;
  private x: Float32Array; private y: Float32Array;
  private vx: Float32Array; private vy: Float32Array;
  private age: Float32Array; private life: Float32Array;
  private size: Float32Array; private rot: Float32Array; private spin: Float32Array;
  private phase: Float32Array; private swayA: Float32Array; private swayF: Float32Array;
  private em: Uint8Array; private pal: Uint8Array;
  private fired: boolean[]; private acc: number[];
  private lastT = 0;

  readonly recipe: Recipe;
  private ox: number;
  private oy: number;
  private w: number;
  private h: number;
  private quality: number;
  private rng: () => number;

  constructor(recipe: Recipe, ox: number, oy: number, w: number, h: number, quality = 1, cap = 1000, rng: () => number = Math.random) {
    this.recipe = recipe;
    this.ox = ox; this.oy = oy; this.w = w; this.h = h;
    this.quality = quality;
    this.rng = rng;
    this.cap = cap;
    this.limit = cap;
    const f = () => new Float32Array(cap);
    this.x = f(); this.y = f(); this.vx = f(); this.vy = f();
    this.age = f(); this.life = f(); this.size = f(); this.rot = f(); this.spin = f();
    this.phase = f(); this.swayA = f(); this.swayF = f();
    this.em = new Uint8Array(cap); this.pal = new Uint8Array(cap);
    this.fired = recipe.emitters.map(() => false);
    this.acc = recipe.emitters.map(() => 0);
  }

  get done(): boolean {
    if (this.n > 0) return false;
    const es = this.recipe.emitters;
    return es.every((e, i) => es.some((p) => p.onDeath === i) || this.t > e.delay + e.span);
  }

  private between(r: [number, number]): number {
    return r[0] + (r[1] - r[0]) * this.rng();
  }

  private spawn(ei: number, x: number, y: number, pal: number, count: number, atOrigin: boolean): void {
    const e = this.recipe.emitters[ei]!;
    for (let k = 0; k < count && this.n < this.limit; k++) {
      const i = this.n++;
      let px = x, py = y;
      if (atOrigin) {
        if (e.origin === 'top') { px = this.rng() * this.w; py = -20; }
        else if (e.origin === 'bottom') { px = this.ox; py = this.h; }
        px += (this.rng() - 0.5) * 2 * e.jitter[0];
        py += (this.rng() - 0.5) * 2 * e.jitter[1];
      }
      const life = this.between(e.life);
      let ang = (this.between(e.angle) * Math.PI) / 180;
      let speed = this.between(e.speed);
      if (e.rise && atOrigin) { ang = -Math.PI / 2; speed = Math.max(0, py - this.oy) / life; }
      this.x[i] = px; this.y[i] = py;
      this.vx[i] = Math.cos(ang) * speed; this.vy[i] = Math.sin(ang) * speed;
      this.age[i] = 0; this.life[i] = life;
      this.size[i] = this.between(e.size);
      this.rot[i] = this.rng() * Math.PI * 2;
      this.spin[i] = (this.between(e.spin) * Math.PI) / 180;
      this.phase[i] = this.rng() * Math.PI * 2;
      this.swayA[i] = this.between(e.sway);
      this.swayF[i] = 0.4 + this.rng() * 0.8;
      this.em[i] = ei;
      this.pal[i] = pal % e.colors.length;
    }
  }

  step(dt: number): void {
    this.t += dt;
    const es = this.recipe.emitters;
    for (let ei = 0; ei < es.length; ei++) {
      const e = es[ei]!;
      if (this.t < e.delay) continue;
      const isChild = es.some((p) => p.onDeath === ei);
      if (isChild) continue;
      if (e.rate > 0) {
        const until = e.delay + e.span;
        const from = Math.max(this.lastT, e.delay);
        const to = Math.min(this.t, until);
        if (to > from) {
          this.acc[ei]! += (to - from) * e.rate * this.quality;
          const c = Math.floor(this.acc[ei]!);
          this.acc[ei]! -= c;
          this.spawn(ei, this.ox, this.oy, Math.floor(this.rng() * e.colors.length), c, true);
        }
      } else if (!this.fired[ei]) {
        this.fired[ei] = true;
        this.spawn(ei, this.ox, this.oy, Math.floor(this.rng() * e.colors.length), Math.max(1, Math.round(e.count * this.quality)), true);
      }
    }
    this.lastT = this.t;
    const born: number[] = [];
    for (let i = 0; i < this.n; ) {
      this.age[i]! += dt;
      if (this.age[i]! >= this.life[i]!) {
        const e = es[this.em[i]!]!;
        if (e.onDeath >= 0) born.push(e.onDeath, this.x[i]!, this.y[i]!, this.pal[i]!);
        const l = --this.n;
        if (i !== l) this.copy(i, l);
        continue;
      }
      const e = es[this.em[i]!]!;
      const drag = Math.max(0, 1 - e.drag * dt);
      this.vx[i]! *= drag; this.vy[i]! *= drag;
      this.vy[i]! += e.gravity * dt;
      const sway = this.swayA[i]! * Math.sin(this.phase[i]! + this.age[i]! * this.swayF[i]! * Math.PI * 2);
      this.x[i]! += (this.vx[i]! + e.wind + sway) * dt;
      this.y[i]! += this.vy[i]! * dt;
      this.rot[i]! += this.spin[i]! * dt;
      i++;
    }
    for (let b = 0; b < born.length; b += 4) {
      const ce = es[born[b]!]!;
      this.spawn(born[b]!, born[b + 1]!, born[b + 2]!, born[b + 3]!, Math.max(1, Math.round(ce.count * this.quality)), false);
    }
  }

  private copy(to: number, from: number): void {
    for (const a of [this.x, this.y, this.vx, this.vy, this.age, this.life, this.size, this.rot, this.spin, this.phase, this.swayA, this.swayF]) a[to] = a[from]!;
    this.em[to] = this.em[from]!; this.pal[to] = this.pal[from]!;
  }

  /** 把当前粒子写进 out（每粒 FLOATS 个数），返回粒子数 */
  fill(out: Float32Array): number {
    const es = this.recipe.emitters;
    for (let i = 0; i < this.n; i++) {
      const e = es[this.em[i]!]!;
      const u = this.age[i]! / this.life[i]!;
      const g = e.colors[this.pal[i]!]!;
      const f = g.length === 1 ? 0 : Math.min(u, 1) * (g.length - 1);
      const gi = Math.min(Math.floor(f), Math.max(g.length - 2, 0));
      const c0 = g[gi]!, c1 = g[Math.min(gi + 1, g.length - 1)]!, k = f - gi;
      const o = i * FLOATS;
      out[o] = this.x[i]!; out[o + 1] = this.y[i]!;
      out[o + 2] = this.size[i]! * sample(e.sizeCurve, u);
      out[o + 3] = this.rot[i]!;
      out[o + 4] = c0[0] + (c1[0] - c0[0]) * k;
      out[o + 5] = c0[1] + (c1[1] - c0[1]) * k;
      out[o + 6] = c0[2] + (c1[2] - c0[2]) * k;
      out[o + 7] = sample(e.alpha, u);
    }
    return this.n;
  }
}
